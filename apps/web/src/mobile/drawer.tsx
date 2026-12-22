import { ProjectName } from "./project-name.js";
import { Glyph } from "./glyph.js";
import { SignalMark } from "./mark.js";
import { useEffect, useRef, useState } from "react";
import type { ProjectEntry } from "../api/project-contract.js";
import { type Scope, scopeSlugs } from "../project-scope.js";
import type { MobileRoute } from "./navigation.js";
import { selection, type DeviceScope } from "./scope.js";

type Props = {
  currentRoute?: MobileRoute["kind"];
  device: DeviceScope;
  projects: readonly ProjectEntry[];
  email: string;
  favourites: readonly string[];
  canFavourite: boolean;
  favourite(slug: string): void;
  place(scope: Scope): void;
  navigate(route: MobileRoute): void;
  close(): void;
  refresh(): void;
};
export function Drawer({
  currentRoute,
  device,
  projects,
  email,
  favourites,
  canFavourite,
  favourite,
  place,
  navigate,
  close,
  refresh,
}: Props) {
  const [fullNames, setFullNames] = useState(false);
  const [query, setQuery] = useState("");
  const [multiple, setMultiple] = useState<readonly string[] | null>(null);
  const [message, setMessage] = useState("");
  const dialog = useRef<HTMLDialogElement>(null);
  const current = device.active ? scopeSlugs(device.active) : [];
  useEffect(() => {
    const target = dialog.current;
    if (target?.showModal) target.showModal();
    else if (target) target.open = true;
    return () => {
      if (target?.open && target.close) target.close();
    };
  }, []);
  const matches = [...projects]
    .filter((project) =>
      (project.name + " " + project.slug)
        .toLocaleLowerCase()
        .includes(query.trim().toLocaleLowerCase()),
    )
    .sort(
      (a, b) =>
        Number(favourites.includes(b.slug)) -
          Number(favourites.includes(a.slug)) || a.name.localeCompare(b.name),
    );
  const exists = (slug: string) =>
    projects.some((project) => project.slug === slug);
  const valid =
    multiple !== null && multiple.length >= 2 && multiple.every(exists)
      ? selection(multiple)
      : null;
  function toggle(slug: string) {
    if (!multiple) return;
    if (!multiple.includes(slug) && multiple.length >= 20) {
      setMessage("Choose at most 20 projects.");
      return;
    }
    setMessage("");
    setMultiple(
      multiple.includes(slug)
        ? multiple.filter((item) => item !== slug)
        : [...multiple, slug],
    );
  }
  return (
    <dialog
      ref={dialog}
      className="sb-drawer"
      aria-label="SentryBox menu"
      onCancel={(event) => {
        event.preventDefault();
        close();
      }}
      onClick={(event) => {
        if (event.target !== event.currentTarget) return;
        const bounds = event.currentTarget.getBoundingClientRect();
        if (event.clientX >= bounds.right) close();
      }}
    >
      <header className="sb-drawer-title">
        <strong>
          <SignalMark />
          SentryBox
        </strong>
        <button
          type="button"
          className="sb-quiet"
          onClick={close}
          aria-label="Close menu"
        >
          <Glyph name="close" />
        </button>
      </header>
      <div className="sb-drawer-scroll">
        <nav aria-label="Screens" className="sb-drawer-links">
          <button
            type="button"
            aria-current={currentRoute === "dashboard" ? "page" : undefined}
            onClick={() => navigate({ kind: "dashboard" })}
          >
            <Glyph name="dashboard" />
            Dashboard
          </button>
          <button
            type="button"
            aria-current={currentRoute === "issues" ? "page" : undefined}
            onClick={() => navigate({ kind: "issues" })}
          >
            <Glyph name="issues" />
            Issues
          </button>
          <button
            type="button"
            aria-current={currentRoute === "views" ? "page" : undefined}
            onClick={() => navigate({ kind: "views" })}
          >
            <Glyph name="views" />
            Views
          </button>
        </nav>
        <section aria-label="Project scope" className="sb-drawer-projects">
          <div className="sb-project-mode">
            <h2>Projects</h2>
            <button
              type="button"
              className="sb-quiet"
              aria-label={
                multiple ? "Cancel selection" : "Choose multiple projects"
              }
              onClick={() => {
                setMessage("");
                setMultiple(
                  multiple
                    ? null
                    : device.active?.kind === "set"
                      ? device.active.slugs
                      : device.lastSet,
                );
              }}
            >
              {multiple ? "Cancel" : "Select multiple"}
            </button>
          </div>
          <label className="sb-search">
            <input
              type="search"
              aria-label="Find a project"
              placeholder="Find a project"
              value={query}
              onChange={(event) => setQuery(event.target.value)}
            />
          </label>
          {projects.some((p) => p.name.length > 18) && (
            <button
              type="button"
              className="sb-quiet sb-name-toggle"
              aria-pressed={fullNames}
              onClick={() => setFullNames(!fullNames)}
            >
              {fullNames ? "Shorten names" : "Show full names"}
            </button>
          )}
          {!multiple && (
            <>
              <button
                type="button"
                className="sb-quiet"
                aria-pressed={device.active?.kind === "all"}
                onClick={() => place({ kind: "all" })}
              >
                All projects
              </button>
              {device.lastSingle &&
                exists(device.lastSingle) &&
                device.lastSingle !==
                  (current.length === 1 ? current[0] : null) && (
                  <button
                    type="button"
                    className="sb-quiet"
                    onClick={() =>
                      place({ kind: "single", slug: device.lastSingle! })
                    }
                  >
                    Last project: {device.lastSingle}
                  </button>
                )}
            </>
          )}
          {multiple
            ?.filter((slug) => !exists(slug))
            .map((slug) => (
              <button
                key={slug}
                type="button"
                className="sb-quiet"
                onClick={() => toggle(slug)}
              >
                Remove unavailable project {slug}
              </button>
            ))}
          <ul className="sb-project-list">
            {matches.map((project) => (
              <li key={project.id}>
                {multiple === null ? (
                  <button
                    type="button"
                    className="sb-project-item"
                    aria-pressed={current.includes(project.slug)}
                    onClick={() =>
                      place({ kind: "single", slug: project.slug })
                    }
                  >
                    <ProjectName
                      compact={!fullNames && project.name.length > 18}
                      name={project.name}
                      disabled={!project.enabled}
                    />
                  </button>
                ) : (
                  <label className="sb-project-item">
                    <input
                      type="checkbox"
                      checked={multiple.includes(project.slug)}
                      onChange={() => toggle(project.slug)}
                    />
                    <ProjectName
                      compact={!fullNames && project.name.length > 18}
                      name={project.name}
                      disabled={!project.enabled}
                    />
                  </label>
                )}
                {multiple === null && (
                  <button
                    type="button"
                    className="sb-quiet"
                    aria-pressed={favourites.includes(project.slug)}
                    aria-label={"Favourite " + project.name}
                    disabled={!canFavourite}
                    onClick={() => favourite(project.slug)}
                  >
                    <Glyph name="star" size={18} />
                  </button>
                )}
              </li>
            ))}
          </ul>
          {matches.length === 0 && <p>No matching projects.</p>}
          <button type="button" className="sb-quiet" onClick={refresh}>
            Refresh projects and views
          </button>
        </section>
        <footer className="sb-drawer-account">
          <small>{email}</small>
          <button type="button" onClick={() => navigate({ kind: "settings" })}>
            Account and settings
          </button>
        </footer>
      </div>
      {multiple && (
        <div className="sb-drawer-selection">
          <span role="status">
            {message || multiple.length + " selected · 2–20"}
          </span>
          <button
            type="button"
            aria-label="Apply projects"
            disabled={!valid}
            onClick={() => valid && place(valid)}
          >
            Apply
          </button>
        </div>
      )}
    </dialog>
  );
}
