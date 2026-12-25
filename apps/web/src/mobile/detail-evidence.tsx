import { Fragment, useState } from "react";
import { Environment } from "./environment.js";
import { Glyph } from "./glyph.js";
import type { HistoryPage } from "../api/operator-contract.js";
import type { EventDetail } from "../api/client.js";

function shortId(text: string) {
  return text.length > 20 ? text.slice(0, 9) + "…" + text.slice(-7) : text;
}

// Two retained occurrences can share the same prefix and suffix.
export function historyIdLabel(ids: readonly string[]) {
  const labels = new Map<string, string | null>();
  for (const id of ids) {
    const label = shortId(id);
    labels.set(
      label,
      labels.has(label) && labels.get(label) !== id ? null : id,
    );
  }
  return (id: string) => {
    const label = shortId(id);
    return labels.get(label) === id ? label : id;
  };
}

// Format only a complete trailing block of distinct, literal label/value lines.
// Never use a log message to derive issue state or the outcome of an operation.
function messageBlock(text: string) {
  const lines = text.trimEnd().split(/\r?\n/u);
  const fields = new Map<string, string>();
  let start = lines.length;
  while (start > 0) {
    const pair = /^([\p{L}][\p{L}\p{N} _.-]{0,62}):\s+(.+)$/u.exec(
      lines[start - 1]!,
    );
    if (!pair) break;
    const label = pair[1]!;
    if (fields.has(label)) return null;
    fields.set(label, pair[2]!);
    start--;
  }
  if (fields.size < 3) return null;
  const lead: [string, string][] = [];
  const rest: [string, string][] = [];
  for (const pair of [...fields].reverse()) {
    const important =
      /(^|[ _-])(cause|reason|status|impact|operation|provider|confirmed)([ _-]|$)/iu.test(
        pair[0],
      );
    (important && lead.length < 6 ? lead : rest).push(pair);
  }
  return {
    intro: lines.slice(0, start).join("\n"),
    lead: Object.fromEntries(lead),
    rest: Object.fromEntries(rest),
  };
}

export function EventMessage({
  event,
  title,
}: {
  event: EventDetail;
  title: string;
}) {
  const message = event.message && event.message !== title ? event.message : "";
  const distinctTitle =
    event.title !== title && event.title !== event.message ? event.title : "";
  const exception =
    event.exceptionType === "Error" && event.level === "error"
      ? null
      : event.exceptionType;
  if (!exception && !event.truncated && !message && !distinctTitle) return null;
  const block = messageBlock(message);
  const intro = block?.intro ?? message;
  const long =
    !block && (message.length > 240 || message.split("\n", 4).length > 3);
  const excerpt = long ? message.split("\n", 1)[0]!.slice(0, 240) : intro;
  return (
    <section className="sb-card sb-message-card">
      {exception && <b>{exception}</b>}
      {event.truncated && (
        <p role="status">This event was truncated at ingestion.</p>
      )}
      {distinctTitle && <p>Event title: {distinctTitle}</p>}
      {excerpt && (
        <p className="sb-detail-message">
          {excerpt}
          {long && "…"}
        </p>
      )}
      {block && Object.keys(block.lead).length > 0 && (
        <Fields values={block.lead} />
      )}
      {block && Object.keys(block.rest).length > 0 && (
        <FieldGroup label="Message fields" values={block.rest} />
      )}
      {(long || block) && (
        <details>
          <summary>Original message</summary>
          <p className="sb-detail-message">{message}</p>
        </details>
      )}
    </section>
  );
}

function RequestId({ value }: { value: string }) {
  const [result, setResult] = useState<"copied" | "manual" | null>(null);
  async function copy() {
    try {
      await navigator.clipboard.writeText(value);
      setResult("copied");
    } catch {
      setResult("manual");
    }
  }
  return (
    <div className="sb-request-id">
      <span role="status">
        {result === "copied" && "Request ID copied."}
        {result === "manual" && "Could not copy. Select the full ID below."}
        <code>{value}</code>
      </span>
      <button type="button" className="sb-quiet" onClick={copy}>
        Copy ID
      </button>
    </div>
  );
}

function record(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === "object" && !Array.isArray(value);
}

function Fields({ values }: { values: Record<string, unknown> }) {
  return (
    <dl className="sb-data sb-diagnostic-fields">
      {Object.entries(values).map(([name, value]) => (
        <Fragment key={name}>
          <dt>
            <bdi>{name}</bdi>
          </dt>
          <dd>
            <code>
              {typeof value === "string" ? value : JSON.stringify(value)}
            </code>
          </dd>
        </Fragment>
      ))}
    </dl>
  );
}

function FieldGroup({
  label,
  values,
}: {
  label: string;
  values: Record<string, unknown>;
}) {
  const failures = Object.entries(values).filter(
    ([name, value]) =>
      /(^|[_ -])(failures|errors)$/iu.test(name) &&
      ((typeof value === "number" && value > 0) ||
        (typeof value === "string" && /^[1-9]\d*$/u.test(value))),
  );
  return (
    <details>
      <summary className="sb-counts-label">
        {label}
        {failures.map(([name, value]) => (
          <strong className="sb-level" data-level="error" key={name}>
            {name}: {String(value)}
          </strong>
        ))}
      </summary>
      <Fields values={values} />
    </details>
  );
}

function DiagnosticContext({ event }: { event: EventDetail }) {
  const normalized = event.normalized;
  const context = {
    tags: normalized?.tags ?? {},
    contexts: normalized?.payload?.contexts ?? {},
    extras: normalized?.payload?.extras ?? {},
    breadcrumbs: normalized?.breadcrumbs ?? [],
  };
  // Keep the entire tag set in Raw JSON, without repeating header metadata.
  const tags = Object.fromEntries(
    Object.entries(context.tags).filter(
      ([key, value]) =>
        !(key === "environment" && value === event.environment) &&
        !(key === "service" && value === event.service),
    ),
  );
  const extras = record(context.extras) ? context.extras : {};
  const counts = extras.counts ?? extras.sync_counts;
  const other = Object.fromEntries(
    Object.entries(extras).filter(
      ([key, value]) =>
        !(key === "request_id" && value === event.requestId) &&
        !(record(counts) && value === counts),
    ),
  );
  return (
    <>
      {Object.keys(tags).length > 0 && (
        <FieldGroup label="Tags" values={tags} />
      )}
      {record(counts) && Object.keys(counts).length > 0 && (
        <FieldGroup label="Counts" values={counts} />
      )}
      {Object.keys(other).length > 0 && (
        <details>
          <summary>Extra fields</summary>
          <Fields values={other} />
        </details>
      )}
      <details>
        <summary>Raw JSON</summary>
        <pre>{JSON.stringify(context, null, 2)}</pre>
      </details>
    </>
  );
}

// History is newest first. Only a page touching a known endpoint has an
// absolute position. A middle page's index is not its retained ordinal.
function position(history: HistoryPage) {
  const { selectedId, items, retainedCount } = history;
  if (!selectedId || history.mode !== "all") return null;
  const index = items.findIndex((item) => item.id === selectedId);
  if (index < 0) return null;
  if (items[0]?.id === history.latestId) return retainedCount - index;
  if (items.at(-1)?.id === history.firstId) return items.length - index;
  return null;
}

export function OccurrenceDetails({
  event,
  history,
  select,
  busy,
  timeline,
}: {
  event: EventDetail;
  history: HistoryPage;
  select(id: string): void;
  busy: boolean;
  timeline(): void;
}) {
  const ordinal = position(history);
  const showReceived =
    Math.abs(Date.parse(event.receivedAt) - Date.parse(event.occurredAt)) >
    1000;
  return (
    <section
      className="sb-card sb-occurrence"
      aria-label="Occurrence and context"
    >
      <header>
        <h2>
          Occurrence
          {ordinal !== null && " " + ordinal + " of " + history.retainedCount}
        </h2>
        {history.latestId === event.eventId && (
          <span className="sb-latest">Latest</span>
        )}
        <div>
          <button
            type="button"
            className="sb-quiet"
            aria-label="Previous occurrence"
            disabled={busy || !history.olderId}
            onClick={() => history.olderId && select(history.olderId)}
          >
            <Glyph name="prev" size={18} />
          </button>
          <button
            type="button"
            className="sb-quiet"
            aria-label="Next occurrence"
            disabled={busy || !history.newerId}
            onClick={() => history.newerId && select(history.newerId)}
          >
            <Glyph name="next" size={18} />
          </button>
        </div>
      </header>
      <dl className="sb-event-meta">
        <dt>Timestamp (UTC)</dt>
        <dd>
          <time dateTime={event.occurredAt}>
            {event.occurredAt.replace("T", " ")}
          </time>
        </dd>
        {showReceived && (
          <>
            <dt>Received (UTC)</dt>
            <dd>
              <time dateTime={event.receivedAt}>
                {event.receivedAt.replace("T", " ")}
              </time>
            </dd>
          </>
        )}
        <dt>Runtime / Env</dt>
        <dd>
          <span data-environment={event.environment.toLowerCase()}>
            <Environment name={event.environment} />
          </span>
        </dd>
        <dt>Event ID</dt>
        <dd>
          <code>{shortId(event.eventId)}</code>
        </dd>
      </dl>
      <button
        type="button"
        className="sb-quiet sb-view-timeline"
        onClick={timeline}
      >
        View timeline ({history.retainedCount})<Glyph name="next" size={16} />
      </button>
      <details>
        <summary>Identifiers &amp; release</summary>
        <dl className="sb-data">
          <dt>Event ID</dt>
          <dd>{event.eventId}</dd>
          <dt>Release</dt>
          <dd>{event.release ?? "Not reported"}</dd>
          <dt>Request ID</dt>
          <dd>
            {event.requestId ? (
              <RequestId key={event.requestId} value={event.requestId} />
            ) : (
              "Not reported"
            )}
          </dd>
        </dl>
      </details>
      <DiagnosticContext event={event} />
    </section>
  );
}
