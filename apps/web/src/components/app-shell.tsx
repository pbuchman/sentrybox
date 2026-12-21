import { AccountMenu } from "./account-menu.js";
import { PreferenceSaveWarning } from "./account-settings.js";
import {
  createContext,
  useContext,
  useLayoutEffect,
  useRef,
  type RefObject,
  type ReactNode,
} from "react";
import type { SystemStatus } from "../api/client.js";
import type { ProjectNavigation } from "../use-project-catalogue.js";
import { scopeSlugs, scopeLabel, type ScopeState } from "../project-scope.js";
import { useMedia } from "./use-media.js";
import { ProjectPicker } from "./project-picker.js";
import { usePreferences } from "../preferences.js";
import { CubeMark, Icon } from "./icons.js";

// Routes remount their shell. Keep only the rail position for this open app.
export const ProjectScroll = createContext<RefObject<number> | null>(null);

interface AppShellProps {
  readonly navigation: ProjectNavigation;
  readonly state: ScopeState;
  readonly system: SystemStatus | null;
  readonly inert?: boolean;
  readonly queueStatus?: ReactNode;
  readonly children: ReactNode;
}
export function AppShell({
  navigation,
  state,
  system,
  inert,
  queueStatus,
  children,
}: AppShellProps) {
  const { prefs, change, failed, source } = usePreferences();
  const { apply } = navigation;
  const mobile = useMedia("(max-width: 760px)");
  const projects = navigation.items ?? [];
  const scroll = useContext(ProjectScroll);
  const list = useRef<HTMLUListElement>(null);
  useLayoutEffect(() => {
    if (list.current && scroll && prefs.expanded)
      list.current.scrollTop = scroll.current;
  }, [scroll, mobile, prefs.expanded, projects.length]);
  const selected = state.scope ? scopeSlugs(state.scope) : [];
  const healthy =
    system?.status === "ok" &&
    system.ingest.accepting &&
    system.outbox.deadLetter === 0;
  const label = system === null ? "System unavailable" : systemLabel(system);
  return (
    <div
      className={
        prefs.expanded ? "product-shell" : "product-shell is-collapsed"
      }
      inert={inert}
    >
      <aside className="project-rail" aria-label="Project navigation">
        <div className="rail-heading">
          <a className="brand" href="/" aria-label="SentryBox">
            <CubeMark variant="dark" />
            <span>SentryBox</span>
          </a>
          <button
            type="button"
            className="rail-tool rail-collapse"
            aria-expanded={prefs.expanded}
            aria-label={
              prefs.expanded ? "Collapse navigation" : "Expand navigation"
            }
            title={prefs.expanded ? "Collapse navigation" : "Expand navigation"}
            onClick={() => change({ expanded: !prefs.expanded })}
          >
            <Icon name="panel" size={18} />
          </button>
        </div>
        <nav className="project-navigation" aria-label="Projects">
          <ProjectPicker
            navigation={navigation}
            scope={state.scope}
            apply={apply}
          />
          {mobile ? (
            <select
              aria-label="Active project"
              className="mobile-scope"
              value={state.scope?.kind === "single" ? state.scope.slug : ""}
              onChange={(e) => apply({ kind: "single", slug: e.target.value })}
            >
              {state.scope?.kind !== "single" ? (
                <option value="" disabled>
                  {scopeLabel(state)}
                </option>
              ) : null}
              {projects.map((p) => (
                <option key={p.id} value={p.slug}>
                  {p.name}
                  {p.enabled ? "" : " (disabled)"}
                </option>
              ))}
            </select>
          ) : null}
          {navigation.onCreate && projects.length > 0 ? (
            <button
              type="button"
              aria-label="New project"
              className="rail-tool new-project-button"
              title="New project"
              onClick={(e) => navigation.onCreate?.(e.currentTarget)}
            >
              <svg
                width="18"
                height="18"
                viewBox="0 0 24 24"
                aria-hidden="true"
                stroke="currentColor"
                strokeWidth="1.75"
                strokeLinecap="round"
              >
                <path d="M4 12h16M12 4v16" />
              </svg>
              <span>New project</span>
            </button>
          ) : null}
          {mobile ? null : (
            <>
              <h2>Projects</h2>
              <ul
                ref={list}
                onScroll={(event) => {
                  if (scroll && prefs.expanded)
                    scroll.current = event.currentTarget.scrollTop;
                }}
              >
                {projects.map((p) => {
                  const active = selected.includes(p.slug);
                  const name = p.name + (p.enabled ? "" : " (disabled)");
                  return (
                    <li key={p.id}>
                      <button
                        className={
                          active ? "project-link is-active" : "project-link"
                        }
                        type="button"
                        aria-label={name}
                        title={name + " · " + p.slug}
                        aria-current={active ? "page" : undefined}
                        onClick={() => apply({ kind: "single", slug: p.slug })}
                      >
                        <span className="project-avatar" aria-hidden="true">
                          {Array.from(p.name)[0]?.toUpperCase()}
                        </span>
                        <span>{name}</span>
                      </button>
                    </li>
                  );
                })}
              </ul>
            </>
          )}
        </nav>
        {queueStatus}
        <div
          title={label}
          className={healthy ? "system-state is-healthy" : "system-state"}
          aria-live="polite"
        >
          <Icon name={healthy ? "check-circle" : "error"} size={18} />
          <span>{label}</span>
        </div>
        <AccountMenu />
      </aside>
      <div className="product-main">
        {source === "fixture" ? (
          <div className="demo-label">
            Demo · Synthetic data · Clock fixed at 30 Jul 2026, 12:00 UTC
          </div>
        ) : null}
        {failed ? (
          <div className="storage-warning" role="status">
            Local preferences unavailable or not saved. Check browser storage.
          </div>
        ) : null}
        <PreferenceSaveWarning />
        {children}
      </div>
    </div>
  );
}

function systemLabel(system: SystemStatus): string {
  if (system.status === "critical") return "System needs attention";
  if (!system.ingest.accepting) return "Ingest paused";
  if (system.outbox.deadLetter > 0) {
    return `${String(system.outbox.deadLetter)} failed deliveries`;
  }
  if (system.status === "not_ready") return "System starting";
  return "System healthy";
}
