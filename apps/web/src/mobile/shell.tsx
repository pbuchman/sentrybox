import { staleApproval } from "../components/dotmail-review.js";
import { DotmailProvider, useDotmail } from "../components/dotmail-context.js";
import { DotmailSettings } from "../components/dotmail-settings.js";
import { RefreshSlot } from "./refresh.js";
import { Glyph } from "./glyph.js";
import {
  useCallback,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  type ReactNode,
} from "react";
import { useProjectCatalogue } from "../use-project-catalogue.js";
import { useOperatorLibrary } from "../api/use-library.js";
import { AgentQueueView } from "../components/agent-queue.js";
import { ScopeButton } from "./project-name.js";
import { scopeParams, type Scope } from "../project-scope.js";
import type { OperatorContext } from "./account.js";
import {
  archiveKey,
  pruneArchive,
  readAndroidArchive,
  saveAndroidArchive,
  type ArchiveIssue,
} from "../local-archive.js";
import { SettingTitle } from "./settings-row.js";
import { usePreviewUpdates } from "./updates.js";
import { Notifications, usePendingAlert } from "./notifications.js";
import { IssueActions } from "./issue-actions.js";
import { DetailScreen } from "./detail.js";
import { DashboardScreen } from "./dashboard.js";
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
export type Panel = "menu" | "projects" | "menu-projects" | null;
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
  // A mutation may finish after Back has already loaded the old queue.
  // Refresh that view on completion, including uncertain responses.
  const [queueRevision, setQueueRevision] = useState(0);
  const [queueErrors, setQueueErrors] = useState<
    { id: number; stale: boolean }[]
  >([]);
  function reportQueueError(id: number, stale: boolean) {
    setQueueErrors((errors) => [
      ...errors.filter((entry) => entry.id !== id),
      { id, stale },
    ]);
  }
  function clearQueueError(id: number) {
    setQueueErrors((errors) => errors.filter((entry) => entry.id !== id));
  }
  const api = useMemo<OperatorContext["api"]>(() => {
    const { changeAgentTask, mutateIssue } = props.api;
    const invalidate = () => setQueueRevision((value) => value + 1);
    return {
      ...props.api,
      ...(changeAgentTask && {
        changeAgentTask: (...args: Parameters<typeof changeAgentTask>) =>
          changeAgentTask(...args)
            .then((receipt) => {
              clearQueueError(args[0]);
              return receipt;
            })
            .finally(invalidate),
      }),
      mutateIssue: (...args) => mutateIssue(...args).finally(invalidate),
    };
  }, [props.api]);
  const account = profile.accountKey;
  const updates = usePreviewUpdates(props.native);
  const themeKey = "sentrybox.android-theme.v1." + account;
  const [archive, setArchive] = useState(() => readAndroidArchive(account));
  const [theme, setTheme] = useState(() => themeFor(themeKey));
  const [device, setDevice] = useState(() => readScope(account));
  const [panel, setPanel] = useState<Panel>(null);
  const [route, setRoute] = useState<MobileRoute>(
    props.resumeDjango ? { kind: "settings" } : home,
  );
  const [message, setMessage] = useState("");
  const [confirmAll, setConfirmAll] = useState(false);
  const listPosition = useRef<{
    source: MobileRoute;
    pinned: MobileRoute;
  } | null>(null);
  const trail = useRef<ReturnPoint[]>([]);
  const restore = useRef(0);
  const [refreshSlot, setRefreshSlot] = useState<HTMLSpanElement | null>(null);
  const header = useRef<HTMLElement>(null);
  const menu = useRef<HTMLButtonElement>(null);
  const opener = useRef<HTMLButtonElement | null>(null);
  const catalogue = useProjectCatalogue(api, 0);
  const library = useOperatorLibrary(props.library);
  const items = catalogue.items ?? [];
  const ownScope = device.active;
  const explicit =
    (route.kind === "issues" || route.kind === "queue") &&
    route.params !== undefined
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
    setRoute(route.kind === "queue" ? { kind: "queue" } : { ...home });
  }
  function navigate(next: MobileRoute, returnOverride?: MobileRoute) {
    trail.current.push({
      route: returnOverride ?? pinnedRoute(),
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
  function openPanel(next: "menu" | "projects", trigger: HTMLButtonElement) {
    opener.current = trigger;
    setPanel(next);
  }
  function closeDrawer() {
    setPanel(null);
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
    if (panel !== null || !opener.current) return;
    const trigger = opener.current.isConnected ? opener.current : menu.current;
    trigger?.focus();
    opener.current = null;
  }, [panel]);
  function backPanel() {
    setPanel(panel === "menu-projects" ? "menu" : null);
  }
  function back() {
    if (panel !== null) {
      backPanel();
      return;
    }
    const previous = trail.current.pop();
    if (previous) {
      restore.current = previous.scroll;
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
  return (
    <div className="sb-mobile sb-shell">
      <header ref={header} className="sb-top">
        {route.kind !== "dashboard" && (
          <button
            type="button"
            className="sb-quiet sb-back"
            aria-label="Back"
            onClick={back}
          >
            <Glyph name="back" />
          </button>
        )}
        {route.kind !== "detail" &&
          route.kind !== "issues" &&
          route.kind !== "queue" && (
            <button
              className="sb-quiet sb-menu"
              ref={menu}
              type="button"
              aria-label="Open menu"
              aria-haspopup="dialog"
              onClick={(event) => openPanel("menu", event.currentTarget)}
            >
              <Glyph name="menu" />
            </button>
          )}
        {route.kind !== "settings" && route.kind !== "views" && (
          <ScopeButton
            scope={available ? scope : null}
            items={items}
            open={(event) => openPanel("projects", event.currentTarget)}
          />
        )}
        <span className="sb-refresh-slot" ref={setRefreshSlot} />
      </header>
      <main className="sb-screen">
        {route.kind !== "settings" && updates.banner}
        {message && <p role="status">{message}</p>}
        {queueErrors.map(({ id, stale }) => (
          <div className="sb-card" role="alert" key={id}>
            <p>
              {stale ? (
                <>
                  Issue #{id}. {staleApproval}
                </>
              ) : (
                <>
                  Queue change unconfirmed for issue #{id}. Check the current
                  task before trying again.
                </>
              )}
            </p>
            <button
              type="button"
              className="sb-quiet"
              onClick={() => clearQueueError(id)}
            >
              Dismiss
            </button>
          </div>
        ))}
        {alerts.message && (
          <p role="status">
            {alerts.message}{" "}
            <button type="button" className="sb-quiet" onClick={alerts.retry}>
              Retry alert
            </button>
          </p>
        )}
        {library.problem && (
          <div role="status" className="sb-card">
            <p>{library.problem}</p>
            <button
              type="button"
              disabled={!online || library.busy}
              onClick={library.retry}
            >
              {library.draft ? "Retry draft" : "Refresh"}
            </button>
            {library.draft && (
              <button
                type="button"
                className="sb-quiet"
                disabled={library.busy}
                onClick={library.discard}
              >
                Discard draft
              </button>
            )}
          </div>
        )}
        {route.kind === "settings" ? (
          <section className="sb-settings">
            <h1>Settings</h1>
            <div className="sb-settings-list">
              <MobileDjangoSettings expanded={!!props.resumeDjango} />
              <Notifications
                native={props.native}
                fetch={props.request}
                online={online}
                projects={items}
              />
              <section className="sb-theme-choice">
                <SettingTitle icon="theme" title="Theme" />
                <div role="group" aria-label="Theme">
                  {(["system", "light", "dark"] as const).map((value) => (
                    <button
                      key={value}
                      type="button"
                      aria-pressed={theme === value}
                      onClick={() => saveTheme(value)}
                    >
                      {value[0]?.toUpperCase() + value.slice(1)}
                    </button>
                  ))}
                </div>
              </section>
              {updates.settings}
              {props.renderSettings?.(props)}
              <details
                onToggle={(event) => {
                  if (!event.currentTarget.open) setConfirmAll(false);
                }}
              >
                <summary>
                  <SettingTitle
                    icon="account"
                    title="Account"
                    description={profile.email}
                  />
                </summary>
                <div className="sb-actions">
                  <button
                    type="button"
                    onClick={() => void props.signOut(false)}
                  >
                    Sign out
                  </button>
                  {confirmAll ? (
                    <>
                      <button
                        type="button"
                        onClick={() => void props.signOut(true)}
                      >
                        Confirm sign out everywhere
                      </button>
                      <button
                        type="button"
                        className="sb-quiet"
                        onClick={() => setConfirmAll(false)}
                      >
                        Cancel
                      </button>
                    </>
                  ) : (
                    <button
                      type="button"
                      className="sb-quiet"
                      onClick={() => setConfirmAll(true)}
                    >
                      Sign out everywhere
                    </button>
                  )}
                </div>
              </details>
            </div>
          </section>
        ) : route.kind === "views" ? (
          <section className="sb-views">
            <div className="sb-section-heading">
              <h1>Views</h1>
              <button
                type="button"
                className="sb-quiet sb-icon"
                aria-label="Refresh views"
                onClick={() => void library.refresh()}
              >
                <Glyph name="refresh" />
              </button>
            </div>
            {library.ready && !library.library.views.length && (
              <div className="sb-card">
                <h2>No saved views</h2>
                <p className="sb-subtle">
                  Save your filters in Issues to use them here.
                </p>
                <button
                  type="button"
                  onClick={() => navigate({ kind: "issues" })}
                >
                  Open issues
                </button>
              </div>
            )}
            {library.library.views.map((view) => {
              const filters = new URLSearchParams(view.params);
              const scopeText =
                filters
                  .getAll("project")
                  .map(
                    (slug) => items.find((p) => p.slug === slug)?.name ?? slug,
                  )
                  .join(", ") ||
                (filters.get("scope") === "all"
                  ? "All projects"
                  : "Current selection");
              return (
                <div className="sb-card sb-view" key={view.name}>
                  <button
                    type="button"
                    className="sb-quiet"
                    onClick={() =>
                      navigate({ kind: "issues", params: view.params })
                    }
                  >
                    <Glyph name="views" />
                    <span>
                      <strong>{view.name}</strong>
                      <small>
                        {[
                          scopeText,
                          filters.get("environment"),
                          filters.get("status") === "unresolved"
                            ? "Open"
                            : filters.get("status") === "all"
                              ? "All statuses"
                              : filters.get("status"),
                          filters.get("window") === "all"
                            ? "All time"
                            : filters.get("window"),
                        ]
                          .filter(Boolean)
                          .join(" · ")}
                      </small>
                    </span>
                    <Glyph name="next" size={17} />
                  </button>
                  <button
                    type="button"
                    className="sb-quiet"
                    aria-label={"Remove view " + view.name}
                    disabled={!canEditLibrary}
                    onClick={() => {
                      if (
                        window.confirm(
                          "Remove saved view “" +
                            view.name +
                            "” from all devices?",
                        )
                      )
                        library.edit({
                          views: library.library.views.filter(
                            (row) => row.name !== view.name,
                          ),
                        });
                    }}
                  >
                    <Glyph name="trash" size={18} />
                  </button>
                </div>
              );
            })}
          </section>
        ) : catalogue.items === null ? (
          catalogue.unavailable ? (
            <div role="status">
              <p>Projects unavailable.</p>
              <button
                type="button"
                onClick={(event) => openPanel("projects", event.currentTarget)}
              >
                Choose projects
              </button>
            </div>
          ) : (
            <p role="status">Checking projects…</p>
          )
        ) : !scope || !available ? (
          <div>
            <p role="alert">The project selection is unavailable.</p>
            <button
              type="button"
              onClick={(event) => openPanel("projects", event.currentTarget)}
            >
              Choose projects
            </button>
          </div>
        ) : route.kind === "dashboard" ? (
          <RefreshSlot value={refreshSlot}>
            <DashboardScreen
              api={api}
              scope={scope}
              projects={items}
              navigate={navigate}
              onLoaded={onLoaded}
              archive={archive}
            />
          </RefreshSlot>
        ) : route.kind === "queue" ? (
          <AgentQueueView
            refreshKey={queueRevision}
            api={api}
            scope={explicit ?? scopeParams(scope)}
            online={online}
            {...route.page}
            onLoaded={onLoaded}
            onPageChange={(initialStatus, initialAfter) => {
              listPosition.current = {
                source: route,
                pinned: { ...route, page: { initialStatus, initialAfter } },
              };
            }}
            onOpen={(item) => {
              if (!item.issueAvailable) return;
              navigate({
                kind: "detail",
                project: item.project,
                issueId: item.issueId,
                ...(item.evidenceAvailable
                  ? { eventId: item.eventId, taskId: item.id }
                  : {}),
              });
            }}
          />
        ) : route.kind === "issues" ? (
          <RefreshSlot value={refreshSlot}>
            <IssuesScreen
              api={api}
              params={
                explicit ??
                new URLSearchParams(
                  scopeParams(scope).toString() + "&status=unresolved",
                )
              }
              online={online}
              owner={owner}
              navigate={navigate}
              replace={replace}
              activateViews={library.edit}
              views={library.library.views}
              onLoaded={onListLoaded}
              onQueueError={reportQueueError}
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
            <DetailScreen
              key={JSON.stringify([
                route.project,
                route.issueId,
                route.eventId,
                route.taskId,
              ])}
              api={api}
              target={route}
              singleProject={route.project}
              canChangeAgent={(project) => online && canChange(project)}
              onQueueError={reportQueueError}
              filters={route.filters ?? ""}
              native={props.native}
              actions={(data, refresh) => (
                <IssueActions
                  api={api}
                  data={data}
                  online={online}
                  canChange={canChange(data.group.issue.project)}
                  hidden={archive.includes(archiveKey(data.group.issue))}
                  archive={(hidden) => setHidden(data.group.issue, hidden)}
                  refresh={refresh}
                />
              )}
            />
          </RefreshSlot>
        ) : null}
      </main>
      {panel !== null && (
        <Drawer
          panel={panel}
          activeScope={scope}
          openProjects={() => setPanel("menu-projects")}
          back={backPanel}
          currentRoute={route.kind}
          hasQueue={!!api.agentQueue}
          device={device}
          projects={items}
          email={profile.email}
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
          navigate={navigate}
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
}

function MobileDjangoSettings({ expanded }: { expanded: boolean }) {
  const state = useDotmail();
  if (!state?.owner) return null;
  return (
    <details open={expanded}>
      <summary>
        <SettingTitle
          icon="mail"
          title="Django"
          description={
            state.owner.connection.connected
              ? "Gmail connected"
              : "Gmail disconnected"
          }
        />
      </summary>
      <DotmailSettings native />
    </details>
  );
}
