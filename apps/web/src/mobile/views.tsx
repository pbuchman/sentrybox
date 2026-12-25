import { Action, IconButton, NativeButton } from "../design-system/controls.js";
import { CollectionScreen } from "../design-system/templates.js";
import { SavedViewRemoval } from "../screens/saved-view-removal.js";
import { sameView } from "../api/use-library.js";
import { Fragment, useLayoutEffect, useRef, useState } from "react";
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

export function Views({ library, projects, canEdit, open }: Props) {
  const [selected, setSelected] = useState<SavedView | null>(null);
  const [confirming, setConfirming] = useState(false);
  const views = library.library.views;
  const removed = useRef<{ view: SavedView; index: number } | null>(null);
  const items = useRef(new Map<string, HTMLButtonElement>());
  const empty = useRef<HTMLHeadingElement>(null);
  useLayoutEffect(() => {
    const pending = removed.current;
    if (!pending || library.busy) return;
    removed.current = null;
    if (
      library.draft ||
      library.problem ||
      views.some((v) => sameView(v, pending.view)) ||
      document.activeElement !== document.body
    )
      return;
    const adjacent = views[Math.min(pending.index, views.length - 1)];
    (adjacent ? items.current.get(adjacent.name) : empty.current)?.focus();
  }, [library.busy, library.draft, library.problem, views]);
  const refresh = () => void library.refresh();
  const pull = usePullRefresh(refresh);
  // A focus refresh can replace or remove the selected view while the sheet is open.
  if (selected && !views.some((v) => sameView(v, selected))) close();
  function close() {
    setConfirming(false);
    setSelected(null);
  }
  function remove(view: SavedView) {
    if (!confirming || !canEdit || library.busy || library.reading) return;
    const current = library.current().views;
    const index = current.findIndex((v) => sameView(v, view));
    if (
      index >= 0 &&
      library.edit({ views: current.filter((v) => !sameView(v, view)) })
    )
      removed.current = { view, index };
    close();
  }
  return (
    <CollectionScreen title={null} aria-label="Saved views" {...pull}>
      <div className="sb-views">
        {library.ready && !views.length && (
          <div className="sb-card">
            <h2 ref={empty} tabIndex={-1}>
              No saved views
            </h2>
            <p className="sb-subtle">
              Save your filters in Issues to use them here.
            </p>
            <Action intent="open" onClick={() => open("")}>
              Open issues
            </Action>
          </div>
        )}
        {views.map((view) => {
          const labels = summary(view.params, projects);
          return (
            <div className="sb-card sb-saved-view" key={view.name}>
              <NativeButton
                ref={(item) => {
                  if (item) items.current.set(view.name, item);
                  else items.current.delete(view.name);
                }}
                className="sb-quiet sb-view-open"
                onClick={() => open(view.params)}
              >
                <strong>{view.name}</strong>{" "}
                <span className="sb-view-tags">
                  {labels.map((label, index) => (
                    <Fragment key={index}>
                      <span>{label}</span>{" "}
                    </Fragment>
                  ))}
                </span>
              </NativeButton>
              <IconButton
                aria-label={"View options for " + view.name}
                aria-haspopup="dialog"
                onClick={() => setSelected(view)}
              >
                <Glyph name="more" />
              </IconButton>
            </div>
          );
        })}
        <Action
          intent="refresh"
          disabled={library.reading || library.busy}
          aria-busy={library.reading}
          onClick={refresh}
        >
          <Glyph name="refresh" size={16} /> Refresh views
        </Action>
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
            <Action
              intent="open"
              onClick={() => {
                close();
                open(selected.params);
              }}
            >
              <Glyph name="issues" size={19} /> Open issues
            </Action>
            <Action
              intent="delete"
              aria-haspopup="dialog"
              disabled={!canEdit || library.busy || library.reading}
              onClick={() => setConfirming(true)}
            >
              <Glyph name="trash" size={19} /> Delete view
            </Action>
          </Sheet>
        )}
        {selected && confirming && (
          <SavedViewRemoval
            name={selected.name}
            scope="account"
            busy={!canEdit || library.busy || library.reading}
            onClose={() => setConfirming(false)}
            onConfirm={() => remove(selected)}
          />
        )}
      </div>
    </CollectionScreen>
  );
}
