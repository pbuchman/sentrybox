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
        <button
          className="sb-quiet"
          ref={menu}
          type="button"
          aria-label="Open menu"
          onClick={() => setDrawer(true)}
        >
          ☰
        </button>
        <strong>SentryBox</strong>
        <span className="sb-scope-label">{scopeName}</span>
      </header>
      <main className="sb-screen">
        {route.kind !== "dashboard" && (
          <button type="button" className="sb-quiet sb-back" onClick={back}>
            ← Back
          </button>
        )}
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
          <section className="sb-card">
            <h1>Settings</h1>
            <p>{profile.email}</p>
            <label>
              Theme{" "}
              <select
                value={theme}
                onChange={(event) => saveTheme(event.target.value as Theme)}
              >
                <option value="system">System</option>
                <option value="light">Light</option>
                <option value="dark">Dark</option>
              </select>
            </label>
            <Notifications
              native={props.native}
              fetch={props.request}
              online={online}
            />
            <Updates native={props.native} />
            {props.renderSettings?.(props)}
            <div className="sb-actions">
              <button type="button" onClick={() => void props.signOut(false)}>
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
          </section>
        ) : route.kind === "views" ? (
          <section>
            <h1>Views</h1>
            {library.ready && !library.library.views.length && (
              <p>No saved views.</p>
            )}
            {library.library.views.map((view) => (
              <div className="sb-card sb-actions" key={view.name}>
                <button
                  type="button"
                  onClick={() =>
                    navigate({ kind: "issues", params: view.params })
                  }
                >
                  {view.name}
                </button>
                <button
                  type="button"
                  className="sb-quiet"
                  disabled={!canEditLibrary}
                  onClick={() =>
                    library.edit({
                      views: library.library.views.filter(
                        (row) => row.name !== view.name,
                      ),
                    })
                  }
                >
                  Remove view
                </button>
              </div>
            ))}
            <button
              type="button"
              className="sb-quiet"
              onClick={() => void library.refresh()}
            >
              Refresh views
            </button>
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
