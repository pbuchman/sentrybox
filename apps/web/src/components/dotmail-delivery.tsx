import { useEffect, useState } from "react";
import type { AgentTask } from "../api/agent-queue.js";
import { DotmailError, type Delivery, type Decision } from "../api/dotmail.js";
import {
  useActiveMail,
  useDotmail,
  type MailOwner,
} from "./dotmail-context.js";
import { MailReview, mailProblem, staleApproval } from "./dotmail-review.js";

const labels: Record<Delivery["status"], string> = {
  pending: "Pending",
  sending: "Sending",
  unknown: "Delivery unknown",
  accepted: "Gmail accepted",
  held: "On hold",
  rejected: "Action required",
};
const reasons: Record<string, string> = {
  task_changed: "Task changed.",
  issue_unavailable: "Issue unavailable.",
  evidence_missing: "Original event unavailable.",
  unsafe_content:
    "Check the occurrence and instructions for sensitive content.",
  binding_changed: "Gmail settings changed.",
  preview_changed: "Approved content changed.",
  changed: "Task or settings changed.",
  interrupted: "Sending was interrupted.",
  rate_limited: "Gmail rate limit reached.",
  grant_lost: "Reconnect Gmail.",
  grant_store_unavailable: "Check protected Gmail storage.",
  api_disabled: "Gmail API disabled.",
  access_denied: "Check Gmail access.",
  unavailable: "Gmail unavailable.",
  refused: "Gmail refused the email.",
  uncertain: "No confirmed response.",
  attempt_spent: "A previous attempt may have completed.",
};
interface Props {
  task: AgentTask;
  background?: boolean;
  validator?: string;
  disabled?: boolean;
  onSending?: (sending: boolean) => void;
}
export function TaskDelivery(props: Props) {
  const settings = useDotmail();
  const owner = settings?.owner;
  const [stale, setStale] = useState(false);
  if (!owner) return null;
  if (stale)
    return (
      <div className="dotmail">
        <div role="alert">{staleApproval}</div>
        <button
          className="button sb-quiet"
          type="button"
          disabled={settings.busy}
          onClick={() => setStale(false)}
        >
          Check delivery
        </button>
      </div>
    );
  const { task } = props;
  return (
    <DeliveryView
      key={[
        task.id,
        task.revision,
        task.status,
        owner.connection.bindingVersion,
      ].join("-")}
      onStale={() => {
        setStale(true);
        settings.refresh();
      }}
      owner={owner}
      {...props}
    />
  );
}

function DeliveryView({
  owner,
  task,
  background,
  validator,
  disabled,
  onSending,
  onStale,
}: Props & { owner: MailOwner; onStale: () => void }) {
  const active = useActiveMail();
  const [delivery, setDelivery] = useState<Delivery | null>();
  const [refresh, setRefresh] = useState(0);
  const [problem, setProblem] = useState("");
  const [sending, setSending] = useState(false);
  const { api, connection } = owner;
  useEffect(() => {
    const request = new AbortController();
    const priority = background && refresh === 0 ? "background" : "interactive";
    void api.delivery(task.id, request.signal, priority).then(
      (result) => {
        if (!request.signal.aborted) setDelivery(result);
      },
      () => {
        if (!request.signal.aborted)
          setProblem(
            "Could not check delivery. Refresh the task or check your Gmail connection.",
          );
      },
    );
    return () => request.abort();
  }, [api, task.id, refresh, background]);
  const same =
    delivery?.revision === task.revision &&
    delivery.bindingVersion === connection.bindingVersion;
  const maySend =
    active &&
    validator &&
    task.status === "queued" &&
    task.evidenceAvailable &&
    delivery !== undefined &&
    delivery?.status !== "pending" &&
    delivery?.status !== "sending" &&
    !(same && delivery?.status === "accepted");
  async function send(decision: Decision) {
    if (!maySend || !validator || sending || disabled) return;
    setSending(true);
    setDelivery(undefined);
    onSending?.(true);
    try {
      setDelivery(
        await api.send(
          task.id,
          task.revision,
          validator,
          decision,
          same && delivery ? delivery : undefined,
        ),
      );
    } catch (error) {
      if (error instanceof DotmailError && [409, 412].includes(error.status)) {
        onStale();
        return;
      }
      setProblem(
        error instanceof DotmailError && error.status === 403
          ? mailProblem(error)
          : "Notification unconfirmed. Check delivery, Gmail and Dotmail before trying again.",
      );
    } finally {
      setSending(false);
      onSending?.(false);
    }
  }
  return (
    <div className="dotmail">
      {problem ? (
        <div role="alert">{problem}</div>
      ) : delivery === undefined ? (
        <div role="status">
          {sending ? "Saving notification…" : "Checking delivery…"}
        </div>
      ) : (
        <div role="status">
          <div>
            Django ·{" "}
            <strong>{delivery ? labels[delivery.status] : "Queue only"}</strong>
            {delivery && (
              <>
                {" "}
                · Task #{task.id} · Revision {delivery.revision} · Attempt{" "}
                {delivery.attempt}
              </>
            )}
          </div>
          {delivery && (
            <div className="agent-meta">
              {delivery.revision !== task.revision && (
                <strong>
                  This delivery covers a different task revision.{" "}
                </strong>
              )}
              {delivery.bindingVersion !== connection.bindingVersion &&
                "Earlier Gmail settings. "}
              {delivery.reason && reasons[delivery.reason]}{" "}
              {delivery.status === "unknown" &&
                "Check Gmail and Dotmail before sending again. A new email may be a duplicate."}
              {delivery.status === "accepted" && delivery.sentAt && (
                <>
                  <time dateTime={delivery.sentAt}>
                    {new Date(delivery.sentAt).toLocaleString()}
                  </time>{" "}
                  · Receipt by Django is unconfirmed.
                </>
              )}
              {delivery.status === "pending" && delivery.nextAttemptAt && (
                <>
                  Next attempt from{" "}
                  <time dateTime={delivery.nextAttemptAt}>
                    {new Date(delivery.nextAttemptAt).toLocaleString()}
                  </time>
                  .
                </>
              )}
            </div>
          )}
        </div>
      )}
      {(problem || delivery !== undefined) && (
        <button
          type="button"
          className="button sb-quiet"
          onClick={() => {
            setDelivery(undefined);
            setProblem("");
            setRefresh((value) => value + 1);
          }}
        >
          Check delivery
        </button>
      )}
      {maySend && validator && (
        <MailReview
          owner={owner}
          existing
          disabled={!!disabled}
          items={[
            {
              issueId: task.issueId,
              task,
              previous: delivery,
              validator,
              target: { taskId: task.id, revision: task.revision },
            },
          ]}
          onConfirm={(choices) => void send(choices.get(task.issueId)!)}
        />
      )}
    </div>
  );
}
