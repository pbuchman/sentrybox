import { ShortcutHelp } from "./shortcut-help.js";
import { useRef, type ReactNode } from "react";
import type { SystemStatus } from "../api/client.js";
import type { ProjectNavigation } from "../use-project-catalogue.js";
import { scopeSlugs, scopeLabel, type ScopeState } from "../project-scope.js";
import { useMedia } from "./use-media.js";
import { ProjectPicker } from "./project-picker.js";
import { usePreferences } from "../preferences.js";
import { CubeMark, Icon } from "./icons.js";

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
          <span>Collapse navigation</span>
        </button>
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
          {navigation.onCreate ? (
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
              <ul>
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
        <ShortcutHelp />
        <Appearance />
        <div
          title={label}
          className={healthy ? "system-state is-healthy" : "system-state"}
          aria-live="polite"
        >
          <Icon name={healthy ? "check-circle" : "error"} size={18} />
          <span>{label}</span>
        </div>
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

function Appearance() {
  const { prefs, change, failed, clear } = usePreferences();
  const panel = useRef<HTMLDialogElement>(null);
  return (
    <>
      <button
        className="rail-tool"
        type="button"
        aria-label="Appearance"
        aria-haspopup="dialog"
        title="Appearance"
        onClick={() => panel.current?.showModal()}
      >
        <Icon name="appearance" size={18} />
        <span>Appearance</span>
      </button>
      <dialog
        className="preference-dialog"
        ref={panel}
        aria-labelledby="appearance-title"
      >
        <div className="dialog-heading">
          <h2 id="appearance-title">Appearance</h2>
          <button
            type="button"
            aria-label="Close appearance"
            className="button"
            onClick={() => panel.current?.close()}
          >
            <Icon name="close" />
          </button>
        </div>
        <fieldset>
          <legend>Theme</legend>
          {(["system", "light", "dark"] as const).map((theme) => (
            <label key={theme}>
              <input
                type="radio"
                name="theme"
                checked={prefs.theme === theme}
                onChange={() => change({ theme })}
              />
              {theme[0]?.toUpperCase()}
              {theme.slice(1)}
            </label>
          ))}
        </fieldset>
        <p>
          Everyone using this browser profile shares these settings. Clearing
          removes saved views, archive markers and preferences for this data
          source.
        </p>
        <button className="button" type="button" onClick={() => clear()}>
          Clear local preferences
        </button>
        {failed ? (
          <p role="alert">
            Preferences unavailable or not saved. Check browser storage.
          </p>
        ) : null}
      </dialog>
    </>
  );
}
