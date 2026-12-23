import { useState } from "react";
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
  | "refresh"
> & { activeScope: Scope | null };

export function ProjectPicker({
  device,
  projects,
  favourites,
  canFavourite,
  favourite,
  place,
  refresh,
  activeScope,
}: Props) {
  const [query, setQuery] = useState("");
  const [multiple, setMultiple] = useState<readonly string[] | null>(null);
  const [message, setMessage] = useState("");
  const current = activeScope ? scopeSlugs(activeScope) : [];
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
    <>
      <div className="sb-drawer-scroll">
        <section aria-label="Project scope" className="sb-drawer-projects">
          <div className="sb-project-mode">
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
                    : activeScope?.kind === "set"
                      ? activeScope.slugs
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
          {!multiple && (
            <>
              <button
                type="button"
                className="sb-quiet"
                aria-pressed={activeScope?.kind === "all"}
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
    </>
  );
}
