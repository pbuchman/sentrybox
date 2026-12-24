import { useLayoutEffect, useRef, useState } from "react";
import type { AgentTask } from "../api/agent-queue.js";
import {
  DotmailError,
  type Decision,
  type Delivery,
  type Preview,
  type PreviewTarget,
} from "../api/dotmail.js";
import { useDotmail, type MailOwner } from "./dotmail-context.js";
import "./dotmail.css";

export interface ReviewItem {
  issueId: number;
  validator: string;
  target: PreviewTarget | null;
  task?: AgentTask | null;
  previous?: Delivery | null;
}
export type Approvals = ReadonlyMap<number, Decision>;
type Result =
  | { issueId: number; problem: string; stale?: boolean }
  | { issueId: number; preview: Preview; duplicate: boolean; expires: number };

export const staleApproval =
  "This approval is out of date. Review the issue and Gmail connection, then request a new preview.";

export function mailProblem(error: unknown) {
  if (error instanceof DotmailError) {
    switch (error.code) {
      case "unsafe_content":
        return "Check the occurrence and instructions for sensitive or unsupported text.";
      case "issue_unavailable":
        return "This issue or project is no longer active.";
      case "evidence_missing":
        return "The original occurrence is unavailable.";
      case "task_changed":
        return "Refresh the queued task and request a new preview.";
    }
    if (error.status === 429)
      return "Too many previews. Wait and request a new preview.";
    if (error.status === 409 || error.status === 412) return staleApproval;
    if (error.status === 403) return "Check your account and Gmail connection.";
  }
  return "Could not verify this email. Refresh before trying again.";
}
async function reviewItem(
  { api, connection }: MailOwner,
  item: ReviewItem,
  signal: AbortSignal,
): Promise<Result> {
  const { issueId, target, validator, task, previous } = item;
  if (!target) return { issueId, problem: "Already resolved or assigned." };
  try {
    // Measure the server's validity interval without trusting the device clock.
    const start = performance.now();
    const preview = await api.preview(
      connection.bindingVersion,
      target,
      validator,
      signal,
    );
    let duplicate = false;
    if (task) {
      // Check after preview creation. The server binds an existing-task
      // preview to that exact attempt and rejects any later change.
      const last = await api.delivery(task.id, signal);
      if ("taskId" in target) {
        const n = preview.notice;
        if (
          n.issueId !== issueId ||
          n.eventId !== task.eventId ||
          n.instructions !== task.instructions ||
          last?.deliveryId !== previous?.deliveryId ||
          last?.attempt !== previous?.attempt ||
          last?.status !== previous?.status
        )
          return {
            issueId,
            problem:
              "Task or delivery changed. Check delivery before a new preview.",
          };
      }
      // Only the latest result is exposed. Even a rejected or held delivery
      // may hide a previous acceptance or an attempt with unknown outcome.
      duplicate = last !== null;
    }
    const expires =
      start +
      Date.parse(preview.expiresAt) -
      Date.parse(preview.notice.previewedAt);
    return { issueId, preview, duplicate, expires };
  } catch (error) {
    return {
      issueId,
      problem: mailProblem(error),
      stale:
        error instanceof DotmailError &&
        (error.status === 412 || error.code === "conflict"),
    };
  }
}

function EmailPreview({ preview }: { preview: Preview }) {
  const n = preview.notice;
  return (
    <section
      className="mail-preview"
      aria-label={"Email preview for issue #" + String(n.issueId)}
    >
      <strong>
        <bdi>{n.projectName}</bdi> ({n.project}) · Issue #{n.issueId}
      </strong>
      <div>
        Generation {n.generation} · <bdi>{n.environment}</bdi>
        {n.release && (
          <>
            {" "}
            · Release <bdi>{n.release}</bdi>
          </>
        )}
      </div>
      {n.taskId && (
        <div>
          Task #{n.taskId} · Revision {n.revision}
        </div>
      )}
      <div>
        Event <code>{n.eventId}</code> ·{" "}
        <time dateTime={n.occurredAt}>
          {new Date(n.occurredAt).toLocaleString()}
        </time>
      </div>
      <div>
        {n.occurrenceCount}{" "}
        {n.occurrenceCount === 1 ? "occurrence" : "occurrences"} at preview time
      </div>
      <div className="agent-note">
        <b>Diagnostic data</b>
        {n.exceptionType && (
          <>
            {" "}
            · <bdi>{n.exceptionType}</bdi>
          </>
        )}
        <br />
        <bdi>{n.description}</bdi>
      </div>
      <div className="agent-note">
        <b>Operator instructions</b>
        <br />
        <bdi>{n.instructions ?? "No additional instructions"}</bdi>
      </div>
      <div className="agent-meta">
        Includes a link to this task. Preview expires at{" "}
        <time dateTime={preview.expiresAt}>
          {new Date(preview.expiresAt).toLocaleTimeString()}
        </time>
        .
      </div>
    </section>
  );
}

export function MailReview({
  owner,
  items,
  disabled,
  onConfirm,
  existing = false,
}: {
  owner: MailOwner;
  items: readonly ReviewItem[];
  disabled: boolean;
  onConfirm: (decisions: Approvals) => void;
  existing?: boolean;
}) {
  const settings = useDotmail();
  const [results, setResults] = useState<Result[]>([]);
  const [expired, setExpired] = useState(false);
  const [busy, setBusy] = useState(false);
  const [checked, setChecked] = useState(false);
  const current = useRef<AbortController | null>(null);
  useLayoutEffect(() => () => current.current?.abort(), []);
  const approvals = new Map<number, Decision>();
  for (const result of results)
    if ("preview" in result)
      approvals.set(result.issueId, {
        bindingVersion: owner.connection.bindingVersion,
        previewId: result.preview.previewId,
      });
  const deadline = Math.min(
    ...results.map((r) => ("expires" in r ? r.expires : Infinity)),
  );
  useLayoutEffect(() => {
    if (!Number.isFinite(deadline)) return;
    if (deadline <= performance.now()) {
      setExpired(true);
      return;
    }
    const timer = window.setTimeout(
      () => setExpired(true),
      Math.min(300000, deadline - performance.now()),
    );
    return () => window.clearTimeout(timer);
  }, [deadline]);
  const duplicate = results.some((r) => "duplicate" in r && r.duplicate);
  async function review() {
    if (disabled || current.current) return;
    const request = new AbortController();
    current.current = request;
    setBusy(true);
    setChecked(false);
    setExpired(false);
    setResults([]);
    const next: Result[] = [];
    let index = 0;
    async function worker() {
      while (index < items.length && !request.signal.aborted) {
        const i = index++;
        next[i] = await reviewItem(owner, items[i]!, request.signal);
      }
    }
    await Promise.all(
      Array.from({ length: Math.min(3, items.length) }, worker),
    );
    if (!request.signal.aborted) {
      current.current = null;
      setResults(next);
      setBusy(false);
    }
  }
  const plural = items.length > 1;
  return (
    <div className="dotmail">
      <div>
        To <bdi>{owner.connection.recipient}</bdi>
      </div>
      {busy && (
        <div role="status">Preparing {plural ? "previews" : "preview"}…</div>
      )}
      {expired && (
        <div role="alert">
          Preview expired. Request a new preview before confirming.
        </div>
      )}
      {results.length > 0 && !expired && (
        <>
          <div role="status">
            {approvals.size} {approvals.size === 1 ? "email" : "emails"} ·{" "}
            {results.length - approvals.size} skipped
          </div>
          {results.map((r) =>
            "preview" in r ? (
              <EmailPreview key={r.issueId} preview={r.preview} />
            ) : (
              <div role="alert" key={r.issueId}>
                Issue #{r.issueId} skipped. {r.problem}
              </div>
            ),
          )}
          {results.some((result) => "stale" in result && result.stale) && (
            <button
              type="button"
              className="button sb-quiet"
              disabled={disabled}
              onClick={settings?.refresh}
            >
              Refresh connection
            </button>
          )}
          {duplicate && (
            <label>
              <input
                type="checkbox"
                checked={checked}
                disabled={disabled}
                onChange={(event) => setChecked(event.currentTarget.checked)}
              />
              I checked Gmail and Dotmail. Another email could be a duplicate.
            </label>
          )}
        </>
      )}
      <div className="agent-row">
        {approvals.size > 0 && !expired && (
          <button
            type="button"
            className="button button-primary"
            disabled={disabled || (duplicate && !checked)}
            onClick={(event) => {
              if (event.detail > 1 || current.current) return;
              if (performance.now() >= deadline) {
                setExpired(true);
                return;
              }
              setResults([]);
              onConfirm(approvals);
            }}
          >
            {existing ? "Confirm notification" : "Send to agent and notify"}
          </button>
        )}
        <button
          type="button"
          className="button sb-quiet"
          disabled={busy || disabled}
          onClick={() => void review()}
        >
          {results.length
            ? "New preview"
            : plural
              ? "Preview emails"
              : "Preview email"}
        </button>
      </div>
    </div>
  );
}

export function EnqueueMail({
  owner,
  items,
  disabled,
  onSubmit,
  instructions,
}: {
  owner: MailOwner;
  items: readonly ReviewItem[];
  disabled: boolean;
  onSubmit: (approvals?: Approvals) => void;
  instructions?: string;
}) {
  const [notify, setNotify] = useState(owner.connection.notifyByDefault);
  return (
    <div className="dotmail">
      <label>
        <input
          type="checkbox"
          checked={notify}
          disabled={disabled}
          onChange={(e) => setNotify(e.currentTarget.checked)}
        />
        Notify Django
      </label>
      {notify && (
        <MailReview
          key={instructions}
          owner={owner}
          items={items}
          disabled={disabled}
          onConfirm={onSubmit}
        />
      )}
      <button
        type="button"
        className={notify ? "button sb-quiet" : "button button-primary"}
        disabled={disabled}
        onClick={(event) => {
          if (event.detail < 2) onSubmit();
        }}
      >
        Queue only
      </button>
    </div>
  );
}
