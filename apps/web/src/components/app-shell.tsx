import { AccountMenu } from "./account-menu.js";
import { PreferenceSaveWarning } from "./account-settings.js";
import {
  createContext,
  useContext,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  type RefObject,
  type ReactNode,
} from "react";
import type { SystemStatus } from "../api/client.js";
import {
  allProjectCount,
  projectCount,
  type ProjectNavigation,
} from "../use-project-catalogue.js";
import type { ProjectEntry } from "../api/project-contract.js";
import { scopeSlugs, scopeLabel, type ScopeState } from "../project-scope.js";
import { useMedia } from "./use-media.js";
import { countDescription, ProjectPicker } from "./project-picker.js";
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
  const { apply, counts, items } = navigation;
  const mobile = useMedia("(max-width: 760px)");
  const projects = items ?? [];
  const total = allProjectCount(items, counts);
  const marks = useMemo(() => projectMarks(items ?? []), [items]);
  const nameCounts = useMemo(() => {
    const counts = new Map<string, number>();
    for (const { name } of items ?? [])
      counts.set(name, (counts.get(name) ?? 0) + 1);
    return counts;
  }, [items]);
  const [hint, setHint] = useState<{ title: string; top: number } | null>(null);
  function showHint(button: HTMLButtonElement | null) {
    const bounds = list.current?.getBoundingClientRect();
    const target = button?.getBoundingClientRect();
    if (
      !button ||
      !target ||
      !bounds ||
      target.bottom <= bounds.top ||
      target.top >= bounds.bottom
    ) {
      setHint(null);
      return;
    }
    setHint({ title: button.title, top: target.top });
  }
  const scroll = useContext(ProjectScroll);
  const list = useRef<HTMLUListElement>(null);
  useLayoutEffect(() => {
    if (list.current && scroll) list.current.scrollTop = scroll.current;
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
            <Icon name={prefs.expanded ? "panel-close" : "panel"} size={18} />
          </button>
        </div>
        <nav className="project-navigation" aria-label="Projects">
          <div className="project-tools">
            <ProjectPicker
              navigation={navigation}
              scope={state.scope}
              apply={apply}
            />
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
              </button>
            ) : null}
          </div>
          {projects.length > 0 ? (
            <button
              type="button"
              className="all-projects"
              aria-description={countDescription(total)}
              aria-current={state.scope?.kind === "all" ? "page" : undefined}
              onClick={() => apply({ kind: "all" })}
            >
              <Icon name="box" size={18} />
              <span>
                {mobile || !prefs.expanded ? (
                  <>
                    All <span className="sr-only">projects</span>
                  </>
                ) : (
                  "All projects"
                )}
              </span>{" "}
              <span className="project-count">{total ?? "—"}</span>
            </button>
          ) : null}
          {mobile ? (
            <select
              aria-label="Active project"
              className="mobile-scope"
              value={state.scope?.kind === "single" ? state.scope.slug : ""}
              onChange={(e) => apply({ kind: "single", slug: e.target.value })}
            >
              {state.scope?.kind !== "single" ? (
                <option value="" disabled>
                  {state.scope?.kind === "all" &&
                  projects.some((p) => p.enabled)
                    ? "Select project"
                    : scopeLabel(state)}
                </option>
              ) : null}
              {projects.map((p) => (
                <option key={p.id} value={p.slug}>
                  {p.name}
                  {nameCounts.get(p.name) === 1 ? "" : " · " + p.slug}
                  {p.enabled ? "" : " (disabled)"}
                </option>
              ))}
            </select>
          ) : (
            <ul
              ref={list}
              onScroll={(event) => {
                if (scroll) scroll.current = event.currentTarget.scrollTop;
                // Keyboard focus can scroll a shortcut into view after focus.
                showHint(event.currentTarget.querySelector("button:focus"));
              }}
            >
              {projects.map((p, index) => {
                const active = selected.includes(p.slug);
                const name = p.name + (p.enabled ? "" : " (disabled)");
                const count = projectCount(counts, p.slug);
                const title = name + " · " + p.slug;
                return (
                  <li key={p.id}>
                    <button
                      className={
                        active ? "project-link is-active" : "project-link"
                      }
                      type="button"
                      title={title}
                      aria-description={countDescription(count)}
                      aria-current={active ? "page" : undefined}
                      onMouseEnter={(e) => showHint(e.currentTarget)}
                      onFocus={(e) => showHint(e.currentTarget)}
                      onMouseLeave={() => setHint(null)}
                      onBlur={() => setHint(null)}
                      onKeyDown={(e) => {
                        if (e.key === "Escape") setHint(null);
                      }}
                      onClick={() => apply({ kind: "single", slug: p.slug })}
                    >
                      <span className="project-avatar" aria-hidden="true">
                        {marks[index]}
                      </span>
                      <span
                        className={prefs.expanded ? "project-name" : "sr-only"}
                      >
                        <span>{name}</span>{" "}
                        {name === p.slug ? null : <small>{p.slug}</small>}
                      </span>{" "}
                      <span className="project-count">{count ?? "—"}</span>
                    </button>
                    {hint?.title === title ? (
                      <span
                        role="tooltip"
                        className="project-hint"
                        style={{
                          top:
                            "clamp(8px, " +
                            String(hint.top) +
                            "px, 100dvh - 160px)",
                        }}
                      >
                        {title}
                      </span>
                    ) : null}
                  </li>
                );
              })}
            </ul>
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

function projectMarks(projects: readonly ProjectEntry[]): string[] {
  const frequency = new Map<string, number>();
  const choices = projects.map(({ slug, name }) => {
    const parts = slug.toUpperCase().split("-").filter(Boolean);
    // Only whole words in the slug or name indicate an environment.
    const environment = [
      ...parts,
      ...name.toUpperCase().split(/[\s._-]+/u),
    ].find((part) => part === "DEV" || part === "PROD");
    const stem = parts.filter((part) => part !== environment);
    const candidates = new Set<string>();
    const initial = Array.from(name.trim())[0]?.toUpperCase();
    if (environment) candidates.add(environment);
    else if (initial) candidates.add(initial);
    const add = (fragment: string) => {
      if (fragment)
        candidates.add(
          environment ? fragment + "-" + environment.charAt(0) : fragment,
        );
    };
    for (const word of stem.toReversed()) {
      if (!environment && word.length <= 4) add(word);
      add(word.slice(0, 2));
      add(word.slice(-2));
    }
    // Distinguish shared prefixes and suffixes by trying internal pairs.
    const compact = stem.join("");
    for (let i = 1; i < compact.length - 1; i++) add(compact.slice(i, i + 2));
    for (const mark of candidates)
      frequency.set(mark, (frequency.get(mark) ?? 0) + 1);
    return [...candidates];
  });
  // If every fragment collides, use the stable project identifier. Never
  // tie a shortcut to its position in a mutable catalogue.
  return choices.map(
    (marks, index) =>
      marks.find((mark) => frequency.get(mark) === 1) ??
      "#" + projects[index]!.id,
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
