import { Environment } from "./environment.js";
import { useCallback, useState, type ReactNode } from "react";
import "./issues.css";
import type { OperatorApi } from "../api/client.js";
import { StackTrace } from "../components/stack-trace.js";
import type { MobileBridge } from "./transport.js";
import { useMobileResource } from "./resource.js";
import {
  matchesHistory,
  openOccurrence,
  type EventTarget,
  type Occurrence,
} from "./targets.js";

export function DetailScreen({
  api,
  target,
  filters,
  native,
  actions,
}: {
  api: Pick<
    OperatorApi,
    "getOperatorIssue" | "operatorHistory" | "getIssueEvent"
  >;
  target: EventTarget;
  filters: string;
  native: Pick<MobileBridge, "openWeb">;
  actions?(data: Occurrence, refresh: () => void): ReactNode;
}) {
  const [picked, setPicked] = useState(target.eventId);
  const [linkProblem, setLinkProblem] = useState(false);
  const key = JSON.stringify([target.project, target.issueId, picked, filters]);
  const load = useCallback(
    (signal: AbortSignal) =>
      openOccurrence(
        api,
        {
          project: target.project,
          issueId: target.issueId,
          ...(picked ? { eventId: picked } : {}),
        },
        filters,
        signal,
      ),
    [api, target.project, target.issueId, picked, filters],
  );
  const resource = useMobileResource(key, load);
  const data = resource.value;
  if (!data)
    return (
      <section>
        <h1>Issue #{target.issueId}</h1>
        {resource.failed ? (
          <div role="alert">
            <p>
              Could not verify this group and occurrence. It may no longer be
              retained.
            </p>
            <button type="button" onClick={() => void resource.refresh()}>
              Retry
            </button>
          </div>
        ) : (
          <p role="status">Checking the occurrence…</p>
        )}
      </section>
    );
  const {
    group: { issue },
    history,
    event,
  } = data;
  const frames = event?.normalized?.exception?.frames ?? [];
  const environment =
    event?.environment ??
    issue.facets.environment[0]?.value ??
    "Unknown environment";
  function more(direction: "older" | "newer") {
    const cursor =
      direction === "older" ? history.olderCursor : history.newerCursor;
    if (!cursor || !data) return;
    void resource.refresh(async (signal) => {
      const params = new URLSearchParams(data.params);
      params.set("asOf", history.asOf);
      params.set("cursor", cursor);
      params.set("direction", direction);
      const result = await api.operatorHistory(issue.id, params, signal);
      if (
        !matchesHistory(data.group, result) ||
        result.selectedId !== history.selectedId ||
        result.asOf !== history.asOf
      )
        throw new Error("Issue changed");
      const combined =
        direction === "older"
          ? [...history.items, ...result.items]
          : [...result.items, ...history.items];
      return {
        ...data,
        history: {
          ...history,
          items: [...new Map(combined.map((item) => [item.id, item])).values()],
          ...(direction === "older"
            ? { olderCursor: result.olderCursor }
            : { newerCursor: result.newerCursor }),
        },
      };
    });
  }
  return (
    <section className="sb-investigation">
      <div className="sb-row-meta">
        <span className="sb-state" data-open={issue.status === "unresolved"}>
          {issue.status === "unresolved" ? "Open" : "Resolved"}
        </span>
        <b>#{issue.id}</b>
        <span>
          {issue.project.name} · <Environment name={environment} />
        </span>
      </div>
      <h1>{event?.exceptionType ?? "Issue"}</h1>
      <p className="sb-detail-message">
        {event?.message || event?.title || issue.title}
      </p>
      <div className="sb-lifetime">
        <b>
          {history.matchingCount === issue.occurrenceCount
            ? issue.occurrenceCount
            : history.matchingCount + " of " + issue.occurrenceCount}{" "}
          {issue.occurrenceCount === 1 ? "event" : "events"}
        </b>
        <span>
          First{" "}
          <time dateTime={issue.firstSeen}>
            {issue.firstSeen.slice(0, 19).replace("T", " ")} UTC
          </time>
        </span>
        <span>
          Last{" "}
          <time dateTime={issue.lastSeen}>
            {issue.lastSeen.slice(0, 19).replace("T", " ")} UTC
          </time>
        </span>
      </div>
      {resource.failed && (
        <p role="alert">
          Could not refresh the occurrence. Showing the last verified read.
        </p>
      )}
      {actions?.(data, () => void resource.refresh())}
      <div className="sb-detail-links">
        <button
          type="button"
          className="sb-quiet"
          onClick={() => void resource.refresh()}
        >
          Refresh
        </button>
        <button
          type="button"
          onClick={() => {
            setLinkProblem(false);
            void native
              .openWeb({
                project: target.project,
                issueId: target.issueId,
                ...(event ? { eventId: event.eventId } : {}),
              })
              .catch(() => setLinkProblem(true));
          }}
        >
          Open in web ↗
        </button>
        {linkProblem && (
          <span role="alert">Could not open the web console.</span>
        )}
      </div>
      {event ? (
        <section className="sb-card">
          <h2>Occurrence</h2>
          {history.membership === "outside" && (
            <p role="status">This occurrence is outside the current filters.</p>
          )}
          <dl className="sb-data">
            <dt>Release</dt>
            <dd>{event.release ?? "Not reported"}</dd>
            <dt>Service</dt>
            <dd>{event.service ?? "Not reported"}</dd>
            <dt>Occurred UTC</dt>
            <dd>{event.occurredAt.replace("T", " ")}</dd>
          </dl>
          <details>
            <summary>Event identifiers and receipt</summary>
            <dl className="sb-data">
              <dt>Event ID</dt>
              <dd>{event.eventId}</dd>
              <dt>Received UTC</dt>
              <dd>{event.receivedAt.replace("T", " ")}</dd>
              <dt>Request ID</dt>
              <dd>{event.requestId ?? "Not reported"}</dd>
            </dl>
          </details>
          <details>
            <summary>Stack trace ({frames.length})</summary>
            {Array.isArray(frames) && frames.length > 0 ? (
              <StackTrace frames={frames} />
            ) : (
              <p>No stack frames supplied by the SDK.</p>
            )}
          </details>
          <details>
            <summary>Diagnostic context</summary>
            <pre>
              {JSON.stringify(
                {
                  tags: event.normalized?.tags ?? {},
                  contexts: event.normalized?.payload?.contexts ?? {},
                  extras: event.normalized?.payload?.extras ?? {},
                  breadcrumbs: event.normalized?.breadcrumbs ?? [],
                },
                null,
                2,
              )}
            </pre>
          </details>
        </section>
      ) : (
        <section className="sb-card">
          <h2>
            {history.membership === "missing"
              ? "Occurrence no longer retained"
              : "No retained occurrence"}
          </h2>
          <p>
            The requested evidence is not displayed. Choose a retained event
            explicitly instead.
          </p>
          {history.latestId && history.latestId !== picked && (
            <button type="button" onClick={() => setPicked(history.latestId!)}>
              Open latest retained occurrence
            </button>
          )}
        </section>
      )}
      <section className="sb-card">
        <h2>Occurrence history</h2>
        {history.newerCursor && (
          <button
            type="button"
            className="sb-quiet"
            disabled={resource.busy}
            onClick={() => more("newer")}
          >
            More recent
          </button>
        )}
        <ul className="sb-issue-list">
          {history.items.map((row) => (
            <li key={row.id}>
              <button
                type="button"
                className="sb-quiet"
                aria-pressed={event?.eventId === row.id}
                onClick={() => setPicked(row.id)}
              >
                <strong>{row.occurredAt.replace("T", " ")}</strong>
                <small>
                  {row.release ?? "Unknown release"} · {row.id}
                </small>
              </button>
            </li>
          ))}
        </ul>
        {history.olderCursor && (
          <button
            type="button"
            className="sb-quiet"
            disabled={resource.busy}
            onClick={() => more("older")}
          >
            Older occurrences
          </button>
        )}
      </section>
    </section>
  );
}
