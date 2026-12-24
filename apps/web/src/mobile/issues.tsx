import { RefreshButton } from "./refresh.js";
import { ProjectName } from "./project-name.js";
import { Environment } from "./environment.js";
import { Glyph } from "./glyph.js";
import { useCallback, useEffect, useRef, useState } from "react";
import "./issues.css";
import "./triage.css";
import { cardTitle, utcText } from "./dashboard-model.js";
import { archiveKey } from "../local-archive.js";
import type { OperatorApi } from "../api/client.js";
import {
  validValidator,
  type IssuePage,
  type OperatorRow,
} from "../api/operator-contract.js";
import type { ProjectEntry } from "../api/project-contract.js";
import { AgentBadge, AgentControls } from "../components/agent-queue.js";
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
  api: Pick<OperatorApi, "operatorIssues" | "agentQueue" | "changeAgentTask">;
  owner?: ProjectEntry | null;
  params: URLSearchParams;
  online: boolean;
  navigate(route: MobileRoute, returnOverride?: MobileRoute): void;
  replace(route: MobileRoute): void;
  activateViews(patch: LibraryPatch): boolean;
  views: NonNullable<LibraryPatch["views"]>;
  onLoaded?(returnTo: MobileRoute): void;
  onQueueError?(issueId: number, stale: boolean): void;
  depth?: number;
  archive?: readonly string[];
}
export function IssuesScreen({
  api,
  owner,
  params,
  online,
  navigate,
  replace,
  activateViews,
  views,
  onLoaded,
  onQueueError,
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
  const returnToList = useCallback((): MobileRoute => {
    const pinned = new URLSearchParams(key);
    if (page) pinned.set("asOf", page.asOf);
    return {
      kind: "issues",
      params: pinned.toString(),
      depth: page?.items.length ?? 0,
    };
  }, [page, key]);
  useEffect(() => {
    if (page) onLoaded?.(returnToList());
  }, [page, onLoaded, returnToList]);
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
    navigate(
      {
        kind: "detail",
        project: row.project.slug,
        issueId: row.id,
        eventId: row.matchingEventId,
        filters: key,
      },
      returnToList(),
    );
  }
  function openQueue() {
    const selection = new URLSearchParams();
    for (const [field, value] of params) {
      if (field === "project" || field === "scope" || field === "environment")
        selection.append(field, value);
    }
    navigate({ kind: "queue", params: selection.toString() }, returnToList());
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
  const rolling = period !== "all" && period !== "custom";
  const timestamp = rolling
    ? (page?.asOf ?? params.get("asOf"))
    : page?.serverTime;
  const singleProject =
    !params.has("scope") && params.getAll("project").length === 1
      ? params.get("project")
      : null;
  const facetLabel = (field: string, value: string) =>
    field === "service" || field === "release" ? facetText(value) : value;
  const heading =
    metric === "received" && params.get("sort") === "events-desc"
      ? "All issues by frequency"
      : metric === "received"
        ? "All activity"
        : metric === "created"
          ? "New issues"
          : metric === "regressed"
            ? "Reopened issues"
            : status === "resolved"
              ? "Resolved"
              : status === "all"
                ? "All issues"
                : status === "archived"
                  ? "Hidden here"
                  : "Open issues";
  const periodLabel =
    period === "all"
      ? "All time"
      : period === "custom"
        ? [params.get("from"), params.get("to")].join(" – ")
        : "Last " + period;
  // Attention selects groups by transition time, but counts all matching
  // events received before asOf, including events older than that window.
  const eventPeriod =
    metric === "created" || metric === "regressed"
      ? "Through snapshot"
      : period === "custom"
        ? "Custom period"
        : periodLabel;
  const facets = fields.flatMap((field) =>
    params
      .getAll(field)
      .map((value) => field + ": " + facetLabel(field, value)),
  );
  if (params.has("query")) facets.push("Search: " + params.get("query"));
  if (params.has("issueId")) facets.push("#" + params.get("issueId"));
  const filterCount =
    facets.length +
    (metric
      ? 1
      : Number(period !== "all") + Number(!!status && status !== "unresolved"));
  const count = rows
    ? " (" + rows.length + (page?.nextCursor ? " shown" : "") + ")"
    : "";

  return (
    <section className="sb-triage" {...interaction}>
      <div className="sb-section-heading">
        <h1>
          {heading}
          {count}
        </h1>
        {api.agentQueue && (
          <button type="button" className="sb-quiet" onClick={openQueue}>
            <Glyph name="queue" size={18} /> Agent queue
          </button>
        )}
        <RefreshButton
          busy={result.busy}
          refresh={() => void result.refresh()}
        />
      </div>
      <div className="sb-tool-row">
        <strong>{periodLabel}</strong>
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
          Filters{filterCount ? " (" + filterCount + ")" : ""}
        </button>
        <button
          type="button"
          className="sb-quiet"
          aria-label="Save this view"
          aria-expanded={panel === "save"}
          onClick={() => toggle("save")}
        >
          <Glyph name="views" size={18} />
          Save
        </button>
      </div>
      <p className="sb-selection">
        {facets.length > 0 && <span>{facets.join(" · ")}</span>}
        {timestamp && (
          <time dateTime={timestamp}>
            {rolling ? "Through" : "Updated"}{" "}
            {timestamp.slice(0, 16).replace("T", " ")} UTC
          </time>
        )}
      </p>
      {metric && (
        <div className="sb-metric-context">
          <span>
            {metric === "received"
              ? "Includes resolved issues and those hidden here."
              : "Includes issues hidden on this device."}
          </span>
          <button
            type="button"
            className="sb-quiet"
            onClick={() => {
              setPanel(null);
              setMessage("");
              replace({
                kind: "issues",
                params: leaveDashboard(params).toString(),
              });
            }}
          >
            <Glyph name="close" size={16} />{" "}
            {metric === "open"
              ? "Remove filter · Exclude hidden issues"
              : "Remove filter · Open issues, all time"}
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
        <p>
          {page.nextCursor
            ? "No matches on the pages loaded. Load more to continue."
            : "No matching issues."}
        </p>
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
                <span className="sb-level" data-level={row.matchingLevel}>
                  {row.matchingLevel}
                </span>
                <b>#{row.id}</b>
                <AgentBadge status={row.agentStatus} />
                {row.status === "resolved" ? (
                  <span className="sb-state">Resolved</span>
                ) : metric === "created" || metric === "regressed" ? (
                  <span className="sb-issue-card-cause">
                    <span className="sb-visually-hidden">Open </span>
                    {metric === "created" ? "New" : "Reopened"}
                  </span>
                ) : (
                  <span
                    className={
                      status === "all" || metric === "received"
                        ? "sb-state"
                        : "sb-visually-hidden"
                    }
                  >
                    Open
                  </span>
                )}
                <time dateTime={row.lastMatchingAt}>
                  {utcText(row.lastMatchingAt)}
                </time>
              </span>
              <strong>{cardTitle(row.source.title || row.title)}</strong>
              {row.project.slug !== singleProject && (
                <ProjectName name={row.project.name} compact />
              )}
              <small>
                {row.source.service ?? "Unknown service"} · Env:{" "}
                <Environment name={row.source.environment} />
              </small>
              <small>
                <b>
                  {row.matchingCount === row.occurrenceCount
                    ? row.matchingCount
                    : row.matchingCount + " of " + row.occurrenceCount}{" "}
                  {row.occurrenceCount === 1 ? "event" : "events"}
                </b>
                {" · "}
                {eventPeriod}
                {locallyHidden(row) ? " · Hidden here" : ""}
              </small>
              <Glyph name="next" size={16} />
            </button>
            {api.changeAgentTask &&
              owner?.enabled &&
              owner.slug === singleProject &&
              owner.slug === row.project.slug &&
              owner.id === row.project.id &&
              row.status === "unresolved" &&
              !row.agentStatus &&
              validValidator(row.validator) && (
                <AgentControls
                  api={api}
                  issueId={row.id}
                  eventId={row.matchingEventId}
                  validator={row.validator}
                  task={null}
                  open
                  canChange={online && !result.failed && !result.busy}
                  readToken={row}
                  onNotification={(id) =>
                    setMessage(
                      "Notification requested for issue #" +
                        String(id) +
                        ". Check delivery in the agent queue.",
                    )
                  }
                  onQueueError={onQueueError}
                  refresh={result.refreshAfterChange}
                />
              )}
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
