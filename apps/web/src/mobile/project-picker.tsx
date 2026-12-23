import { useState, type Ref } from "react";
import { Glyph } from "./glyph.js";
import { ProjectName } from "./project-name.js";
import { selection } from "./scope.js";
import { type Scope, scopeSlugs } from "../project-scope.js";
import type { DrawerProps } from "./drawer.js";

type Props = Pick<
  DrawerProps,
  | "device"
  | "projects"
  | "favourites"
  | "canFavourite"
  | "favourite"
  | "place"
  | "refreshing"
  | "refreshError"
> & { activeScope: Scope | null; scrollRef: Ref<HTMLDivElement> };

export function ProjectPicker({
  device,
  projects,
  favourites,
  canFavourite,
  favourite,
  place,
  refreshing,
  refreshError,
  activeScope,
  scrollRef,
}: Props) {
  const [query, setQuery] = useState("");
  const [multiple, setMultiple] = useState<readonly string[] | null>(null);
  const [message, setMessage] = useState("");
  const filter = query.trim().toLowerCase();
  const lastProject = projects.find(
    (project) => project.slug === device.lastSingle,
  );
  const current = activeScope ? scopeSlugs(activeScope) : [];
  const matches = [...projects]
    .filter((project) =>
      (project.name + " " + project.slug).toLowerCase().includes(filter),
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
    <>
      <div className="sb-drawer-scroll" ref={scrollRef}>
        <section aria-label="Project scope" className="sb-drawer-projects">
          {refreshing && (
            <p className="sb-project-refresh-message" role="status">
              Refreshing…
            </p>
          )}
          {refreshError && (
            <p className="sb-project-refresh-message" role="alert">
              {refreshError}
            </p>
          )}
          <header className="sb-project-mode">
            <button
              type="button"
              className="sb-quiet"
              aria-label={
                multiple ? "Cancel selection" : "Select multiple projects"
              }
              onClick={() => {
                setMessage("");
                setMultiple(
                  multiple
                    ? null
                    : activeScope?.kind === "set"
                      ? activeScope.slugs
                      : device.lastSet,
                );
              }}
            >
              {multiple ? "Cancel" : "Select multiple"}
            </button>
          </header>
          <label className="sb-project-search">
            <Glyph name="search" />
            <span>Find a project</span>
            <input
              type="search"
              value={query}
              onChange={(event) => setQuery(event.target.value)}
            />
          </label>
          <ul className="sb-project-list" aria-label="Project scopes">
            {multiple === null && filter === "" && (
              <li>
                <button
                  type="button"
                  className="sb-project-item"
                  aria-pressed={activeScope?.kind === "all"}
                  onClick={() => place({ kind: "all" })}
                >
                  <SelectionMark selected={activeScope?.kind === "all"} />
                  All projects
                </button>
              </li>
            )}
            {multiple
              ?.filter((slug) => !exists(slug))
              .map((slug) => (
                <li key={slug}>
                  <label className="sb-project-item">
                    <input
                      type="checkbox"
                      checked
                      onChange={() => toggle(slug)}
                    />
                    <CheckboxMark />
                    Remove unavailable project {slug}
                  </label>
                </li>
              ))}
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
                    <SelectionMark selected={current.includes(project.slug)} />
                    <ProjectName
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
                    <CheckboxMark />
                    <ProjectName
                      name={project.name}
                      disabled={!project.enabled}
                    />
                  </label>
                )}
                {multiple === null && (
                  <button
                    type="button"
                    className="sb-quiet sb-project-favourite"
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
          {multiple === null &&
            filter === "" &&
            lastProject &&
            !current.includes(lastProject.slug) && (
              <button
                type="button"
                className="sb-quiet sb-last-project"
                onClick={() =>
                  place({ kind: "single", slug: lastProject.slug })
                }
              >
                <span>Last project</span>
                <ProjectName
                  name={lastProject.name}
                  disabled={!lastProject.enabled}
                />
              </button>
            )}
        </section>
      </div>
      {multiple && (
        <div className="sb-drawer-selection">
          <span role="status">
            {multiple.length} selected · 2–20
            {message && <small>{message}</small>}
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
    </>
  );
}

function SelectionMark({ selected }: { selected: boolean }) {
  return (
    <span className="sb-selection-mark" aria-hidden="true">
      {selected && <Glyph name="check" size={18} />}
    </span>
  );
}

function CheckboxMark() {
  return (
    <span className="sb-project-checkbox-mark" aria-hidden="true">
      <Glyph name="check" size={14} />
    </span>
  );
}
