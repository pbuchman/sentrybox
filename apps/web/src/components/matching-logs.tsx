import { Action } from "../design-system/controls.js";
import { useState } from "react";
import type { LogLocator } from "../api/client.js";
import { Icon } from "./icons.js";
import { TimeValue } from "./time-value.js";

function destination(href: string | null) {
  if (!href) return null;
  try {
    const url = new URL(href);
    return (url.protocol === "https:" || url.protocol === "http:") &&
      !url.username &&
      !url.password
      ? url
      : null;
  } catch {
    return null;
  }
}

export function MatchingLogs({ locator }: { locator: LogLocator }) {
  const [feedback, setFeedback] = useState("");
  const target = destination(locator.grafanaUrl);
  const confidence =
    locator.confidence === "exact_identifier"
      ? "Exact correlation"
      : locator.confidence === "time_message_fallback"
        ? "Time and message fallback"
        : "No log correlation";
  async function copy() {
    if (locator.query === null) return;
    try {
      await navigator.clipboard.writeText(locator.query);
      setFeedback("Log query copied.");
    } catch {
      setFeedback(
        "Could not copy automatically. Select the query and copy it.",
      );
    }
  }
  return (
    <section
      className="evidence-card log-evidence"
      aria-labelledby="logs-heading"
    >
      <header>
        <h2 id="logs-heading">Matching logs</h2>
        <strong>{confidence}</strong>
      </header>
      <p>{locator.explanation}</p>
      {locator.query === null ? (
        <p>No server-log query is expected for this occurrence.</p>
      ) : (
        <>
          <div className="log-interval">
            <TimeValue value={locator.from} precise /> –{" "}
            <TimeValue value={locator.to} precise />
          </div>
          <pre className="log-query">
            <code>{locator.query}</code>
          </pre>
        </>
      )}
      <div className="inline-actions">
        {locator.query !== null ? (
          <Action intent="secondary" type="button" onClick={() => void copy()}>
            <Icon name="copy" size={16} /> Copy query
          </Action>
        ) : null}
        {target ? (
          <a
            className="button"
            href={target.href}
            target="_blank"
            rel="noreferrer"
          >
            Open logs at {target.host} <Icon name="external" size={16} />
          </a>
        ) : null}
      </div>
      {feedback ? <p role="status">{feedback}</p> : null}
    </section>
  );
}
