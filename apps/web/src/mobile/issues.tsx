import { ProjectName } from "./project-name.js";
import { Environment } from "./environment.js";
import { Glyph } from "./glyph.js";
import { useCallback, useEffect, useRef, useState } from "react";
import "./issues.css";
import { archiveKey } from "../local-archive.js";
import type { OperatorApi } from "../api/client.js";
import type { IssuePage, OperatorRow } from "../api/operator-contract.js";
import type { LibraryPatch } from "../api/use-library.js";
import {
  dashboardFilter,
  preserveDashboardWindow,
  leaveDashboard,
  dateProblem,
  facetText,
  fields,
  operatorParams,
  viewParams,
  windows,
} from "../issue-query.js";
import type { MobileRoute } from "./navigation.js";
import { useMobileResource, usePullRefresh } from "./resource.js";

interface Props {
  api: Pick<OperatorApi, "operatorIssues">;
  params: URLSearchParams;
  online: boolean;
  navigate(route: MobileRoute, returnOverride?: MobileRoute): void;
  replace(route: MobileRoute): void;
  activateViews(patch: LibraryPatch): boolean;
  views: NonNullable<LibraryPatch["views"]>;
  onLoaded?(): void;
  depth?: number;
  archive?: readonly string[];
}
export function IssuesScreen({
  api,
  params,
  online,
  navigate,
  replace,
  activateViews,
  views,
  onLoaded,
  depth = 0,
  archive = [],
}: Props) {
  const key = params.toString();
  const pageCache = useRef<{ key: string; page: IssuePage } | null>(null);
  const [fieldsDraft, setDraft] = useState(() => new URLSearchParams(key));
  const [panel, setPanel] = useState<"filters" | "save" | null>(null);
  const [name, setName] = useState("");
  const [includeText, setIncludeText] = useState(false);
  const [message, setMessage] = useState("");
  const stateKey = useRef(key);
  if (stateKey.current !== key) {
    stateKey.current = key;
    setDraft(new URLSearchParams(key));
  }
  const list = useCallback(
    async (signal: AbortSignal) => {
      const raw = new URLSearchParams(key);
      const query = operatorParams(raw, raw.get("asOf") ?? undefined);
      const first = await api.operatorIssues(query, signal);
      const desired = Math.max(
        depth,
        pageCache.current?.key === key
          ? pageCache.current.page.items.length
          : 0,
      );
      let next = first.nextCursor;
      const payload = new Map(first.items.map((item) => [item.id, item]));
      const seen = new Set<string>();
      while (next && payload.size < desired && !seen.has(next)) {
        seen.add(next);
        query.set("asOf", first.asOf);
        query.set("cursor", next);
        const page = await api.operatorIssues(query, signal);
        signal.throwIfAborted();
        for (const row of page.items) payload.set(row.id, row);
        next = page.nextCursor;
      }
      const combined = {
        ...first,
        items: [...payload.values()],
        nextCursor: next,
      };
      signal.throwIfAborted();
      pageCache.current = { key, page: combined };
      return combined;
    },
    [api, key, depth],
  );
  const result = useMobileResource(key, list);
  const interaction = usePullRefresh(() => void result.refresh());
  const page = result.value;
  useEffect(() => {
    if (page) onLoaded?.();
  }, [page, onLoaded]);
  const metric = dashboardFilter(params);
  const showHidden =
    metric !== null ||
    params.get("status") === "all" ||
    params.get("status") === "archived";
  function update(field: string, value: string) {
    setDraft((previous) => {
      const next = new URLSearchParams(previous);
      if (value) next.set(field, value);
      else next.delete(field);
      return next;
    });
  }
  function apply() {
    const next = new URLSearchParams(fieldsDraft);
    if (!next.has("status")) next.set("status", "unresolved");
    if (next.get("window") === "all" || next.get("window") !== "custom") {
      next.delete("from");
      next.delete("to");
    }
    if (!metric) next.delete("asOf");
    else preserveDashboardWindow(next);
    const bad = dateProblem(next);
    if (bad) {
      setMessage(bad);
      return;
    }
    setMessage("");
    setPanel(null);
    replace({ kind: "issues", params: next.toString() });
  }
  function save() {
    const title = name.trim();
    if (
      !title ||
      title.length > 80 ||
      views.some((view) => view.name === title)
    ) {
      setMessage("Choose a unique view name of 1–80 characters.");
      return;
    }
    if (
      !activateViews({
        views: [
          ...views,
          {
            name: title,
            params: viewParams(params, includeText).toString(),
            includeText,
          },
        ],
      })
    ) {
      setMessage("Views are unavailable or another change is pending.");
      return;
    }
    setName("");
    setIncludeText(false);
    setPanel(null);
    setMessage("View submitted.");
  }
  function more() {
    if (!page?.nextCursor) return;
    const next = operatorParams(params, page.asOf);
    next.set("cursor", page.nextCursor);
    void result.refresh(async (signal) => {
      const extra = await api.operatorIssues(next, signal);
      if (extra.asOf !== page.asOf || extra.nextCursor === page.nextCursor)
        throw new Error("List changed; refresh to restart.");
      const items = new Map(page.items.map((row) => [row.id, row]));
      for (const row of extra.items)
        if (!items.has(row.id)) items.set(row.id, row);
      const combined = {
        ...page,
        items: [...items.values()],
        nextCursor: extra.nextCursor,
      };
      signal.throwIfAborted();
      pageCache.current = { key, page: combined };
      return combined;
    });
  }
  function open(row: OperatorRow) {
    const pinned = new URLSearchParams(key);
    if (page) pinned.set("asOf", page.asOf);
    navigate(
      {
        kind: "detail",
        project: row.project.slug,
        issueId: row.id,
        eventId: row.matchingEventId,
        filters: key,
      },
      {
        kind: "issues",
        params: pinned.toString(),
        depth: page?.items.length ?? 0,
      },
    );
  }
  function locallyHidden(row: OperatorRow) {
    return archive.includes(archiveKey(row));
  }
  const rows = page?.items.filter((row) =>
    params.get("status") === "archived"
      ? locallyHidden(row)
      : showHidden || !locallyHidden(row),
  );
  function toggle(next: "filters" | "save") {
    setMessage("");
    setPanel(panel === next ? null : next);
  }
  const status = params.get("status");
  const period = operatorParams(params).get("window") ?? "all";
  const pinnedAt = params.get("asOf");
  const facetLabel = (field: string, value: string) =>
    field === "service" || field === "release" ? facetText(value) : value;
  const selection = [
    metric === "received" && params.get("sort") === "events-desc"
      ? "All issues by frequency"
      : metric === "received"
        ? "All activity"
        : metric === "created"
          ? "New issues"
          : metric === "regressed"
            ? "Reopened"
            : status === "resolved"
              ? "Resolved"
              : status === "all"
                ? "All issues"
                : status === "archived"
                  ? "Hidden here"
                  : "Open issues",
    period === "all"
      ? "All time"
      : period === "custom"
        ? [params.get("from"), params.get("to")].join(" – ")
        : "Last " + period,
    ...fields.map((field) => facetLabel(field, params.get(field) ?? "")),
    params.get("query"),
  ]
    .filter(Boolean)
    .join(" · ");
  return (
    <section className="sb-triage" {...interaction}>
      <div className="sb-section-heading">
        <h1>Issues</h1>
        <button
          type="button"
          className="sb-quiet sb-icon"
          aria-label="Refresh"
          disabled={result.busy}
          onClick={() => void result.refresh()}
        >
          <Glyph name="refresh" />
        </button>
      </div>
      <div className="sb-tool-row">
        <button
          type="button"
          className="sb-quiet"
          aria-expanded={panel === "filters"}
          onClick={() => toggle("filters")}
        >
          <svg
            width="18"
            height="18"
            viewBox="0 0 24 24"
            fill="none"
            stroke="currentColor"
            strokeWidth="2"
            aria-hidden="true"
          >
            <path d="M2 7h5m5 0h10M2 17h10m5 0h5" />
            <circle cx="9.5" cy="7" r="2.5" />
            <circle cx="14.5" cy="17" r="2.5" />
          </svg>
          Filters
        </button>
        <button
          type="button"
          className="sb-quiet"
          aria-expanded={panel === "save"}
          onClick={() => toggle("save")}
        >
          <svg
            width="18"
            height="18"
            viewBox="0 0 24 24"
            fill="none"
            stroke="currentColor"
            strokeWidth="2"
            aria-hidden="true"
          >
            <path d="M5 3h14v18l-7-5-7 5z" />
          </svg>
          Save this view
        </button>
      </div>
      <p className="sb-selection">
        <span>{selection}</span>
        {pinnedAt && (
          <span>Through {pinnedAt.slice(0, 16).replace("T", " ")} UTC</span>
        )}
      </p>
      {metric && (
        <div className="sb-metric-context">
          <span>
            {metric === "received"
              ? "Includes resolved and hidden issues."
              : "Includes hidden issues."}
          </span>
          <button
            type="button"
            className="sb-quiet"
            aria-label="Leave dashboard filter"
            onClick={() =>
              replace({
                kind: "issues",
                params: leaveDashboard(params).toString(),
              })
            }
          >
            Clear metric
          </button>
        </div>
      )}
      {panel === "filters" && (
        <form
          className="sb-card sb-filters"
          onSubmit={(event) => {
            event.preventDefault();
            apply();
          }}
        >
          <label>
            Search
            <input
              type="search"
              value={fieldsDraft.get("query") ?? ""}
              maxLength={1024}
              onChange={(event) => update("query", event.target.value)}
            />
          </label>
          <label>
            Status
            <select
              disabled={metric !== null}
              value={fieldsDraft.get("status") ?? "unresolved"}
              onChange={(event) => update("status", event.target.value)}
            >
              <option value="unresolved">Open</option>
              <option value="resolved">Resolved</option>
              <option value="all">All</option>
              <option value="archived">Hidden on this device</option>
            </select>
          </label>
          <label>
            Period
            <select
              disabled={metric !== null}
              value={fieldsDraft.get("window") ?? "all"}
              onChange={(event) => update("window", event.target.value)}
            >
              {windows.map(([value, label]) => (
                <option key={value} value={value}>
                  {value === "all" ? "All time" : label}
                </option>
              ))}
            </select>
          </label>
          {fieldsDraft.get("window") === "custom" &&
            ["from", "to"].map((key) => (
              <label key={key}>
                {key === "from" ? "From UTC" : "To UTC"}
                <input
                  placeholder="2026-12-22T12:00:00.000Z"
                  value={fieldsDraft.get(key) ?? ""}
                  onChange={(event) => update(key, event.target.value)}
                />
              </label>
            ))}
          {fields.map((field) => (
            <label key={field}>
              {field[0]!.toUpperCase() + field.slice(1)}
              <select
                value={fieldsDraft.get(field) ?? ""}
                onChange={(event) => update(field, event.target.value)}
              >
                <option value="">All</option>
                {fieldsDraft.has(field) &&
                  !page?.facets?.[field].some(
                    (value) => value.queryValue === fieldsDraft.get(field),
                  ) && (
                    <option value={fieldsDraft.get(field)!}>
                      {facetLabel(field, fieldsDraft.get(field)!)}
                    </option>
                  )}
                {page?.facets?.[field].map((value) => (
                  <option key={value.queryValue} value={value.queryValue}>
                    {value.label ?? "Unknown"}
                  </option>
                ))}
              </select>
            </label>
          ))}
          <button type="submit">Apply filters</button>
        </form>
      )}
      {panel === "save" && (
        <div className="sb-card">
          <form
            className="sb-filters"
            onSubmit={(event) => {
              event.preventDefault();
              save();
            }}
          >
            <label>
              View name
              <input
                value={name}
                onChange={(event) => setName(event.target.value)}
                maxLength={80}
              />
            </label>
            {params.has("query") && (
              <label>
                <input
                  type="checkbox"
                  checked={includeText}
                  onChange={(event) => setIncludeText(event.target.checked)}
                />{" "}
                Include search text
              </label>
            )}
            <button type="submit" disabled={!online}>
              Save view
            </button>
          </form>
        </div>
      )}
      {message && <p role="status">{message}</p>}
      {result.failed && (
        <p role="alert">
          Issues unavailable.{" "}
          {page
            ? "Showing the last verified list."
            : "No results could be verified."}
        </p>
      )}
      {!page && !result.failed && <p role="status">Loading issues…</p>}
      {page && rows?.length === 0 && !result.failed && (
        <p>No matching issues.</p>
      )}
      <ul className="sb-issue-list sb-triage-results">
        {rows?.map((row) => (
          <li key={row.id}>
            <button
              type="button"
              className="sb-quiet"
              onClick={() => open(row)}
            >
              <span className="sb-row-meta">
                <span
                  className="sb-state"
                  data-open={row.status === "unresolved"}
                >
                  {row.status === "resolved" ? "Resolved" : "Open"}
                </span>
                {row.status === "unresolved" && metric === "created" && (
                  <span>New</span>
                )}
                {row.status === "unresolved" && metric === "regressed" && (
                  <span>Reopened</span>
                )}
                <span className="sb-level" data-level={row.matchingLevel}>
                  {row.matchingLevel}
                </span>
                <span>#{row.id}</span>
                <time dateTime={row.lastMatchingAt}>
                  {row.lastMatchingAt.slice(0, 16).replace("T", " ")} UTC
                </time>
              </span>
              <strong>{row.source.title || row.title}</strong>
              <small>
                <ProjectName name={row.project.name} compact />
                <Environment name={row.source.environment} /> ·{" "}
                {row.source.service ?? "Unknown service"}
              </small>
              <small>
                <b>
                  {row.matchingCount === row.occurrenceCount
                    ? row.matchingCount
                    : row.matchingCount + " of " + row.occurrenceCount}{" "}
                  {row.occurrenceCount === 1 ? "event" : "events"}
                </b>
                {locallyHidden(row) ? " · Hidden here" : ""}
              </small>
              <Glyph name="next" size={16} />
            </button>
          </li>
        ))}
      </ul>
      {page?.nextCursor && (
        <button type="button" disabled={result.busy} onClick={more}>
          Load more
        </button>
      )}
    </section>
  );
}
