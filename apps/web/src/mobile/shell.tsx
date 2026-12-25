import { Action, IconButton, NativeButton } from "../design-system/controls.js";
import { dashboardFilter } from "../issue-query.js";
import { DotScope } from "./dot.js";
import { DotmailProvider } from "../components/dotmail-context.js";
import { Views } from "./views.js";
import { RefreshSlot, WebSlot } from "./refresh.js";
import { Glyph } from "./glyph.js";
import {
  useCallback,
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
  type ReactNode,
} from "react";
import { useProjectCatalogue } from "../use-project-catalogue.js";
import { useOperatorLibrary } from "../api/use-library.js";
import { ScopeButton } from "./project-name.js";
import { scopeParams, scopeLabel, type Scope } from "../project-scope.js";
import type { OperatorContext } from "./account.js";
import {
  archiveKey,
  pruneArchive,
  readAndroidArchive,
  saveAndroidArchive,
  type ArchiveIssue,
} from "../local-archive.js";
import { Settings } from "./settings.js";
import { usePreviewUpdates } from "./updates.js";
import { usePendingAlert } from "./notifications.js";
import { IssueActions } from "./issue-actions.js";
import { DetailScreen } from "./detail.js";
import { DashboardScreen, DashboardSkeleton } from "./dashboard.js";
import { IssuesScreen } from "./issues.js";
import { Drawer } from "./drawer.js";
import {
  missingProjects,
  readScope,
  rememberScope,
  selection,
  writeScope,
} from "./scope.js";
import type { MobileRoute, ReturnPoint } from "./navigation.js";
import type { ProjectEntry } from "../api/project-contract.js";

const home: MobileRoute = { kind: "dashboard" };
const tabs = ["dashboard", "issues", "views", "settings"] as const;
type Theme = "system" | "light" | "dark";
function themeFor(key: string): Theme {
  try {
    const saved = localStorage.getItem(key);
    if (saved === "light" || saved === "dark") return saved;
  } catch {
    /* device storage unavailable */
  }
  return "system";
}
export interface ScreenContext extends OperatorContext {
  route: MobileRoute;
  scope: Scope;
  projects: readonly ProjectEntry[];
  navigate(route: MobileRoute, returnOverride?: MobileRoute): void;
  activateViews(
    views: Parameters<ReturnType<typeof useOperatorLibrary>["edit"]>[0],
  ): boolean;
}
type ShellProps = OperatorContext & {
  renderScreen?: (context: ScreenContext) => ReactNode;
  renderSettings?: (context: OperatorContext) => ReactNode;
};
export function MobileShell(props: ShellProps) {
  return (
    <DotmailProvider
      key={props.profile.accountKey}
      api={props.api.dotmail}
      online={props.online}
      openSettings={
        props.openDotmailSettings ??
        (async () => {
          if (!props.native.openDotmailSettings)
            throw new Error("Settings unavailable.");
          await props.native.openDotmailSettings();
        })
      }
    >
      <Shell {...props} />
    </DotmailProvider>
  );
}

function Shell(props: ShellProps) {
  const { profile, online } = props;
  const { api } = props;
  const account = profile.accountKey;
  const updates = usePreviewUpdates(props.native);
  const themeKey = "sentrybox.android-theme.v1." + account;
  const [archive, setArchive] = useState(() => readAndroidArchive(account));
  const [theme, setTheme] = useState(() => themeFor(themeKey));
  const [device, setDevice] = useState(() => readScope(account));
  const [panel, setPanel] = useState(false);
  const [route, setRoute] = useState<MobileRoute>(
    props.resumeDot ? { kind: "settings", expandDot: true } : home,
  );
  const [message, setMessage] = useState("");
  const [openCount, setOpenCount] = useState<number>();
  const listPosition = useRef<{
    source: MobileRoute;
    pinned: MobileRoute;
  } | null>(null);
  const trail = useRef<(ReturnPoint & { rowIndex?: number })[]>([]);
  const restore = useRef(0);
  const returnFocus = useRef<{
    route: MobileRoute;
    issueId: number;
    rowIndex: number | undefined;
  } | null>(null);
  const [refreshSlot, setRefreshSlot] = useState<HTMLSpanElement | null>(null);
  const header = useRef<HTMLElement>(null);
  const [webSlot, setWebSlot] = useState<HTMLSpanElement | null>(null);
  const opener = useRef<HTMLButtonElement | null>(null);
  const catalogue = useProjectCatalogue(api, 0);
  const library = useOperatorLibrary(props.library);
  const items = catalogue.items ?? [];
  const ownScope = device.active;
  const explicit =
    route.kind === "issues" && route.params !== undefined
      ? new URLSearchParams(route.params)
      : null;
  const scope: Scope | null =
    route.kind === "detail"
      ? { kind: "single", slug: route.project }
      : !explicit || (!explicit.has("scope") && !explicit.has("project"))
        ? ownScope
        : explicit.get("scope") === "all" && !explicit.has("project")
          ? { kind: "all" }
          : explicit.getAll("scope").length > 1
            ? null
            : explicit.get("scope") === "set" &&
                explicit.getAll("project").length >= 2
              ? selection(explicit.getAll("project"))
              : explicit.get("scope") === null &&
                  explicit.getAll("project").length === 1
                ? selection(explicit.getAll("project"))
                : null;
  const available =
    scope !== null &&
    catalogue.items !== null &&
    missingProjects(scope, items).length === 0;
  const owner =
    scope?.kind === "single" && !catalogue.unavailable
      ? (items.find((item) => item.slug === scope.slug && item.enabled) ?? null)
      : null;
  function canChange(project: { id: string; slug: string }) {
    return owner?.id === project.id && owner.slug === project.slug;
  }
  function select(scope: Scope) {
    if (catalogue.items === null || missingProjects(scope, items).length)
      return;
    const next = rememberScope(device, scope);
    if (!writeScope(account, next))
      setMessage("This device could not save the selection.");
    else setMessage("");
    setDevice(next);
    closeDrawer();
    trail.current = [];
    restore.current = 0;
    setOpenCount(undefined);
    if (route.kind === "issues") {
      const params = new URLSearchParams(route.params ?? "status=unresolved");
      params.delete("scope");
      params.delete("project");
      // Saved dashboard shortcuts require the original snapshot boundary.
      if (!dashboardFilter(params)) params.delete("asOf");
      scopeParams(scope).forEach((value, key) => params.append(key, value));
      setRoute({ kind: "issues", params: params.toString() });
    } else if (route.kind !== "settings") setRoute({ ...home });
  }
  function switchTab(kind: (typeof tabs)[number]) {
    if (kind === route.kind) return;
    trail.current = [];
    restore.current = 0;
    setRoute({ kind });
  }
  function navigate(
    next: MobileRoute,
    returnOverride?: MobileRoute,
    rowIndex?: number,
  ) {
    trail.current.push({
      route: returnOverride ?? pinnedRoute(),
      ...(rowIndex !== undefined && { rowIndex }),
      scroll: window.scrollY,
    });
    restore.current = 0;
    closeDrawer();
    setRoute(next);
  }
  function pinnedRoute() {
    return listPosition.current?.source === route
      ? listPosition.current.pinned
      : route;
  }
  function openNotification(next: MobileRoute) {
    if (next.kind !== "detail") return;
    const previous = pinnedRoute();
    // Keep an existing list (including its filters) when it already targets
    // this project. For a cold start, add the project list under the alert.
    if (
      route.kind !== "issues" ||
      scope?.kind !== "single" ||
      scope.slug !== next.project
    ) {
      trail.current.push({ route: previous, scroll: window.scrollY });
      trail.current.push({
        route: {
          kind: "issues",
          params: new URLSearchParams({
            project: next.project,
            status: "unresolved",
          }).toString(),
        },
        scroll: 0,
      });
      restore.current = 0;
      closeDrawer();
      setRoute(next);
    } else navigate(next, previous);
  }
  const alerts = usePendingAlert(
    props.native,
    props.request,
    openNotification,
    online,
  );
  function replace(next: MobileRoute) {
    restore.current = 0;
    setRoute(next);
  }
  function openPanel(trigger: HTMLButtonElement) {
    opener.current = trigger;
    setPanel(true);
  }
  function closeDrawer() {
    setPanel(false);
  }
  useLayoutEffect(() => {
    const element = header.current;
    if (!element) return;
    // Keep at least two thirds of the viewport free for scrolling content.
    const update = () => {
      const height = element.getBoundingClientRect().height;
      const tall = height > window.innerHeight / 3;
      element.toggleAttribute("data-tall", tall);
      element.parentElement?.style.setProperty(
        "--sb-sticky-height",
        (tall ? 0 : height) + "px",
      );
    };
    update();
    const observer =
      typeof ResizeObserver === "undefined" ? null : new ResizeObserver(update);
    observer?.observe(element, { box: "border-box" });
    window.addEventListener("resize", update);
    return () => {
      observer?.disconnect();
      window.removeEventListener("resize", update);
    };
  }, []);
  useLayoutEffect(() => {
    if (panel || !opener.current) return;
    const trigger = opener.current;
    trigger?.focus();
    opener.current = null;
  }, [panel]);
  function back() {
    const dialog =
      document.querySelector("dialog.dot-confirm[open]") ??
      document.querySelector("dialog.ds-dialog[open]") ??
      document.querySelector("dialog.sb-sheet[open]");
    if (dialog) {
      dialog.dispatchEvent(new Event("cancel", { cancelable: true }));
      return;
    }
    if (panel) {
      closeDrawer();
      return;
    }
    const previous = trail.current.pop();
    if (previous) {
      restore.current = previous.scroll;
      returnFocus.current =
        route.kind === "detail" && previous.route.kind === "issues"
          ? {
              route: previous.route,
              issueId: route.issueId,
              rowIndex: previous.rowIndex,
            }
          : null;
      setRoute(previous.route);
    } else if (route.kind !== "dashboard") setRoute({ ...home });
    else void props.native.exitToBackground?.();
  }
  useEffect(() => {
    const subscription = props.native.addListener("back", back);
    return () => {
      void subscription.remove();
    };
  });
  useLayoutEffect(() => {
    if (!restore.current && !navigator.userAgent.includes("jsdom"))
      window.scrollTo(0, 0);
  }, [route]);
  const onLoaded = useCallback(() => {
    if (!restore.current || navigator.userAgent.includes("jsdom")) return;
    const position = restore.current;
    restore.current = 0;
    requestAnimationFrame(() => window.scrollTo(0, position));
  }, []);
  const onListLoaded = useCallback(
    (pinned: MobileRoute) => {
      listPosition.current = { source: route, pinned };
      const target = returnFocus.current;
      returnFocus.current = null;
      if (target?.route === route) {
        // Never undo a manual move while the retained list was loading.
        if (document.activeElement !== document.body) {
          restore.current = 0;
          return;
        }
        const rows =
          document.querySelectorAll<HTMLButtonElement>(".sb-list-main");
        const adjacent =
          target.rowIndex === undefined
            ? null
            : rows[Math.min(target.rowIndex, rows.length - 1)];
        const row =
          document.getElementById("mobile-issue-" + target.issueId) ?? adjacent;
        if (row) row.focus({ preventScroll: true });
        else {
          restore.current = 0;
          document.getElementById("mobile-issues-heading")?.focus();
        }
      }
      onLoaded();
    },
    [route, onLoaded],
  );
  useLayoutEffect(() => {
    document.documentElement.dataset.theme = theme;
    return () => {
      delete document.documentElement.dataset.theme;
    };
  }, [theme]);
  const canEditLibrary =
    online && library.ready && !library.busy && !library.draft;
  const refreshingProjects = catalogue.reading || library.reading;
  const refreshProjectsDisabled =
    refreshingProjects || library.busy || Boolean(library.draft) || !online;
  const refreshProjectsError =
    [
      catalogue.unavailable &&
        "Projects are unavailable. Refresh to try again.",
      !library.draft && library.problem,
    ]
      .filter(Boolean)
      .join(" ") || null;
  const observeArchive = useCallback(
    (rows: readonly ArchiveIssue[]) => {
      if (!archive.length) return;
      const next = pruneArchive(archive, rows);
      if (next.length === archive.length) return;
      if (!saveAndroidArchive(account, next))
        setMessage("This device could not save the hidden state.");
      setArchive(next);
    },
    [account, archive],
  );
  function setHidden(row: ArchiveIssue, hidden: boolean) {
    const observed = pruneArchive(archive, [row]);
    const key = archiveKey(row);
    const next = hidden
      ? [...new Set([...observed, key])]
      : observed.filter((entry) => entry !== key);
    if (!saveAndroidArchive(account, next)) return false;
    setArchive(next);
    return true;
  }
  function saveTheme(choice: Theme) {
    setTheme(choice);
    try {
      localStorage.setItem(themeKey, choice);
    } catch {
      setMessage("This device could not save the theme.");
    }
  }
  // Android text scaling can enlarge labels without changing CSS rem units.
  const navigation = useRef<HTMLElement>(null);
  useLayoutEffect(() => {
    const bar = navigation.current;
    if (!bar || typeof ResizeObserver === "undefined") return;
    const labels = Array.from(
      bar.querySelectorAll<HTMLElement>(".sb-tab-label"),
    );
    const measure = () => {
      const widest = Math.max(...labels.map((label) => label.scrollWidth));
      bar.toggleAttribute(
        "data-wrap",
        widest + 6 > bar.clientWidth / labels.length,
      );
    };
    // Wrapping changes the dimensions of the observed bar and labels.
    // Finish delivering this batch of sizes before changing their layout.
    let frame: number | null = null;
    const observer = new ResizeObserver(() => {
      if (frame !== null) return;
      frame = requestAnimationFrame(() => {
        frame = null;
        measure();
      });
    });
    observer.observe(bar);
    labels.forEach((label) => observer.observe(label));
    measure();
    return () => {
      observer.disconnect();
      if (frame !== null) cancelAnimationFrame(frame);
      bar.removeAttribute("data-wrap");
    };
  }, [route.kind]);
  const sameScope =
    scope &&
    ownScope &&
    scopeParams(scope).toString() === scopeParams(ownScope).toString();
  const content = (
    <div className="sb-mobile sb-shell" data-screen={route.kind}>
      <header ref={header} className="sb-top">
        {route.kind === "detail" ? (
          <>
            <IconButton aria-label="Back" onClick={back}>
              <Glyph name="back" />
            </IconButton>
            <div className="sb-detail-title">
              <b>Issue #{route.issueId}</b>
              <small>
                {items.find((item) => item.slug === route.project)?.name ??
                  route.project}
              </small>
            </div>
            <span ref={setWebSlot} />
          </>
        ) : route.kind === "settings" ? (
          <h1>Settings</h1>
        ) : route.kind === "views" ? (
          <>
            <h1>Saved views</h1>
            <Action
              intent="secondary"
              onClick={() => navigate({ kind: "issues", openFilters: true })}
            >
              <Glyph name="plus" size={16} />
              New view
            </Action>
          </>
        ) : (
          <ScopeButton
            scope={available ? scope : null}
            items={items}
            open={(event) => openPanel(event.currentTarget)}
          />
        )}
        {route.kind !== "views" && route.kind !== "settings" && (
          <span className="sb-refresh-slot" ref={setRefreshSlot} />
        )}
      </header>
      <main className="sb-screen">
        {route.kind !== "settings" && updates.banner}
        {message && <p role="status">{message}</p>}
        {alerts.message && (
          <p role="status">
            {alerts.message}{" "}
            <Action intent="retry" onClick={alerts.retry}>
              Retry alert
            </Action>
          </p>
        )}
        {library.problem && (
          <div role="status" className="sb-card">
            <p>{library.problem}</p>
            <Action
              intent="retry"
              disabled={!online || library.busy}
              onClick={library.retry}
            >
              {library.draft ? "Retry draft" : "Refresh"}
            </Action>
            {library.draft && (
              <Action
                intent="delete"
                disabled={library.busy}
                onClick={library.discard}
              >
                Discard draft
              </Action>
            )}
          </div>
        )}
        {route.kind === "settings" ? (
          <Settings
            context={props}
            projects={items}
            updates={updates.settings}
            extra={props.renderSettings?.(props)}
            theme={theme}
            saveTheme={saveTheme}
            expandDot={!!route.expandDot}
            openProjects={openPanel}
            openHidden={() =>
              navigate({
                kind: "issues",
                params: "scope=all&status=archived&window=all",
              })
            }
            scopeLabel={scopeLabel({
              scope: ownScope,
              items,
              owner,
              reason: null,
            })}
            hiddenCount={archive.length}
          />
        ) : route.kind === "views" ? (
          <Views
            library={library}
            projects={items}
            canEdit={canEditLibrary}
            open={(params) =>
              navigate(params ? { kind: "issues", params } : { kind: "issues" })
            }
          />
        ) : catalogue.items === null ? (
          catalogue.unavailable ? (
            <div role="status">
              <p>Projects unavailable.</p>
              <Action
                intent="open"
                onClick={(event) => openPanel(event.currentTarget)}
              >
                Choose projects
              </Action>
            </div>
          ) : route.kind === "dashboard" ? (
            <RefreshSlot value={refreshSlot}>
              <DashboardSkeleton />
            </RefreshSlot>
          ) : (
            <p role="status">Checking projects…</p>
          )
        ) : !scope || !available ? (
          <div>
            <p role="alert">The project selection is unavailable.</p>
            <Action
              intent="open"
              onClick={(event) => openPanel(event.currentTarget)}
            >
              Choose projects
            </Action>
          </div>
        ) : route.kind === "dashboard" ? (
          <RefreshSlot value={refreshSlot}>
            <DashboardScreen
              onOpenCount={setOpenCount}
              api={api}
              scope={scope}
              projects={items}
              navigate={navigate}
              onLoaded={onLoaded}
              archive={archive}
            />
          </RefreshSlot>
        ) : route.kind === "issues" ? (
          <RefreshSlot value={refreshSlot}>
            <IssuesScreen
              projectCount={items.length}
              openFilters={!!route.openFilters}
              api={api}
              params={
                explicit ??
                new URLSearchParams(
                  scopeParams(scope).toString() + "&status=unresolved",
                )
              }
              online={online}
              navigate={navigate}
              replace={replace}
              activateViews={library.edit}
              views={library.library.views}
              observeArchive={observeArchive}
              onLoaded={onListLoaded}
              depth={route.depth ?? 0}
              archive={archive}
            />
          </RefreshSlot>
        ) : props.renderScreen ? (
          props.renderScreen({
            ...props,
            route,
            scope,
            projects: items,
            navigate,
            activateViews: library.edit,
          })
        ) : route.kind === "detail" ? (
          <RefreshSlot value={refreshSlot}>
            <WebSlot value={webSlot}>
              <DetailScreen
                observeArchive={observeArchive}
                openAction={route.openAction}
                key={JSON.stringify([
                  route.project,
                  route.issueId,
                  route.eventId,
                ])}
                api={api}
                target={route}
                singleProject={route.project}
                filters={route.filters ?? ""}
                native={props.native}
                actions={(data, refresh, open) => (
                  <IssueActions
                    open={open}
                    api={api}
                    data={data}
                    online={online}
                    canChange={canChange(data.group.issue.project)}
                    hidden={archive.includes(archiveKey(data.group.issue))}
                    archive={(hidden) => setHidden(data.group.issue, hidden)}
                    onStatusRequest={() => setOpenCount(undefined)}
                    refresh={refresh}
                  />
                )}
              />
            </WebSlot>
          </RefreshSlot>
        ) : null}
      </main>
      {route.kind !== "detail" && (
        <nav ref={navigation} aria-label="Screens" className="sb-nav">
          {tabs.map((kind) => (
            <NativeButton
              key={kind}
              aria-current={route.kind === kind ? "page" : undefined}
              onClick={() => switchTab(kind)}
            >
              <span className="sb-tab-icon">
                <Glyph name={kind} />
                {kind === "issues" && sameScope && !!openCount && (
                  <b aria-hidden="true">{openCount > 99 ? "99+" : openCount}</b>
                )}
              </span>
              <span className="sb-tab-label">
                {kind[0]!.toUpperCase() + kind.slice(1)}
              </span>
            </NativeButton>
          ))}
        </nav>
      )}
      {panel && (
        <Drawer
          activeScope={scope}
          device={device}
          projects={items}

          favourites={library.library.favourites}
          canFavourite={canEditLibrary && !refreshingProjects}
          favourite={(slug) =>
            library.edit({
              favourites: library.library.favourites.includes(slug)
                ? library.library.favourites.filter((key) => key !== slug)
                : [...library.library.favourites, slug],
            })
          }
          place={select}
          close={closeDrawer}
          refreshing={refreshingProjects}
          refreshError={refreshProjectsError}
          refreshDisabled={refreshProjectsDisabled}
          refresh={() => {
            if (refreshProjectsDisabled) return;
            catalogue.retry();
            void library.refresh();
          }}
        />
      )}
    </div>
  );
  return (
    <DotScope
      value={{
        api,
        scope: {
          scope,
          items,
          owner,
          reason: null,
          unavailable: catalogue.unavailable,
        },
        retry: catalogue.retry,
      }}
    >
      {content}
    </DotScope>
  );
}
