import "./project-picker.css";
import { useRef, useState } from "react";
import { Glyph } from "./glyph.js";
import { ProjectName } from "./project-name.js";
import type { DrawerProps } from "./drawer.js";
import type { ProjectEntry } from "../api/project-contract.js";
import { scopeSlugs } from "../project-scope.js";

type Props = Pick<
  DrawerProps,
  | "activeScope"
  | "device"
  | "projects"
  | "favourites"
  | "canFavourite"
  | "favourite"
  | "place"
> & {
  multiple: readonly string[] | null;
  setMultiple(next: readonly string[] | null): void;
  missing: readonly string[];
};

export function ProjectPicker({
  activeScope,
  projects,
  device,
  favourites,
  canFavourite,
  favourite,
  place,
  multiple,
  setMultiple,
  missing,
}: Props) {
  const [query, setQuery] = useState("");
  const [selectedOnly, setSelectedOnly] = useState(false);
  const search = useRef<HTMLInputElement>(null);
  const review = useRef<HTMLButtonElement>(null);
  const filter = query.trim().toLowerCase();
  const lastProject = projects.find(
    (project) => project.slug === device.lastSingle,
  );
  const current = activeScope ? scopeSlugs(activeScope) : [];
  const matches = projects
    .filter(
      (project) =>
        (!selectedOnly || multiple?.includes(project.slug)) &&
        (project.name + " " + project.slug).toLowerCase().includes(filter),
    )
    .sort((a, b) => a.name.localeCompare(b.name));
  const starred = matches.filter((p) => favourites.includes(p.slug));
  const others = matches.filter((p) => !favourites.includes(p.slug));
  const atLimit = multiple?.length === 20;
  const allChecked = multiple?.length === projects.length && !missing.length;
  const allowSelectAll =
    !allChecked &&
    projects.length >= 2 &&
    projects.length <= 20 &&
    !missing.length;
  function toggle(slug: string) {
    if (!multiple) return;
    if (multiple.includes(slug)) {
      if (selectedOnly || missing.includes(slug)) review.current?.focus();
      setMultiple(multiple.filter((item) => item !== slug));
    } else if (!atLimit) setMultiple([...multiple, slug]);
  }
  function group(label: string, rows: ProjectEntry[]) {
    if (!rows.length) return null;
    return (
      <>
        <h3>
          {label} ({rows.length})
        </h3>
        <ul className="sb-project-list" aria-label={label}>
          {rows.map((project) => {
            const selected =
              activeScope?.kind === "single" &&
              activeScope.slug === project.slug;
            const name = (
              <ProjectName name={project.name} disabled={!project.enabled} />
            );
            return (
              <li key={project.id}>
                {multiple === null ? (
                  <button
                    type="button"
                    className="sb-quiet sb-project-item"
                    aria-pressed={selected}
                    onClick={() =>
                      place({ kind: "single", slug: project.slug })
                    }
                  >
                    {name}
                    {selected && <Glyph name="check" size={18} />}
                  </button>
                ) : (
                  <label className="sb-project-item">
                    <input
                      type="checkbox"
                      disabled={atLimit && !multiple.includes(project.slug)}
                      checked={multiple.includes(project.slug)}
                      onChange={() => toggle(project.slug)}
                    />
                    {name}
                  </label>
                )}
                <button
                  type="button"
                  className="sb-quiet sb-project-favourite"
                  aria-pressed={favourites.includes(project.slug)}
                  aria-label={"Favourite " + project.name}
                  disabled={!canFavourite}
                  onClick={() => favourite(project.slug)}
                >
                  <Glyph
                    name="star"
                    filled={favourites.includes(project.slug)}
                  />
                </button>
              </li>
            );
          })}
        </ul>
      </>
    );
  }
  return (
    <>
      <div className="sb-project-mode" role="group" aria-label="Selection mode">
        <button
          type="button"
          className="sb-quiet"
          aria-pressed={multiple === null}
          onClick={() => {
            setMultiple(null);
            setSelectedOnly(false);
          }}
        >
          Single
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
        <Glyph name="search" size={19} />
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
            <Glyph name="close" size={18} />
          </button>
        )}
      </div>
      {multiple ? (
        <>
          <div className="sb-picker-help">
            <button
              type="button"
              className="sb-quiet"
              ref={review}
              aria-pressed={selectedOnly}
              onClick={() => {
                setSelectedOnly(!selectedOnly);
                setQuery("");
              }}
            >
              {selectedOnly
                ? "Show all"
                : multiple.length + " of " + projects.length + " selected"}
            </button>
            {!filter && (
              <div>
                {allowSelectAll && (
                  <button
                    type="button"
                    className="sb-quiet"
                    onClick={() => setMultiple(projects.map((p) => p.slug))}
                  >
                    Select all
                  </button>
                )}
                {allowSelectAll && multiple.length > 0 && (
                  <span aria-hidden="true">·</span>
                )}
                {multiple.length > 0 && (
                  <button
                    type="button"
                    className="sb-quiet"
                    onClick={() => {
                      setMultiple([]);
                      setSelectedOnly(false);
                    }}
                  >
                    {allChecked ? "Clear all" : "Clear"}
                  </button>
                )}
              </div>
            )}
          </div>
          <div className="sb-picker-notice" role="status">
            {missing.length
              ? "Remove unavailable projects."
              : atLimit
                ? "Limit reached"
                : multiple.length === 1
                  ? "Select 1 more"
                  : projects.length > 20 || projects.length < 2
                    ? "Choose 2–20 projects. Use Single for one project or All projects."
                    : null}
          </div>
          {missing.map((slug) => (
            <label key={slug} className="sb-project-item">
              <input type="checkbox" checked onChange={() => toggle(slug)} />
              Remove unavailable project {slug}
            </label>
          ))}
        </>
      ) : (
        !filter && (
          <button
            type="button"
            className="sb-quiet sb-project-item sb-all-projects"
            aria-pressed={activeScope?.kind === "all"}
            onClick={() => place({ kind: "all" })}
          >
            <Glyph name="folder" size={20} /> All projects ({projects.length})
            {activeScope?.kind === "all" && <Glyph name="check" size={18} />}
          </button>
        )
      )}
      {group("Favorites", starred)}
      {group("Other projects", others)}
      {!matches.length && !missing.length && (
        <p>
          {selectedOnly && !multiple?.length
            ? "No projects selected."
            : "No matching projects."}
        </p>
      )}
      {!multiple &&
        !filter &&
        lastProject &&
        !current.includes(lastProject.slug) && (
          <button
            type="button"
            className="sb-quiet sb-last-project"
            onClick={() => place({ kind: "single", slug: lastProject.slug })}
          >
            <span>Last project</span>
            <ProjectName
              name={lastProject.name}
              disabled={!lastProject.enabled}
            />
          </button>
        )}
    </>
  );
}
