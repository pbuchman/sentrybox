import { useRef, type ReactNode } from "react";
import type { SystemStatus } from "../api/client.js";
import type { ProjectEntry } from "../api/project-contract.js";
import { usePreferences } from "../preferences.js";
import { CubeMark, Icon } from "./icons.js";
import { useMedia } from "./use-media.js";

interface AppShellProps {
  readonly projects: readonly ProjectEntry[];
  readonly onNewProject: ((trigger: HTMLButtonElement) => void) | undefined;
  readonly activeProjectSlug: string | null;
  readonly system: SystemStatus | null;
  readonly onSelectProject: (slug: string) => void;
  readonly inert?: boolean;
  readonly children: ReactNode;
}

export function AppShell({
  projects,
  onNewProject,
  activeProjectSlug,
  system,
  onSelectProject,
  inert,
  children,
}: AppShellProps) {
  const mobile = useMedia("(max-width: 760px)");
  const { prefs, change, failed, source } = usePreferences();
  const active = projects.find((project) => project.slug === activeProjectSlug);
  const healthy =
    system?.status === "ok" &&
    system.ingest.accepting &&
    system.outbox.deadLetter === 0;

  return (
    <div
      className={
        prefs.expanded ? "product-shell" : "product-shell is-collapsed"
      }
      inert={inert}
    >
      {mobile ? null : (
        <aside className="project-rail" aria-label="Project navigation">
          <a className="brand" href="/">
            <CubeMark variant="dark" />
            <span>SentryBox</span>
          </a>
          <button
            type="button"
            className="rail-tool"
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
            <div className="project-navigation-heading">
              <h2>Projects</h2>
              <NewProjectButton onNewProject={onNewProject} />
            </div>
            {projects.length === 0 ? (
              <p className="rail-empty">No projects yet</p>
            ) : (
              <ul>
                {projects.map((project) => (
                  <li key={project.id}>
                    <button
                      className={
                        project.slug === activeProjectSlug
                          ? "project-link is-active"
                          : "project-link"
                      }
                      type="button"
                      aria-current={
                        project.slug === activeProjectSlug ? "page" : undefined
                      }
                      onClick={() => onSelectProject(project.slug)}
                    >
                      <span className="project-avatar" aria-hidden="true">
                        {project.name.slice(0, 1).toUpperCase()}
                      </span>
                      <span>
                        {project.name + (project.enabled ? "" : " (disabled)")}
                      </span>
                    </button>
                  </li>
                ))}
              </ul>
            )}
          </nav>
          <Appearance />
          <div
            title={system === null ? "System unavailable" : systemLabel(system)}
            className={healthy ? "system-state is-healthy" : "system-state"}
            aria-live="polite"
          >
            {healthy ? (
              <Icon name="check-circle" size={20} />
            ) : (
              <Icon name="error" size={20} />
            )}
            <span>
              {system === null ? "System unavailable" : systemLabel(system)}
            </span>
          </div>
        </aside>
      )}
      {mobile ? (
        <div className="mobile-app-header">
          <a className="brand" href="/">
            <CubeMark variant="dark" />
            <span>SentryBox</span>
          </a>
          <Appearance />
        </div>
      ) : null}
      <div className="product-main">
        {mobile ? (
          <div className="mobile-project-region">
            <label className="mobile-project-picker">
              <span className="sr-only">Active project</span>
              <span className="project-avatar" aria-hidden="true">
                {(active?.name ?? "P").slice(0, 1).toUpperCase()}
              </span>
              <select
                aria-label="Active project"
                value={activeProjectSlug ?? ""}
                onChange={(event) => onSelectProject(event.target.value)}
              >
                <option value="" disabled>
                  Select a project
                </option>
                {projects.map((project) => (
                  <option key={project.id} value={project.slug}>
                    {project.name + (project.enabled ? "" : " (disabled)")}
                  </option>
                ))}
              </select>
            </label>
            <NewProjectButton onNewProject={onNewProject} />
          </div>
        ) : null}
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

function NewProjectButton({
  onNewProject,
}: Pick<AppShellProps, "onNewProject">) {
  return onNewProject === undefined ? null : (
    <button
      className="button new-project-button"
      type="button"
      onClick={(event) => onNewProject(event.currentTarget)}
    >
      New project
    </button>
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
