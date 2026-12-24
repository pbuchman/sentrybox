import { RefreshButton } from "./refresh.js";
import { AgentControls } from "../components/agent-queue.js";
import { verifiedOccurrence } from "./issue-actions.js";
import { Environment } from "./environment.js";
import { useCallback, useState, useRef, useId, type ReactNode } from "react";
import "./issues.css";
import "./detail.css";
import {
  DiagnosticContext,
  EventMessage,
  OccurrenceDetails,
  historyIdLabel,
} from "./detail-evidence.js";
import { cardTitle } from "./dashboard-model.js";
import type { OperatorApi } from "../api/client.js";
import { MobileStackTrace } from "./stack-trace.js";
import type { MobileBridge } from "./transport.js";
import { useMobileResource } from "./resource.js";
import {
  matchesHistory,
  openOccurrence,
  type OccurrenceTarget,
  type Occurrence,
} from "./targets.js";

export function DetailScreen({
  api,
  target,
  filters,
  native,
  actions,
  canChangeAgent,
  onQueueError,
  singleProject,
}: {
  api: Pick<
    OperatorApi,
    "getOperatorIssue" | "operatorHistory" | "getIssueEvent" | "changeAgentTask"
  >;
  target: OccurrenceTarget;
  filters: string;
  native: Pick<MobileBridge, "openWeb">;
  singleProject?: string | undefined;
  canChangeAgent?(project: { id: string; slug: string }): boolean;
  onQueueError?(issueId: number, stale: boolean): void;
  actions?(data: Occurrence, refresh: () => void): ReactNode;
}) {
  const [showActions, setShowActions] = useState(false);
  const managementId = useId();
  const stack = useRef<HTMLDivElement>(null);
  const historyRegion = useRef<HTMLElement>(null);
  function jumpTo(region: HTMLElement | null) {
    region?.focus({ preventScroll: true });
    region?.scrollIntoView({ block: "start" });
  }
  // Only the initial queue link refers to the original event row. A user
  // choosing retained history can select a newer row with the same SDK ID.
  const [{ eventId: picked, taskId }, selectOccurrence] =
    useState<Pick<OccurrenceTarget, "eventId" | "taskId">>(target);
  const [linkProblem, setLinkProblem] = useState(false);
  const key = JSON.stringify([
    target.project,
    target.issueId,
    picked,
    taskId,
    filters,
  ]);
  const load = useCallback(
    (signal: AbortSignal) =>
      openOccurrence(
        api,
        {
          project: target.project,
          issueId: target.issueId,
          ...(picked ? { eventId: picked } : {}),
          ...(taskId !== undefined ? { taskId } : {}),
        },
        filters,
        signal,
      ),
    [api, target.project, target.issueId, picked, taskId, filters],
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
    (issue.facets.environment.length === 1
      ? issue.facets.environment[0]?.value
      : null) ??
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
  const hasStack = Array.isArray(frames) && frames.length > 0;
  const title = issue.title || event?.title || "Untitled issue";
  const level = event?.level ?? issue.highestLevel;
  const eventLabel = historyIdLabel(history.items.map((row) => row.id));
  const releaseLabel = historyIdLabel(
    history.items.flatMap((row) => (row.release ? [row.release] : [])),
  );
  return (
    <section className="sb-investigation">
      <div className="sb-row-meta">
        <span className="sb-level" data-level={level}>
          {level}
        </span>
        <b>#{issue.id}</b>
        <span className="sb-state" data-open={issue.status === "unresolved"}>
          {issue.status === "unresolved" ? "Open" : "Resolved"}
        </span>
        <span>
          Env: <Environment name={environment} />
        </span>
      </div>
      <h1>{cardTitle(title)}</h1>
      <div className="sb-detail-meta">
        {singleProject !== issue.project.slug && <b>{issue.project.name} · </b>}
        {event && <>{event.service || "Unknown service"} · </>}
        {event ? "Received" : "Last received"}{" "}
        <time dateTime={event?.receivedAt ?? issue.lastReceivedAt}>
          {(event?.receivedAt ?? issue.lastReceivedAt)
            .slice(0, 16)
            .replace("T", " ")}{" "}
          UTC
        </time>
      </div>
      {resource.failed && (
        <p role="alert">
          Could not refresh the occurrence. Showing the last verified read.
        </p>
      )}
      {history.membership === "outside" && (
        <p role="status">This occurrence is outside the current filters.</p>
      )}
      <div className="sb-actions sb-detail-tools">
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
        {actions && (
          <button
            type="button"
            className="sb-quiet"
            aria-expanded={showActions}
            aria-controls={managementId}
            onClick={() => setShowActions(!showActions)}
          >
            Issue actions
          </button>
        )}
        <RefreshButton
          busy={resource.busy}
          refresh={() => void resource.refresh()}
        />
      </div>
      {linkProblem && <p role="alert">Could not open the web console.</p>}
      {actions && (
        <div id={managementId} hidden={!showActions}>
          {actions(data, resource.refreshAfterChange)}
        </div>
      )}
      {api.changeAgentTask && (
        <AgentControls
          api={api}
          issueId={issue.id}
          eventId={event?.eventId ?? null}
          validator={data.group.groupValidator}
          task={data.group.agentTask ?? null}
          open={issue.status === "unresolved"}
          canChange={
            !!canChangeAgent?.(issue.project) &&
            !resource.failed &&
            !resource.busy &&
            verifiedOccurrence(data)
          }
          readToken={data.group}
          onQueueError={onQueueError}
          refresh={resource.refreshAfterChange}
        />
      )}
      <div className="sb-detail-links">
        <button
          type="button"
          className="sb-quiet"
          onClick={() => jumpTo(historyRegion.current)}
        >
          History ({issue.occurrenceCount}) ↓
        </button>
        {hasStack && (
          <button
            type="button"
            className="sb-quiet"
            onClick={() => jumpTo(stack.current)}
          >
            Jump to stack ↓
          </button>
        )}
      </div>
      {event ? (
        <div key={event.eventId}>
          <EventMessage event={event} title={title} />
          <DiagnosticContext event={event} />
          <OccurrenceDetails event={event} />
          <div ref={stack} tabIndex={-1} className="sb-detail-anchor">
            <MobileStackTrace frames={hasStack ? frames : []} />
          </div>
        </div>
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
          {history.latestId &&
            (history.latestId !== picked || taskId !== undefined) && (
              <button
                type="button"
                onClick={() => selectOccurrence({ eventId: history.latestId! })}
              >
                Open latest retained occurrence
              </button>
            )}
        </section>
      )}
      {cardTitle(title) !== title && (
        <details>
          <summary>Full issue title</summary>
          <p>{title}</p>
        </details>
      )}
      <section
        ref={historyRegion}
        className="sb-card sb-detail-anchor"
        tabIndex={-1}
        aria-label="Occurrence history"
      >
        <h2>Occurrence history</h2>
        <div className="sb-lifetime">
          <b>
            {history.matchingCount} of {history.retainedCount} retained{" "}
            {history.retainedCount === 1 ? "event" : "events"} matching filters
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
                onClick={() => selectOccurrence({ eventId: row.id })}
              >
                {event?.eventId === row.id && <b>✓ Selected</b>}
                <strong>Occurred {row.occurredAt.replace("T", " ")}</strong>
                <small>Received {row.receivedAt.replace("T", " ")}</small>
                <small>
                  Release:{" "}
                  {row.release ? releaseLabel(row.release) : "Not reported"}
                </small>
                <small>Event ID: {eventLabel(row.id)}</small>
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
