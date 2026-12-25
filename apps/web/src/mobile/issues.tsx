import { CollectionScreen } from "../design-system/templates.js";
import { Action, NativeButton } from "../design-system/controls.js";
import { RefreshButton } from "./refresh.js";
import { IssueListCard, type Swipe } from "./issue-list-card.js";
import {
  IssueFilters,
  SaveView,
  TimeRange,
  facetLabel,
  statuses,
} from "./issue-panels.js";
import { Glyph } from "./glyph.js";
import {
  useCallback,
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
} from "react";
import "./issues.css";
import "./triage.css";
import { ageText } from "./dashboard-model.js";
import { archiveKey, type ArchiveIssue } from "../local-archive.js";
import type { OperatorApi } from "../api/client.js";
import { type IssuePage, type OperatorRow } from "../api/operator-contract.js";
import type { LibraryPatch } from "../api/use-library.js";
import {
  dashboardFilter,
  leaveDashboard,
  fields,
  operatorParams,
  viewParams,
} from "../issue-query.js";
import type { MobileRoute } from "./navigation.js";
import { useMobileResource, usePullRefresh } from "./resource.js";

interface Props {
  api: Pick<OperatorApi, "operatorIssues">;
  params: URLSearchParams;
  online: boolean;
  navigate(
    route: MobileRoute,
    returnOverride: MobileRoute,
    rowIndex: number,
  ): void;
  replace(route: MobileRoute): void;
  activateViews(patch: LibraryPatch): boolean;
  views: NonNullable<LibraryPatch["views"]>;
  onLoaded?(returnTo: MobileRoute): void;
  depth?: number;
  projectCount?: number;
  openFilters?: boolean;
  observeArchive?(rows: readonly ArchiveIssue[]): void;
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
  projectCount,
  openFilters = false,
  observeArchive,
  archive = [],
}: Props) {
  const key = params.toString();
  const pageCache = useRef<{ key: string; page: IssuePage } | null>(null);
  const [panel, setPanel] = useState<"time" | "filters" | "save" | null>(
    openFilters ? "filters" : null,
  );
  const [swipe, setSwipe] = useState<{ row: string; action: Swipe } | null>(
    null,
  );
  const [message, setMessage] = useState("");
  const [stateKey, setStateKey] = useState(key);
  if (stateKey !== key) {
    setStateKey(key);
    setSwipe(null);
    setPanel(null);
    setMessage("");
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
    if (page) observeArchive?.(page.items);
  }, [page, observeArchive]);
  const returnToList = useCallback((): MobileRoute => {
    const pinned = new URLSearchParams(key);
    if (page) pinned.set("asOf", page.asOf);
    return {
      kind: "issues",
      params: pinned.toString(),
      depth: page?.items.length ?? 0,
    };
  }, [page, key]);
  useLayoutEffect(() => {
    if (page || result.failed) onLoaded?.(returnToList());
  }, [page, result.failed, onLoaded, returnToList]);
  const metric = dashboardFilter(params);
  const showHidden =
    metric !== null ||
    params.get("status") === "all" ||
    params.get("status") === "archived";
  function apply(next: URLSearchParams) {
    setPanel(null);
    replace({ kind: "issues", params: next.toString() });
  }
  function save(title: string, includeText: boolean) {
    if (
      !title ||
      title.length > 80 ||
      views.some((view) => view.name === title)
    )
      return "Choose a unique view name of 1–80 characters.";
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
    )
      return "Views are unavailable or another change is pending.";
    setPanel(null);
    setMessage("View submitted.");
    return null;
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
  function open(row: OperatorRow, rowIndex: number, openAction?: Swipe) {
    navigate(
      {
        kind: "detail",
        project: row.project.slug,
        issueId: row.id,
        eventId: row.matchingEventId,
        filters: key,
        ...(openAction ? { openAction } : {}),
      },
      returnToList(),
      rowIndex,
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
  function show(next: "time" | "save" | "filters") {
    setMessage("");
    setSwipe(null);
    setPanel(next);
  }
  function close() {
    setPanel(null);
  }
  const status = params.get("status") ?? "unresolved";
  const statusLabel = statuses[status as keyof typeof statuses] ?? status;
  const period =
    operatorParams(params).get("window") ??
    (params.has("from") || params.has("to") ? "custom" : "all");
  const periodLabel =
    period === "all" ? "All time" : period === "custom" ? "Custom" : period;
  const now = page
    ? Date.parse(page.serverTime) +
      (result.lastChecked ? Math.max(0, Date.now() - result.lastChecked) : 0)
    : 0;
  const singleProject =
    !params.has("scope") && params.getAll("project").length === 1
      ? params.get("project")
      : null;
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
  const facets = fields.flatMap((field) =>
    params.getAll(field).map((v) => field + ": " + facetLabel(field, v)),
  );
  if (params.has("query")) facets.push("Search: " + params.get("query"));
  if (params.has("issueId")) facets.push("#" + params.get("issueId"));
  const filterCount =
    facets.length + (metric ? 1 : Number(status !== "unresolved"));
  const count = rows
    ? " (" + rows.length + (page?.nextCursor ? " shown" : "") + ")"
    : "";
  const projectTotal = params.has("project")
    ? params.getAll("project").length
    : projectCount;
  const scopeText =
    singleProject ??
    (projectTotal
      ? projectTotal + (projectTotal === 1 ? " project" : " projects")
      : "All projects");
  const metricLabel =
    metric === "created"
      ? "New"
      : metric === "regressed"
        ? "Reopened"
        : metric === "received"
          ? "Received"
          : "Hidden included";
  const summary = [
    scopeText,
    periodLabel,
    statusLabel,
    ...(metric ? [metricLabel] : []),
    ...facets.filter((value) => !value.startsWith("Search: ")),
  ].join(" · ");
  // Attention selects by transition time but counts all matching events through the snapshot.
  const eventPeriod =
    metric === "created" || metric === "regressed" ? "Through snapshot" : "";
  const timestamp = metric || period !== "all" ? page?.asOf : page?.serverTime;
  const label =
    rows && !page?.nextCursor && heading === "Open issues"
      ? rows.length + " open " + (rows.length === 1 ? "issue" : "issues")
      : heading + count;
  return (
    <CollectionScreen
      title={null}
      aria-label="Issues"
      {...(panel ? {} : interaction)}
    >
      <div className="sb-triage">
        <RefreshButton
          busy={result.busy}
          refresh={() => void result.refresh()}
        />
        <div className="sb-list-info">
          <h1
            id="mobile-issues-heading"
            tabIndex={-1}
            aria-label={heading + count}
          >
            {label}
          </h1>
          {timestamp && (
            <time dateTime={timestamp}>
              {metric && metric !== "open" ? "Through" : "Updated"}{" "}
              {ageText(timestamp, now)}
            </time>
          )}
        </div>
        <div className="sb-tool-row">
          <NativeButton
            className="sb-quiet"
            aria-label={"Time range: " + periodLabel}
            aria-haspopup="dialog"
            onClick={() => show("time")}
          >
            <span>
              {periodLabel}
              <Glyph name="down" size={16} />
            </span>
          </NativeButton>
          <NativeButton
            className="sb-quiet sb-status-trigger"
            aria-label={"Status: " + statusLabel}
            aria-haspopup="dialog"
            onClick={() => show("filters")}
          >
            <span>
              {statusLabel}
              <Glyph name="down" size={16} />
            </span>
          </NativeButton>
          <NativeButton
            className="sb-quiet"
            data-filtered={filterCount > 0}
            aria-haspopup="dialog"
            onClick={() => show("filters")}
          >
            <span>
              <Glyph name="filter" size={17} />
              Filters{filterCount ? " (" + filterCount + ")" : ""}
            </span>
          </NativeButton>
          <NativeButton
            className="sb-quiet sb-save-trigger"
            aria-label="Save this view"
            aria-haspopup="dialog"
            onClick={() => show("save")}
          >
            <span>
              <Glyph name="views" size={18} />
              Save
            </span>
          </NativeButton>
        </div>
        <div className="sb-triage-chips">
          {metric && (
            <NativeButton
              className="sb-quiet"
              aria-label={
                "Remove filter · " +
                metricLabel +
                (metric === "open"
                  ? " · Exclude hidden issues"
                  : " · Open issues, all time")
              }
              onClick={() => apply(leaveDashboard(params))}
            >
              <span>
                {metricLabel}
                <Glyph name="close" size={15} />
              </span>
            </NativeButton>
          )}
          {showHidden && metric !== "open" && status !== "archived" && (
            <span className="sb-hidden-note">Hidden included</span>
          )}
          {facets.length > 0 && <span>{facets.join(" · ")}</span>}
        </div>
        {period === "custom" && (
          <small>
            {params.get("from")} – {params.get("to")}
          </small>
        )}
        {panel === "time" && (
          <TimeRange params={params} close={close} apply={apply} />
        )}
        {panel === "filters" && (
          <IssueFilters
            params={params}
            close={close}
            apply={apply}
            facets={page?.facets ?? null}
            asOf={page?.asOf}
          />
        )}
        {panel === "save" && (
          <SaveView
            close={close}
            initialName={(
              heading + (singleProject ? "" : " across projects")
            ).slice(0, 80)}
            summary={summary}
            hasSearch={params.has("query")}
            online={online}
            save={save}
          />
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
        <ul className="sb-triage-results">
          {rows?.map((row, index) => {
            const identity = archiveKey(row);
            return (
              <IssueListCard
                key={identity}
                row={row}
                single={singleProject === row.project.slug}
                now={now}
                hidden={locallyHidden(row)}
                period={eventPeriod}
                state={
                  row.status === "resolved"
                    ? "Resolved"
                    : status === "all"
                      ? "Open"
                      : ""
                }
                refreshDot={
                  result.dotReady ? result.refreshAfterChange : undefined
                }
                revealed={swipe?.row === identity ? swipe.action : null}
                reveal={(action) =>
                  setSwipe(action ? { row: identity, action } : null)
                }
                open={(action) => open(row, index, action)}
              />
            );
          })}
        </ul>
        {page?.nextCursor && (
          <Action intent="secondary" disabled={result.busy} onClick={more}>
            Load more
          </Action>
        )}
      </div>
    </CollectionScreen>
  );
}
