import "./project-picker.css";
import { useRef, useState, type Ref } from "react";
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
  | "close"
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
  close,
  refreshing,
  refreshError,
  activeScope,
  scrollRef,
}: Props) {
  const [query, setQuery] = useState("");
  const [multiple, setMultiple] = useState<readonly string[] | null>(null);
  const [selectedOnly, setSelectedOnly] = useState(false);
  const search = useRef<HTMLInputElement>(null);
  const review = useRef<HTMLButtonElement>(null);
  const filter = query.trim().toLowerCase();
  const lastProject = projects.find(
    (project) => project.slug === device.lastSingle,
  );
  const current = activeScope ? scopeSlugs(activeScope) : [];
  const matches = [...projects]
    .filter(
      (project) =>
        (!selectedOnly || multiple?.includes(project.slug)) &&
        (project.name + " " + project.slug).toLowerCase().includes(filter),
    )
    .sort(
      (a, b) =>
        Number(favourites.includes(b.slug)) -
          Number(favourites.includes(a.slug)) || a.name.localeCompare(b.name),
    );
  const exists = (slug: string) =>
    projects.some((project) => project.slug === slug);
  const missing = multiple?.filter((slug) => !exists(slug)) ?? [];
  const valid =
    multiple && multiple.length >= 2 && !missing.length
      ? selection(multiple)
      : null;
  const atLimit = multiple?.length === 20;
  function toggle(slug: string) {
    if (!multiple) return;
    if (multiple.includes(slug)) {
      if (selectedOnly || !exists(slug)) review.current?.focus();
      setMultiple(multiple.filter((item) => item !== slug));
    } else if (!atLimit) {
      setMultiple([...multiple, slug]);
    }
  }
  function singleMode() {
    setMultiple(null);
    setSelectedOnly(false);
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
          <div
            className="sb-project-mode"
            role="group"
            aria-label="Selection mode"
          >
            <button
              type="button"
              className="sb-quiet"
              aria-pressed={multiple === null}
              onClick={singleMode}
            >
              One
            </button>
            <button
              type="button"
              className="sb-quiet"
              aria-label="Select multiple projects"
              aria-pressed={multiple !== null}
              onClick={() =>
                setMultiple(
                  multiple ??
                    (activeScope?.kind === "set"
                      ? activeScope.slugs
                      : device.lastSet),
                )
              }
            >
              Multiple
            </button>
          </div>
          <div className="sb-project-search">
            <Glyph name="search" />
            <input
              ref={search}
              type="search"
              aria-label="Find a project"
              placeholder="Find a project"
              value={query}
              onChange={(event) => setQuery(event.target.value)}
            />
            {query && (
              <button
                type="button"
                className="sb-quiet"
                aria-label="Clear search"
                onClick={() => {
                  setQuery("");
                  search.current?.focus();
                }}
              >
                <Glyph name="close" />
              </button>
            )}
          </div>
          <div className="sb-picker-help">
            {multiple ? (
              <>
                <span>Choose 2–20 projects</span>
                <button
                  type="button"
                  ref={review}
                  className="sb-quiet"
                  onClick={() => {
                    setSelectedOnly(!selectedOnly);
                    setQuery("");
                  }}
                >
                  {selectedOnly
                    ? "Show all"
                    : "Selected (" + multiple.length + ")"}
                </button>
              </>
            ) : (
              "Tap a project to switch."
            )}
          </div>
          <ul className="sb-project-list" aria-label="Project scopes">
            {multiple === null && filter === "" && (
              <li>
                <button
                  type="button"
                  className="sb-project-item"
                  aria-pressed={activeScope?.kind === "all"}
                  onClick={() => place({ kind: "all" })}
                >
                  All projects
                  {activeScope?.kind === "all" ? (
                    <SelectionMark selected />
                  ) : (
                    <Glyph name="next" size={18} />
                  )}
                </button>
              </li>
            )}
            {missing.map((slug) => (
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
                    <ProjectName
                      name={project.name}
                      disabled={!project.enabled}
                    />
                    <SelectionMark selected={current.includes(project.slug)} />
                  </button>
                ) : (
                  <label className="sb-project-item">
                    <input
                      type="checkbox"
                      disabled={atLimit && !multiple.includes(project.slug)}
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
          {matches.length === 0 && missing.length === 0 && (
            <p>
              {selectedOnly && !multiple?.length
                ? "No projects selected."
                : "No matching projects."}
            </p>
          )}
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
          <button
            type="button"
            className="sb-quiet"
            aria-label="Cancel selection"
            onClick={close}
          >
            Cancel
          </button>
          <span role="status">
            {multiple.length} selected
            {missing.length > 0 ? (
              <small>Remove unavailable projects.</small>
            ) : atLimit ? (
              <small>Limit reached</small>
            ) : multiple.length < 2 ? (
              <small>Select {2 - multiple.length} more</small>
            ) : null}
          </span>
          <button
            type="button"
            aria-label="Apply projects"
            disabled={!valid}
            onClick={() => valid && place(valid)}
          >
            Apply{valid && " (" + multiple.length + ")"}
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
