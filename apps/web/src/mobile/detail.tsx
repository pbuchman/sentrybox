import { DiagnosticScreen } from "../design-system/templates.js";
import { Action, NativeButton } from "../design-system/controls.js";
import type { ArchiveIssue } from "../local-archive.js";
import { MobileDot } from "./dot.js";
import { verifiedOccurrence } from "./issue-actions.js";
import { Glyph } from "./glyph.js";
import { Sheet } from "./sheet.js";
import { RefreshButton, WebButton } from "./refresh.js";
import {
  EnvironmentBadge,
  SeverityBadge,
  IssueStatus,
} from "../design-system/index.js";
import { useCallback, useEffect, useState, type ReactNode } from "react";
import "./detail.css";
import {
  EventMessage,
  OccurrenceDetails,
  historyIdLabel,
} from "./detail-evidence.js";
import { cardTitle, ageText } from "./dashboard-model.js";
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
  observeArchive,
  singleProject,
  openAction,
}: {
  api: Pick<
    OperatorApi,
    "getOperatorIssue" | "operatorHistory" | "getIssueEvent"
  >;
  target: OccurrenceTarget;
  filters: string;
  native: Pick<MobileBridge, "openWeb">;
  singleProject?: string | undefined;
  openAction?: "resolve" | "hide" | undefined;
  observeArchive?(rows: readonly ArchiveIssue[]): void;
  actions?(data: Occurrence, refresh: () => void, open: boolean): ReactNode;
}) {
  const [panel, setPanel] = useState<"actions" | "history" | null>(
    openAction ? "actions" : null,
  );
  const close = () => setPanel(null);
  function select(eventId: string) {
    close();
    setLinkProblem(false);
    selectOccurrence({ eventId });
  }
  const [{ eventId: picked }, selectOccurrence] =
    useState<Pick<OccurrenceTarget, "eventId">>(target);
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
  useEffect(() => {
    if (data) observeArchive?.([data.group.issue]);
  }, [data, observeArchive]);
  if (!data)
    return (
      <section>
        <RefreshButton
          busy={!resource.failed || resource.busy}
          refresh={() => void resource.refresh()}
        />
        {resource.failed ? (
          <div role="alert">
            <p>
              Could not verify this group and occurrence. It may no longer be
              retained.
            </p>
            <Action intent="retry" onClick={() => void resource.refresh()}>
              Retry
            </Action>
          </div>
        ) : (
          <div
            role="status"
            aria-label="Loading issue"
            className="sb-detail-loading"
          >
            <div />
            <div />
            <div />
            <div />
          </div>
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
  function openWeb() {
    close();
    setLinkProblem(false);
    void native
      .openWeb({
        project: target.project,
        issueId: target.issueId,
        ...(event ? { eventId: event.eventId } : {}),
      })
      .catch(() => setLinkProblem(true));
  }
  const now = Date.now();
  return (
    <DiagnosticScreen title={null} aria-label="Issue details">
      <div className="sb-investigation">
        <WebButton open={openWeb} />
        <RefreshButton
          busy={resource.busy}
          refresh={() => void resource.refresh()}
        />
        <div className="sb-detail-status">
          <SeverityBadge level={level} />
          <IssueStatus
            label={issue.status === "unresolved" ? "Open" : "Resolved"}
          />
          <EnvironmentBadge name={environment} />
          <span>
            {issue.occurrenceCount}{" "}
            {issue.occurrenceCount === 1 ? "event" : "events"}
          </span>
          ·{" "}
          <time dateTime={issue.lastSeen}>{ageText(issue.lastSeen, now)}</time>
        </div>
        <h1>{cardTitle(title)}</h1>
        <div className="sb-detail-meta">
          {singleProject !== issue.project.slug && (
            <b>{issue.project.name} · </b>
          )}
          {event && <>{event.service || "Unknown service"} · </>}
          Last seen{" "}
          <time dateTime={issue.lastSeen}>
            {new Date(issue.lastSeen).toLocaleString("en-US", {
              month: "short",
              day: "numeric",
              timeZone: "UTC",
            })}
            , {issue.lastSeen.slice(11, 16)} UTC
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
        <div className="sb-detail-cta">
          {resource.dotReady && (
            <MobileDot
              project={issue.project}
              issueId={issue.id}
              detail={data.group.dot}
              selection={
                issue.status === "unresolved" &&
                event &&
                verifiedOccurrence(data)
                  ? {
                      eventId: event.eventId,
                      environment: event.environment,
                      validator: data.group.groupValidator,
                    }
                  : null
              }
              onChange={resource.refreshAfterChange}
            />
          )}
          {actions && (
            <Action
              intent="open"
              aria-haspopup="dialog"
              aria-expanded={panel === "actions"}
              onClick={() => setPanel("actions")}
            >
              Issue actions <Glyph name="down" size={16} />
            </Action>
          )}
        </div>
        {linkProblem && <p role="alert">Could not open the web console.</p>}
        {actions && (
          <Sheet
            title={"Issue #" + issue.id + " actions"}
            open={panel === "actions"}
            onClose={close}
            className="sb-issue-actions"
          >
            {actions(data, resource.refreshAfterChange, panel === "actions")}
            <Action intent="open" onClick={openWeb}>
              <Glyph name="external" /> Open in web
            </Action>
          </Sheet>
        )}
        {event ? (
          <div key={event.eventId}>
            <MobileStackTrace frames={hasStack ? frames : []} />
            <EventMessage event={event} title={title} />
            <OccurrenceDetails
              event={event}
              history={history}
              busy={resource.busy}
              select={select}
              timeline={() => setPanel("history")}
            />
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
            <Action intent="open" onClick={() => setPanel("history")}>
              View timeline ({history.retainedCount})
              <Glyph name="next" size={16} />
            </Action>
            {history.latestId && history.latestId !== picked && (
              <Action
                intent="open"
                onClick={() => history.latestId && select(history.latestId)}
              >
                Open latest retained occurrence
              </Action>
            )}
          </section>
        )}
        {cardTitle(title) !== title && (
          <details>
            <summary>Full issue title</summary>
            <p>{title}</p>
          </details>
        )}
        {panel === "history" && (
          <Sheet
            title="Occurrence history"
            onClose={close}
            className="sb-timeline"
          >
            <div className="sb-lifetime">
              <b>
                {history.matchingCount} of {history.retainedCount} retained{" "}
                {history.retainedCount === 1 ? "event" : "events"} matching
                filters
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
              <Action
                intent="secondary"
                disabled={resource.busy}
                onClick={() => more("newer")}
              >
                More recent
              </Action>
            )}
            <ul className="sb-issue-list">
              {history.items.map((row) => (
                <li key={row.id}>
                  <NativeButton
                    className="sb-quiet"
                    aria-pressed={event?.eventId === row.id}
                    onClick={() => select(row.id)}
                  >
                    {event?.eventId === row.id && <b>✓ Selected</b>}
                    <strong>
                      Occurred{" "}
                      <time dateTime={row.occurredAt}>
                        {ageText(row.occurredAt, now)}
                      </time>
                    </strong>
                    <small>
                      Release:{" "}
                      {row.release ? releaseLabel(row.release) : "Not reported"}
                    </small>
                    <small>Event ID: {eventLabel(row.id)}</small>
                  </NativeButton>
                </li>
              ))}
            </ul>
            {history.olderCursor && (
              <Action
                intent="secondary"
                disabled={resource.busy}
                onClick={() => more("older")}
              >
                Older occurrences
              </Action>
            )}
          </Sheet>
        )}
      </div>
    </DiagnosticScreen>
  );
}
