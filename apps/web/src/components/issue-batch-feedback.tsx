import type { Ref } from "react";
import type { BatchAction, BatchOutcome } from "../batch-issues.js";

export interface IssueBatchFeedbackState {
  readonly action: BatchAction;
  readonly notifications?: boolean;
  readonly outcomes: readonly BatchOutcome[];
}

const DETAILS = {
  missing: "Issue no longer available",
  stale: "Issue changed before submission",
  rejected: "Action rejected",
  unknown: "Outcome not confirmed",
  "not-submitted": "Not submitted",
} as const;

const ACTION_LABEL = {
  resolve: "Resolve",
  reopen: "Reopen",
  delete: "Delete",
  enqueue: "Send to agent",
};

export function IssueBatchFeedback({
  feedback,
  progress,
  refreshFailed,
  onRefresh,
  summaryRef,
}: {
  readonly feedback: IssueBatchFeedbackState | null;
  readonly progress: string | null;
  readonly refreshFailed: boolean;
  readonly onRefresh: () => void;
  readonly summaryRef: Ref<HTMLDivElement>;
}) {
  const agent = feedback?.action === "enqueue";
  const attention =
    feedback?.outcomes.filter(
      (outcome) => agent || outcome.result in DETAILS,
    ) ?? [];
  const count = (result: BatchOutcome["result"]) =>
    feedback?.outcomes.filter((outcome) => outcome.result === result).length ??
    0;
  const summary =
    feedback === null
      ? ""
      : [
          `${String(count("confirmed"))} confirmed`,
          ...(count("skipped") > 0
            ? [
                agent
                  ? `${String(count("skipped"))} skipped`
                  : `${String(count("skipped"))} already ${feedback.action === "reopen" ? "open" : "resolved"}`,
              ]
            : []),
          ...(count("missing") > 0
            ? [`${String(count("missing"))} not found`]
            : []),
          ...(count("rejected") > 0
            ? [`${String(count("rejected"))} rejected`]
            : []),
          ...(count("stale") > 0 ? [String(count("stale")) + " stale"] : []),
          ...(count("unknown") > 0
            ? [`${String(count("unknown"))} unconfirmed`]
            : []),
          ...(count("not-submitted") > 0
            ? [`${String(count("not-submitted"))} not submitted`]
            : []),
        ].join(", ");
  return (
    <div
      className={
        progress === null && feedback === null && !refreshFailed
          ? undefined
          : "batch-feedback"
      }
    >
      <div role="status" tabIndex={-1} ref={summaryRef}>
        {feedback === null
          ? ""
          : `${ACTION_LABEL[feedback.action]}: ${summary}.`}
      </div>
      {feedback?.notifications && count("confirmed") > 0 && (
        <p>
          Confirmed tasks include a notification request. Check delivery in the
          agent queue.
        </p>
      )}
      {progress ? <p aria-live="off">{progress}</p> : null}
      {count("stale") > 0 ? (
        <p>
          {feedback?.notifications
            ? "Some approvals are out of date. Review the Gmail connection, select only stale items and request a new preview."
            : "Some issues changed. Review the refreshed issues before selecting them again."}
        </p>
      ) : null}
      {attention.length === 0 ? null : (
        <details>
          <summary>
            {agent ? "Agent queue results" : "Issues needing attention"} (
            {attention.length})
          </summary>
          <ul>
            {attention.map(({ target, result }) => (
              <li key={target.id}>
                {target.title} #{target.id}:{" "}
                {result === "confirmed"
                  ? feedback?.notifications
                    ? "Queued with notification requested"
                    : "Queued"
                  : result === "skipped"
                    ? target.status === "resolved"
                      ? "Already resolved"
                      : target.evidence
                        ? "Email preview unavailable. Task not queued."
                        : "Review the existing task in issue details"
                    : result === "stale" && feedback?.notifications
                      ? "Review the issue and notification approval"
                      : DETAILS[result]}
              </li>
            ))}
          </ul>
        </details>
      )}
      {count("unknown") > 0 ? (
        <p>
          Unconfirmed changes might already have been applied. Check the
          refreshed issues before selecting them again.
        </p>
      ) : null}
      {!refreshFailed ? null : (
        <div role="alert">
          <p>
            Current issues could not be refreshed.{" "}
            {feedback === null
              ? "Batch actions remain disabled until you refresh."
              : "The reported write outcomes have not changed."}
          </p>
          <button type="button" className="button" onClick={onRefresh}>
            Retry refresh
          </button>
        </div>
      )}
    </div>
  );
}
