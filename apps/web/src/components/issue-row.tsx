import { useRef, useState, type MouseEvent as ReactMouseEvent } from "react";
import type { OperatorRow } from "../api/operator-contract.js";
import { consoleQuery } from "../issue-query.js";
import { Icon } from "./icons.js";
import { TimeValue } from "./time-value.js";
import { Activity } from "./activity.js";
import { AgentBadge } from "./agent-queue.js";

export interface PreviewTarget {
  readonly row: OperatorRow;
  readonly anchor: HTMLElement;
  readonly explicit: boolean;
}
interface IssueRowProps {
  readonly issue: OperatorRow;
  readonly filters: URLSearchParams;
  readonly selection:
    | {
        readonly checked: boolean;
        readonly disabled: boolean;
        readonly onToggle: (range: boolean) => void;
      }
    | undefined;
  readonly variant: "table" | "card";
  readonly onNavigate: (path: string) => void;
  readonly onSend: (() => void) | undefined;
  readonly onPreview: (target: PreviewTarget) => void;
  readonly onLeave: () => void;
  readonly archived: boolean;
  readonly serverTime: string;
  readonly chartFrom: string;
  readonly chartTo: string;
}

function stateLabel(
  item: OperatorRow,
  serverTime: string,
  archived: boolean,
  mixed: boolean,
) {
  if (item.status === "resolved") return "Resolved";
  if (archived) return "Hidden";
  if (item.generation > 1) return "Regressed";
  const age = Date.parse(serverTime) - Date.parse(item.createdAt);
  if (item.generation === 1 && age >= 0 && age < 86400000) return "New";
  return mixed ? "Open" : null;
}

export function IssueRow({
  issue,
  filters,
  variant,
  selection,
  onNavigate,
  onSend,
  onPreview,
  onLeave,
  archived,
  serverTime,
  chartFrom,
  chartTo,
}: IssueRowProps) {
  const [copy, setCopy] = useState<"Copied" | "Copy failed" | null>(null);
  const hoverRequested = useRef(false);
  const name = issue.project.slug + "#" + String(issue.id);
  const next = new URLSearchParams(filters);
  next.set("issue", String(issue.id));
  next.set("event", issue.matchingEventId);
  const path = "/?" + consoleQuery(next, window.location.search);
  function navigate(event: ReactMouseEvent<HTMLAnchorElement>) {
    if (
      event.button !== 0 ||
      event.metaKey ||
      event.ctrlKey ||
      event.shiftKey ||
      event.altKey
    )
      return;
    event.preventDefault();
    onNavigate(path);
  }
  const card = variant === "card";
  const cell = card ? undefined : "cell";
  const source = issue.source;
  const type = source.exceptionType?.trim();
  const title = source.title || issue.title;
  const text = type && !title.startsWith(type) ? type + ": " + title : title;
  const label = source.service ?? "Unknown service";
  const severity =
    issue.matchingLevel === "warn"
      ? "Warning"
      : issue.matchingLevel === "fatal"
        ? "Fatal"
        : "Error";
  const state = stateLabel(
    issue,
    serverTime,
    archived,
    filters.get("status") === "all",
  );
  const count = issue.matchingCount;
  const subset = count !== issue.occurrenceCount;
  const outside = count - issue.bins.reduce((a, b) => a + b, 0);
  const first = filters.get("sort")?.startsWith("first-");
  const time = first ? issue.firstMatchingAt : issue.lastMatchingAt;
  const statusHint =
    state === "Regressed"
      ? "Recurred after resolution. A manual reopen alone does not represent a new event."
      : state === "Hidden"
        ? "Hidden on this browser. Events and notifications continue."
        : undefined;
  async function copyId() {
    try {
      await navigator.clipboard.writeText(name);
      setCopy("Copied");
    } catch {
      setCopy("Copy failed");
    }
  }
  return (
    <div
      role={card ? "article" : "row"}
      aria-label={card ? text : undefined}
      aria-selected={card ? undefined : selection?.checked}
      data-issue-row={issue.id}
      className={"queue-row" + (selection?.checked ? " is-selected" : "")}
    >
      {selection ? (
        <div role={cell} className="queue-selection">
          <label className="issue-checkbox">
            <input
              type="checkbox"
              data-issue-checkbox={issue.id}
              aria-label={"Select issue " + String(issue.id) + ": " + text}
              checked={selection.checked}
              disabled={selection.disabled}
              onChange={(e) =>
                selection.onToggle(
                  e.nativeEvent instanceof MouseEvent && e.nativeEvent.shiftKey,
                )
              }
            />
          </label>
        </div>
      ) : null}
      <div className="queue-identity" role={cell}>
        <span
          className={"severity-icon level-" + issue.matchingLevel}
          role="img"
          aria-label={severity}
          title={severity}
        >
          {issue.matchingLevel === "fatal" ? (
            <svg
              width="18"
              height="18"
              viewBox="0 0 24 24"
              fill="currentColor"
              aria-hidden="true"
            >
              <path d="M8 1h8l7 7v8l-7 7H8l-7-7V8Z" />
              <path
                d="M12 6v8m0 3v1"
                stroke="var(--surface)"
                strokeWidth="2.5"
              />
            </svg>
          ) : (
            <Icon
              name={issue.matchingLevel === "warn" ? "warning" : "error"}
              size={18}
            />
          )}
        </span>
        <a
          href={path}
          className="issue-table-link"
          aria-label={name + " · " + label + " · " + text}
          aria-description={"Environment: " + source.environment}
          onClick={navigate}
          onPointerMove={(e) => {
            // Removing a preview can fire pointerenter on the row underneath
            // without any mouse movement. Start the delay on the first move.
            if (e.pointerType !== "mouse" || hoverRequested.current) return;
            hoverRequested.current = true;
            onPreview({
              row: issue,
              anchor: e.currentTarget,
              explicit: false,
            });
          }}
          onPointerLeave={() => {
            hoverRequested.current = false;
            onLeave();
          }}
          onFocus={(e) => {
            if (e.currentTarget.matches(":focus-visible"))
              onPreview({
                row: issue,
                anchor: e.currentTarget,
                explicit: false,
              });
          }}
          onBlur={onLeave}
        >
          <span className="issue-title-line">
            <span className="issue-title">{text}</span>
            {state ? (
              <span
                className={
                  "queue-state state-" + state.toLowerCase().split(" ")[0]
                }
                title={statusHint}
              >
                {filters.get("status") === "all" &&
                issue.status === "unresolved" &&
                state !== "Open" ? (
                  <span>Open · </span>
                ) : null}
                {state}
                {statusHint ? (
                  <span className="sr-only">. {statusHint}</span>
                ) : null}
              </span>
            ) : null}
          </span>
          <span className="queue-source">
            <span className="queue-id">{name}</span>
            <span className="queue-service">{label}</span>
            <span className="queue-environment" title={source.environment}>
              {source.environment}
            </span>
            {source.culprit ? (
              <span className="queue-culprit">{source.culprit}</span>
            ) : null}
          </span>
        </a>
      </div>
      <span className="queue-chart" role={cell}>
        <Activity bins={issue.bins} from={chartFrom} to={chartTo} />
        {outside > 0 ? <small>{outside} outside chart</small> : null}
      </span>
      <span role={cell} className="queue-count">
        {subset ? (
          <span className="match-count">
            {count} of {issue.occurrenceCount}
            <span className="sr-only">
              {count === 1 ? " events matches" : " events match"}
            </span>
          </span>
        ) : (
          <>
            {count}
            <span className="sr-only">
              {count === 1 ? " retained event" : " retained events"}
            </span>
          </>
        )}
      </span>
      <span role={cell} className="queue-date">
        <TimeValue value={time} serverTime={serverTime} />
      </span>
      <span className="queue-actions" role={cell}>
        {onSend || issue.agentStatus ? (
          <span className="row-agent">
            {onSend ? (
              <button
                type="button"
                className="row-send-agent"
                aria-label={"Send to agent " + name}
                aria-description={
                  issue.source.environment + " · " + issue.matchingEventId
                }
                title={
                  "Send the matching occurrence to the agent queue · " +
                  issue.source.environment
                }
                disabled={selection?.disabled}
                onKeyDown={(e) => {
                  if (e.repeat) e.preventDefault();
                }}
                onClick={(e) => {
                  if (e.detail < 2) onSend();
                }}
              >
                Send to agent
              </button>
            ) : (
              <AgentBadge status={issue.agentStatus ?? null} />
            )}
          </span>
        ) : null}
        <button
          type="button"
          title="Copy ID"
          aria-label={"Copy ID " + name}
          onClick={() => void copyId()}
          onBlur={() => setCopy(null)}
        >
          <Icon name={copy === "Copied" ? "check" : "copy"} size={16} />
          {copy ? (
            <span className="copy-note" role="status">
              {copy}
            </span>
          ) : null}
        </button>
        <button
          type="button"
          aria-label={"Preview " + name}
          title="Quick look"
          onClick={(e) =>
            onPreview({ row: issue, anchor: e.currentTarget, explicit: true })
          }
        >
          <svg
            width="18"
            height="18"
            viewBox="0 0 24 24"
            fill="none"
            stroke="currentColor"
            strokeWidth="1.7"
            aria-hidden="true"
          >
            <path d="M2 12q10-16 20 0-10 16-20 0Z" />
            <circle cx="12" cy="12" r="3" />
          </svg>
        </button>
      </span>
    </div>
  );
}
