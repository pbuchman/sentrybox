import { Fragment, useState } from "react";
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
  if (!event.exceptionType && !event.truncated && !message && !distinctTitle)
    return null;
  const block = messageBlock(message);
  const intro = block?.intro ?? message;
  const long =
    !block && (message.length > 240 || message.split("\n", 4).length > 3);
  const excerpt = long ? message.split("\n", 1)[0]!.slice(0, 240) : intro;
  return (
    <section className="sb-card sb-message-card">
      {event.exceptionType && <b>{event.exceptionType}</b>}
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
      <span>
        Request ID <code>{shortId(value)}</code>
      </span>
      <button type="button" className="sb-quiet" onClick={copy}>
        Copy ID
      </button>
      <span role="status">
        {result === "copied" && "Request ID copied."}
        {result === "manual" && (
          <>
            Could not copy. Select the full ID below.
            <code>{value}</code>
          </>
        )}
      </span>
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

export function DiagnosticContext({ event }: { event: EventDetail }) {
  const normalized = event.normalized;
  const context = {
    tags: normalized?.tags ?? {},
    contexts: normalized?.payload?.contexts ?? {},
    extras: normalized?.payload?.extras ?? {},
    breadcrumbs: normalized?.breadcrumbs ?? [],
  };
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
    <section className="sb-card">
      <h2>Diagnostic context</h2>
      {Object.keys(context.tags).length > 0 && <Fields values={context.tags} />}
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
    </section>
  );
}

export function OccurrenceDetails({ event }: { event: EventDetail }) {
  return (
    <section className="sb-card">
      <h2>Selected occurrence</h2>
      <dl className="sb-data">
        <dt>Occurred UTC</dt>
        <dd>
          <time dateTime={event.occurredAt}>
            {event.occurredAt.replace("T", " ")}
          </time>
        </dd>
        <dt>Received UTC</dt>
        <dd>
          <time dateTime={event.receivedAt}>
            {event.receivedAt.replace("T", " ")}
          </time>
        </dd>
      </dl>
      {event.requestId && (
        <RequestId key={event.requestId} value={event.requestId} />
      )}
      <details>
        <summary>Identifiers and release</summary>
        <dl className="sb-data">
          <dt>Event ID</dt>
          <dd>{event.eventId}</dd>
          <dt>Release</dt>
          <dd>{event.release ?? "Not reported"}</dd>
          <dt>Request ID</dt>
          <dd>{event.requestId ?? "Not reported"}</dd>
        </dl>
      </details>
    </section>
  );
}
