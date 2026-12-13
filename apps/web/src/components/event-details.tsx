import { useState, useRef } from "react";
import type {
  EventDetail,
  IssueDetail,
  NormalizedFrame,
  OperatorApi,
  WebhookDelivery,
} from "../api/client.js";
import { EventHistory } from "./event-history.js";
import type { OccurrenceState } from "../use-occurrence.js";
import { DownloadLink } from "./download-link.js";
import { Icon } from "./icons.js";
import { TimeValue } from "./time-value.js";

interface EventDetailsProps {
  readonly api: OperatorApi;
  readonly issue: IssueDetail;
  readonly state: OccurrenceState;
  readonly retry: () => void;
  readonly onChoose: () => void;
  readonly onRetryDelivery: (delivery: WebhookDelivery) => Promise<void>;
  readonly retryingDelivery: number | null;
  readonly readOnly?: boolean;
}

const BREADCRUMB_PREVIEW = 6;

export function EventDetails({
  api,
  issue,
  state,
  retry,
  onChoose,
  onRetryDelivery,
  retryingDelivery,
  readOnly = false,
}: EventDetailsProps) {
  const { page, event, problem } = state;
  const [open, setOpen] = useState(false);
  const trigger = useRef<HTMLButtonElement>(null);
  const [copied, setCopied] = useState("");
  const select = (id: string | null, mode: "matching" | "all") => {
    setOpen(false);
    setCopied("");
    state.select(id, mode);
    if (open) requestAnimationFrame(onChoose);
    else onChoose();
  };
  const copy = async () => {
    if (!event) return;
    const params = new URLSearchParams({
      project: issue.project.slug,
      issue: String(issue.id),
      event: event.eventId,
    });
    try {
      await navigator.clipboard.writeText(
        location.origin + "/?" + params.toString(),
      );
      setCopied("Event link copied.");
    } catch {
      setCopied("Could not copy the event link.");
    }
  };
  const empty = page?.membership === "empty";
  const expired = page?.membership === "missing" || problem === "expired";
  const choose = (id: string | null) => {
    if (id && page) select(id, page.mode);
  };
  return (
    <>
      <aside className="event-selector" aria-label="Occurrences">
        {expired ? (
          <div role="alert">
            <h2>Occurrence no longer retained</h2>
            <p>
              This event is unavailable in the retained history for this issue.
            </p>
            {page?.latestId ? (
              <button
                type="button"
                className="button"
                onClick={() => select(null, "all")}
              >
                Open latest retained occurrence
              </button>
            ) : null}
          </div>
        ) : problem ? (
          <div className="notice notice-error" role="alert">
            {problem === "unverified"
              ? "Could not verify this occurrence."
              : problem === "changed"
                ? "The group changed while loading its history."
                : "Occurrence details could not be loaded."}
            <button className="button" type="button" onClick={retry}>
              Try again
            </button>
          </div>
        ) : empty ? (
          <div>
            <h2>
              {page.retainedCount
                ? "No retained events match"
                : "No retained evidence"}
            </h2>
            {page.retainedCount ? (
              <button
                className="button"
                type="button"
                onClick={() => select(null, "all")}
              >
                All events
              </button>
            ) : (
              <p>
                Issue metadata remains available, but every occurrence has
                expired.
              </p>
            )}
          </div>
        ) : page ? (
          <>
            <div className="event-controls">
              <span>
                {String(page.matchingCount)} of {String(page.retainedCount)}{" "}
                retained events match
              </span>
              {page.membership === "outside" ? (
                <strong>Outside the current filters</strong>
              ) : null}
              {page.matchingCount !== page.retainedCount ? (
                page.mode === "matching" ? (
                  <button
                    type="button"
                    className="button"
                    onClick={() => select(page.selectedId, "all")}
                  >
                    All events
                  </button>
                ) : (
                  <button
                    type="button"
                    className="button"
                    disabled={!page.matchingCount}
                    onClick={() =>
                      select(
                        page.membership === "outside" ? null : page.selectedId,
                        "matching",
                      )
                    }
                  >
                    Return to matches
                  </button>
                )
              ) : null}
              <div className="event-stepper">
                <button
                  type="button"
                  className="button"
                  disabled={!page.newerId}
                  onClick={() => choose(page.latestId)}
                >
                  Latest
                </button>
                <button
                  type="button"
                  className="button"
                  disabled={!page.newerId}
                  onClick={() => choose(page.newerId)}
                >
                  Newer
                </button>
                <button
                  type="button"
                  className="button"
                  disabled={!page.olderId}
                  onClick={() => choose(page.olderId)}
                >
                  Older
                </button>
                <button
                  type="button"
                  className="button"
                  disabled={!page.olderId}
                  onClick={() => choose(page.firstId)}
                >
                  First
                </button>
                <button
                  type="button"
                  className="button"
                  ref={trigger}
                  disabled={!event}
                  onClick={() => setOpen(true)}
                  aria-haspopup="dialog"
                >
                  History
                </button>
              </div>
            </div>
            {event ? (
              <div
                className="selected-event"
                role="group"
                aria-label="Selected occurrence metadata"
              >
                <code>{event.eventId}</code>
                <TimeValue value={event.occurredAt} />
                <span>
                  <b>Service</b> {event.service ?? "Not supplied"}
                </span>
                <span>
                  <b>Environment</b> {event.environment}
                </span>
                <span>
                  <b>Release</b> {event.release ?? "Not supplied"}
                </span>
                <button
                  type="button"
                  className="icon-button"
                  aria-label="Copy event link"
                  title="Copy event link"
                  onClick={() => void copy()}
                >
                  <Icon name="copy" size={16} />
                </button>
                <DownloadLink
                  className="icon-button"
                  label={"Download occurrence from " + event.occurredAt}
                  source={api.eventDownload(event.id)}
                >
                  <Icon name="download" size={16} />
                </DownloadLink>
                {copied ? <span role="status">{copied}</span> : null}
              </div>
            ) : (
              <span role="status">Loading selected occurrence…</span>
            )}
          </>
        ) : (
          <span role="status">Loading history…</span>
        )}
        {event && open ? (
          <EventHistory
            state={state}
            select={select}
            close={() => {
              setOpen(false);
              requestAnimationFrame(() => trigger.current?.focus());
            }}
          />
        ) : null}
      </aside>
      {event ? (
        <EventEvidence
          key={event.id}
          issue={issue}
          event={event}
          onRetryDelivery={onRetryDelivery}
          retryingDelivery={retryingDelivery}
          readOnly={readOnly}
        />
      ) : null}
    </>
  );
}

function EventEvidence({
  issue,
  event,
  onRetryDelivery,
  retryingDelivery,
  readOnly,
}: Pick<EventDetailsProps, "issue" | "onRetryDelivery" | "retryingDelivery"> & {
  readonly event: EventDetail;
  readonly readOnly: boolean;
}) {
  const exception = event.normalized.exception;
  const frames = exception?.frames ?? [];
  const applicationFrames = frames.filter((frame) => frame.in_app === true);
  const libraryFrames = frames.filter((frame) => frame.in_app !== true);
  const breadcrumbs = event.normalized.breadcrumbs ?? [];
  const [showAllBreadcrumbs, setShowAllBreadcrumbs] = useState(false);
  const [copyState, setCopyState] = useState<string | null>(null);

  const copyQuery = async (): Promise<void> => {
    if (event.logLocator.query === null) return;
    try {
      await navigator.clipboard.writeText(event.logLocator.query);
      setCopyState("Log query copied.");
    } catch {
      setCopyState(
        "Could not copy automatically. Select the query and copy it.",
      );
    }
  };

  return (
    <div className="evidence-main">
      <section
        className="evidence-card evidence-primary"
        aria-labelledby="exception-heading"
      >
        <header className="evidence-heading">
          <p className="eyebrow">Stack evidence</p>
          <h2 id="exception-heading">
            {asText(exception?.type, event.exceptionType ?? "Exception")}
          </h2>
          <p>{asText(exception?.value, event.message ?? event.title)}</p>
        </header>
        {applicationFrames.length === 0 ? (
          <p className="empty-inline">
            The SDK did not mark an application frame.
          </p>
        ) : (
          <FrameList
            frames={applicationFrames}
            label="Application stack frames"
          />
        )}
        {libraryFrames.length === 0 ? null : (
          <details className="compact-disclosure">
            <summary>
              Library frames <span>{String(libraryFrames.length)}</span>
            </summary>
            <FrameList frames={libraryFrames} label="Library stack frames" />
          </details>
        )}
        {event.truncated ? (
          <p className="notice notice-warn">
            This event reached a retention limit. The raw record contains
            truncation details.
          </p>
        ) : null}
      </section>

      <section
        className="evidence-card log-evidence"
        aria-labelledby="logs-heading"
      >
        <header className="evidence-heading evidence-heading-inline">
          <div>
            <p className="eyebrow">
              {confidenceLabel(event.logLocator.confidence)}
            </p>
            <h2 id="logs-heading">Matching logs</h2>
          </div>
          <div className="inline-actions">
            {event.logLocator.grafanaUrl === null ? null : (
              <a
                className="button button-primary"
                href={event.logLocator.grafanaUrl}
                target="_blank"
                rel="noreferrer"
              >
                Open logs <Icon name="external" size={16} />
              </a>
            )}
            {event.logLocator.query === null ? null : (
              <button
                className="button"
                type="button"
                onClick={() => void copyQuery()}
              >
                <Icon name="copy" size={16} /> Copy query
              </button>
            )}
          </div>
        </header>
        <p>{event.logLocator.explanation}</p>
        {event.logLocator.query === null ? (
          <p className="empty-inline">
            No server-log query is expected for this occurrence.
          </p>
        ) : (
          <details className="query-disclosure">
            <summary>View LogQL query</summary>
            <pre className="code-panel">
              <code>{event.logLocator.query}</code>
            </pre>
          </details>
        )}
        {copyState === null ? null : (
          <p className="action-feedback" role="status">
            {copyState}
          </p>
        )}
      </section>

      <section className="evidence-card" aria-labelledby="breadcrumbs-heading">
        <header className="evidence-heading evidence-heading-inline">
          <div>
            <p className="eyebrow">Timeline</p>
            <h2 id="breadcrumbs-heading">Breadcrumbs</h2>
          </div>
          <span className="section-count">{String(breadcrumbs.length)}</span>
        </header>
        {breadcrumbs.length === 0 ? (
          <p className="empty-inline">The SDK retained no breadcrumbs.</p>
        ) : (
          <ol className="breadcrumb-list">
            {breadcrumbs
              .slice(0, showAllBreadcrumbs ? undefined : BREADCRUMB_PREVIEW)
              .map((breadcrumb, index) => {
                const timestamp = breadcrumbTimestamp(breadcrumb.timestamp);
                return (
                  <li key={`${timestamp ?? "untimed"}-${String(index)}`}>
                    <span className="breadcrumb-marker" aria-hidden="true" />
                    <div>
                      <strong>{asText(breadcrumb.category, "event")}</strong>
                      <span>{asText(breadcrumb.message, "Breadcrumb")}</span>
                    </div>
                    {timestamp === null ? (
                      <span className="time-missing">No timestamp</span>
                    ) : (
                      <TimeValue value={timestamp} compact />
                    )}
                  </li>
                );
              })}
          </ol>
        )}
        {breadcrumbs.length <= BREADCRUMB_PREVIEW ? null : (
          <button
            className="button button-quiet show-more"
            type="button"
            onClick={() => setShowAllBreadcrumbs((value) => !value)}
          >
            {showAllBreadcrumbs
              ? "Show less"
              : `Show ${String(breadcrumbs.length - BREADCRUMB_PREVIEW)} more`}
          </button>
        )}
      </section>

      <details className="evidence-card evidence-disclosure">
        <summary>
          <span>
            <Icon name="chevron" size={18} />
            <strong>Context & extras</strong>
          </span>
          <span>Redacted</span>
        </summary>
        <div className="code-grid">
          <div>
            <h3>Contexts</h3>
            <pre className="code-panel">
              <code>{pretty(event.normalized.payload?.contexts ?? {})}</code>
            </pre>
          </div>
          <div>
            <h3>Extras</h3>
            <pre className="code-panel">
              <code>{pretty(event.normalized.payload?.extras ?? {})}</code>
            </pre>
          </div>
        </div>
      </details>

      <details className="evidence-card evidence-disclosure">
        <summary>
          <span>
            <Icon name="chevron" size={18} />
            <strong>Delivery</strong>
          </span>
          <span>{deliverySummary(issue.deliveries)}</span>
        </summary>
        <DeliveryList
          deliveries={issue.deliveries}
          retryingDelivery={retryingDelivery}
          onRetryDelivery={onRetryDelivery}
          readOnly={readOnly}
        />
      </details>

      <details className="evidence-card evidence-disclosure raw-event">
        <summary>
          <span>
            <Icon name="chevron" size={18} />
            <strong>Raw event data</strong>
          </span>
          <span>Normalized JSON</span>
        </summary>
        <pre className="code-panel">
          <code>{pretty(event.normalized)}</code>
        </pre>
      </details>
    </div>
  );
}

function FrameList({
  frames,
  label,
}: {
  readonly frames: readonly NormalizedFrame[];
  readonly label: string;
}) {
  return (
    <ol className="frame-list" aria-label={label}>
      {frames
        .slice()
        .reverse()
        .map((frame, index) => (
          <li key={`${asText(frame.filename, "unknown")}-${String(index)}`}>
            <span className="frame-index">
              {String(index + 1).padStart(2, "0")}
            </span>
            <span className="frame-function">
              {asText(frame.function, asText(frame.module, "anonymous"))}
            </span>
            <span className="frame-location">
              {asText(frame.filename, "Unknown source")}
              {typeof frame.lineno === "number"
                ? `:${String(frame.lineno)}`
                : ""}
              {typeof frame.colno === "number" ? `:${String(frame.colno)}` : ""}
            </span>
          </li>
        ))}
    </ol>
  );
}

function DeliveryList({
  deliveries,
  retryingDelivery,
  onRetryDelivery,
  readOnly,
}: {
  readonly deliveries: IssueDetail["deliveries"];
  readonly retryingDelivery: number | null;
  readonly onRetryDelivery: (delivery: WebhookDelivery) => Promise<void>;
  readonly readOnly: boolean;
}) {
  if (deliveries.length === 0)
    return (
      <p className="empty-inline">No delivery exists in the retained window.</p>
    );
  return (
    <ol className="delivery-list">
      {deliveries.map((delivery) => (
        <li key={delivery.id}>
          <div className="delivery-heading">
            <strong>
              Generation {String(delivery.generation)} ·{" "}
              {delivery.cause === "created" ? "Created" : "Regressed"}
            </strong>
            <span className={`delivery-state state-${delivery.state}`}>
              {deliveryStateLabel(delivery.state)}
            </span>
          </div>
          <p>
            {String(delivery.attempts)}{" "}
            {delivery.attempts === 1 ? "attempt" : "attempts"} ·{" "}
            <TimeValue value={delivery.createdAt} compact />
          </p>
          {delivery.lastError === null ? null : (
            <p className="notice notice-error">{delivery.lastError}</p>
          )}
          {delivery.state === "dead_letter" &&
          !delivery.redrives.some((redrive) => redrive.state === "pending") ? (
            <button
              className="button"
              type="button"
              disabled={readOnly || retryingDelivery === delivery.id}
              onClick={() => void onRetryDelivery(delivery)}
            >
              {retryingDelivery === delivery.id
                ? "Queueing…"
                : "Retry delivery"}
            </button>
          ) : null}
          {delivery.redrives.length === 0 ? null : (
            <p>
              {String(delivery.redrives.length)} redrive request
              {delivery.redrives.length === 1 ? "" : "s"}
            </p>
          )}
        </li>
      ))}
    </ol>
  );
}

function confidenceLabel(
  confidence: EventDetail["logLocator"]["confidence"],
): string {
  if (confidence === "exact_identifier") return "Exact correlation";
  if (confidence === "time_message_fallback") return "Time and message match";
  return "No log correlation";
}

function deliverySummary(deliveries: IssueDetail["deliveries"]): string {
  if (deliveries.length === 0) return "No deliveries";
  const failures = deliveries.filter(
    (delivery) => delivery.state === "dead_letter",
  ).length;
  return failures === 0
    ? `${String(deliveries.length)} retained`
    : `${String(failures)} failed`;
}

function deliveryStateLabel(state: string): string {
  return state
    .split("_")
    .map((part, index) =>
      index === 0 ? `${part.slice(0, 1).toUpperCase()}${part.slice(1)}` : part,
    )
    .join(" ");
}

function asText(value: unknown, fallback: string): string {
  return typeof value === "string" && value.length > 0 ? value : fallback;
}

function pretty(value: unknown): string {
  return JSON.stringify(value, null, 2) ?? "null";
}

function breadcrumbTimestamp(value: unknown): string | null {
  const milliseconds =
    typeof value === "number"
      ? value * 1000
      : typeof value === "string"
        ? Date.parse(value)
        : Number.NaN;
  return Number.isFinite(milliseconds)
    ? new Date(milliseconds).toISOString()
    : null;
}
