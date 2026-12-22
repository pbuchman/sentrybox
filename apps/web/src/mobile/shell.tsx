import { Glyph } from "./glyph.js";
import { SignalMark } from "./mark.js";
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
import { scopeLabel, scopeParams, type Scope } from "../project-scope.js";
import type { OperatorContext } from "./account.js";
import {
  archiveKey,
  pruneArchive,
  readAndroidArchive,
  saveAndroidArchive,
  type ArchiveIssue,
} from "../local-archive.js";
import { SettingTitle } from "./settings-row.js";
import { Updates } from "./updates.js";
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
export function MobileShell(
  props: OperatorContext & {
    renderScreen?: (context: ScreenContext) => ReactNode;
    renderSettings?: (context: OperatorContext) => ReactNode;
  },
) {
  const { profile, api, online } = props;
  const account = profile.accountKey;
  const themeKey = "sentrybox.android-theme.v1." + account;
  const [archive, setArchive] = useState(() => readAndroidArchive(account));
  const [theme, setTheme] = useState(() => themeFor(themeKey));
  const [device, setDevice] = useState(() => readScope(account));
  const [drawer, setDrawer] = useState(false);
  const [route, setRoute] = useState<MobileRoute>(home);
  const [message, setMessage] = useState("");
  const [confirmAll, setConfirmAll] = useState(false);
  const trail = useRef<ReturnPoint[]>([]);
  const restore = useRef(0);
  const menu = useRef<HTMLButtonElement>(null);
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
  const scopeName =
    scope && available
      ? scopeLabel({ scope, items, owner: null, reason: null })
      : "Choose projects";

  function select(scope: Scope) {
    if (catalogue.items === null || missingProjects(scope, items).length)
      return;
    const next = rememberScope(device, scope);
    if (!writeScope(account, next))
      setMessage("This device could not save the selection.");
    else setMessage("");
    setDevice(next);
    setDrawer(false);
    trail.current = [];
    restore.current = 0;
    setRoute({ ...home });
  }
  function navigate(next: MobileRoute, returnOverride?: MobileRoute) {
    trail.current.push({
      route: returnOverride ?? route,
      scroll: window.scrollY,
    });
    restore.current = 0;
    setDrawer(false);
    setRoute(next);
  }
  const alerts = usePendingAlert(props.native, props.request, navigate, online);
  function replace(next: MobileRoute) {
    restore.current = 0;
    setRoute(next);
  }
  function closeDrawer() {
    setDrawer(false);
    menu.current?.focus();
  }
  function back() {
    if (drawer) {
      closeDrawer();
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
  useLayoutEffect(() => {
    document.documentElement.dataset.theme = theme;
    return () => {
      delete document.documentElement.dataset.theme;
    };
  }, [theme]);
  const canEditLibrary =
    online && library.ready && !library.busy && !library.draft;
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
      <header className="sb-top">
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
        <button
          className="sb-quiet sb-menu"
          ref={menu}
          type="button"
          aria-label="Open menu"
          onClick={() => setDrawer(true)}
        >
          <Glyph name="menu" />
        </button>
        <strong>
          <SignalMark size={26} />
          SentryBox
        </strong>
        {route.kind !== "settings" && route.kind !== "views" && (
          <button
            type="button"
            className="sb-quiet sb-scope-label"
            onClick={() => setDrawer(true)}
          >
            <span>{scopeName}</span>
            <Glyph name="down" size={16} />
          </button>
        )}
      </header>
      <main className="sb-screen">
        {message && <p role="status">{message}</p>}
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
              <Updates native={props.native} />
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
          <p role="status">
            {catalogue.unavailable
              ? "Projects unavailable. Open the menu to retry."
              : "Checking projects…"}
          </p>
        ) : !scope || !available ? (
          <p role="alert">
            The saved project selection is unavailable. Reopen the menu and
            choose a scope.
          </p>
        ) : route.kind === "dashboard" ? (
          <DashboardScreen
            api={api}
            scope={scope}
            projects={items}
            navigate={navigate}
            onLoaded={onLoaded}
            archive={archive}
          />
        ) : route.kind === "issues" ? (
          <IssuesScreen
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
            onLoaded={onLoaded}
            depth={route.depth ?? 0}
            archive={archive}
          />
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
          <DetailScreen
            key={`${route.project}/${route.issueId}/${route.eventId ?? ""}`}
            api={api}
            target={route}
            filters={route.filters ?? ""}
            native={props.native}
            actions={(data, refresh) => (
              <IssueActions
                api={api}
                data={data}
                online={online}
                canChange={
                  !catalogue.unavailable &&
                  items.some(
                    (item) =>
                      item.slug === data.group.issue.project.slug &&
                      item.id === data.group.issue.project.id &&
                      item.enabled,
                  )
                }
                hidden={archive.includes(archiveKey(data.group.issue))}
                archive={(hidden) => setHidden(data.group.issue, hidden)}
                refresh={refresh}
              />
            )}
          />
        ) : null}
      </main>
      {drawer && (
        <Drawer
          currentRoute={route.kind}
          device={device}
          projects={items}
          email={profile.email}
          favourites={library.library.favourites}
          canFavourite={!!canEditLibrary}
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
          refresh={() => {
            catalogue.retry();
            void library.refresh();
          }}
        />
      )}
    </div>
  );
}
