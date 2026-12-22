import { useCallback, useEffect, useRef, useState } from "react";
import { archiveKey } from "../local-archive.js";
import type { OperatorApi } from "../api/client.js";
import type { IssuePage, OperatorRow } from "../api/operator-contract.js";
import type { LibraryPatch } from "../api/use-library.js";
import {
  dashboardFilter,
  preserveDashboardWindow,
  leaveDashboard,
  dateProblem,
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
  return (
    <section {...interaction}>
      <div className="sb-section-heading">
        <h1>Issues</h1>
        <button
          type="button"
          className="sb-quiet"
          disabled={result.busy}
          onClick={() => void result.refresh()}
        >
          Refresh
        </button>
      </div>
      {metric && (
        <div>
          <p>
            {metric === "received"
              ? "Groups with occurrences received in this 24-hour window, including resolved groups."
              : metric === "created"
                ? "Open groups first created in this 24-hour window."
                : metric === "open"
                  ? "All open groups in the current selection."
                  : "Open groups that regressed in this 24-hour window."}{" "}
            Locally hidden groups are included.
          </p>
          <button
            type="button"
            className="sb-quiet"
            onClick={() =>
              replace({
                kind: "issues",
                params: leaveDashboard(params).toString(),
              })
            }
          >
            Leave dashboard filter
          </button>
        </div>
      )}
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
                {label}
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
                    {fieldsDraft.get(field)}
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
      <details className="sb-card">
        <summary>Save this view</summary>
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
      </details>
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
      <ul className="sb-issue-list">
        {rows?.map((row) => (
          <li key={row.id}>
            <button
              type="button"
              className="sb-quiet"
              onClick={() => open(row)}
            >
              <strong>{row.source.title || row.title}</strong>
              <small>
                {row.project.slug} · {row.source.environment} ·{" "}
                {row.source.service ?? "Unknown service"}
              </small>
              <small>
                {row.status === "unresolved" ? "Open" : "Resolved"} ·{" "}
                {row.matchingCount} matching / {row.occurrenceCount} total{" "}
                {locallyHidden(row) ? "· Hidden here" : ""}
              </small>
              <small>{row.lastMatchingAt}</small>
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
