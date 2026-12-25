import { useState } from "react";
import type { ProjectEntry } from "../api/project-contract.js";
import type { useOperatorLibrary } from "../api/use-library.js";
import {
  dashboardFilter,
  fields,
  preserveDashboardWindow,
} from "../issue-query.js";
import type { SavedView } from "../preferences.js";
import { Glyph } from "./glyph.js";
import { facetLabel, statuses } from "./issue-panels.js";
import { usePullRefresh } from "./resource.js";
import { Sheet } from "./sheet.js";
import "./views.css";

interface Props {
  library: ReturnType<typeof useOperatorLibrary>;
  projects: readonly ProjectEntry[];
  canEdit: boolean;
  open(params: string): void;
}

function scopeLabel(filters: URLSearchParams, projects: Props["projects"]) {
  const selected = filters.getAll("project");
  const all = filters.get("scope") === "all";
  const count = all ? projects.length : selected.length;
  if (!count) return all ? "All projects" : "Current selection";
  if (count === 1 && !all)
    return projects.find((p) => p.slug === selected[0])?.name ?? selected[0]!;
  return count === 1 ? "1 project" : count + " projects";
}

function summary(params: string, projects: Props["projects"]) {
  const filters = preserveDashboardWindow(new URLSearchParams(params));
  const metric = dashboardFilter(filters);
  const status = filters.get("status") ?? "unresolved";
  const period =
    filters.get("window") ??
    (filters.has("from") || filters.has("to") ? "custom" : "all");
  const labels = [
    scopeLabel(filters, projects),
    period === "all" ? "All time" : period === "custom" ? "Custom" : period,
    Object.hasOwn(statuses, status)
      ? statuses[status as keyof typeof statuses]
      : status,
  ];
  if (metric === "created") labels.push("New");
  if (metric === "regressed") labels.push("Reopened");
  if (metric === "received") labels.push("Events");
  if (metric || status === "all") labels.push("Hidden included");
  for (const field of fields)
    for (const value of filters.getAll(field))
      labels.push(facetLabel(field, value));
  if (filters.has("issueId")) labels.push("#" + filters.get("issueId"));
  return labels;
}

function sameView(a: SavedView, b: SavedView) {
  return (
    a.name === b.name &&
    a.params === b.params &&
    a.includeText === b.includeText
  );
}

export function Views({ library, projects, canEdit, open }: Props) {
  const [selected, setSelected] = useState<SavedView | null>(null);
  const views = library.library.views;
  const refresh = () => void library.refresh();
  const pull = usePullRefresh(refresh);
  // A focus refresh can replace or remove the selected view while the sheet is open.
  if (selected && !views.some((v) => sameView(v, selected))) setSelected(null);
  function close() {
    setSelected(null);
  }
  function remove(view: SavedView) {
    if (
      !canEdit ||
      !window.confirm("Remove saved view “" + view.name + "” from all devices?")
    )
      return;
    const current = library.current().views;
    if (current.some((v) => sameView(v, view)))
      library.edit({ views: current.filter((v) => !sameView(v, view)) });
    close();
  }
  return (
    <section className="sb-views" {...pull}>
      {library.ready && !views.length && (
        <div className="sb-card">
          <h2>No saved views</h2>
          <p className="sb-subtle">
            Save your filters in Issues to use them here.
          </p>
          <button type="button" onClick={() => open("")}>
            Open issues
          </button>
        </div>
      )}
      {views.map((view) => {
        const labels = summary(view.params, projects);
        return (
          <div className="sb-card sb-saved-view" key={view.name}>
            <button
              type="button"
              className="sb-quiet sb-view-open"
              aria-label={[view.name, ...labels].join(" ")}
              onClick={() => open(view.params)}
            >
              <strong>{view.name}</strong>
              <span className="sb-view-tags">
                {labels.map((label, index) => (
                  <span key={index}>{label}</span>
                ))}
              </span>
            </button>
            <button
              type="button"
              className="sb-quiet sb-icon"
              aria-label={"View options for " + view.name}
              aria-haspopup="dialog"
              onClick={() => setSelected(view)}
            >
              <Glyph name="more" />
            </button>
          </div>
        );
      })}
      <button
        className="sb-quiet sb-icon sb-view-refresh"
        disabled={library.reading || library.busy}
        aria-busy={library.reading}
        type="button"
        onClick={refresh}
      >
        <Glyph name="refresh" size={16} /> Refresh views
      </button>
      {selected && (
        <Sheet
          className="sb-view-menu"
          title={
            <>
              <small>View options</small>
              {selected.name}
            </>
          }
          onClose={close}
        >
          <button
            type="button"
            className="sb-quiet"
            onClick={() => {
              close();
              open(selected.params);
            }}
          >
            <Glyph name="issues" size={19} /> Open issues
          </button>
          <button
            type="button"
            className="sb-quiet sb-view-delete"
            disabled={!canEdit}
            onClick={() => remove(selected)}
          >
            <Glyph name="trash" size={19} /> Delete view
          </button>
        </Sheet>
      )}
    </section>
  );
}
