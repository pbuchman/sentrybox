import { ApiRequestError } from "../api/client.js";
import { TaskDelivery } from "./dotmail-delivery.js";
import { useActiveMail, useDotmail } from "./dotmail-context.js";
import { EnqueueMail, staleApproval } from "./dotmail-review.js";
import type { Decision } from "../api/dotmail.js";
import {
  useEffect,
  useEffectEvent,
  useLayoutEffect,
  useRef,
  useState,
} from "react";
import type {
  AgentAction,
  AgentApi,
  AgentQueueItem,
  AgentQueuePage,
  AgentStatus,
  AgentTask,
} from "../api/agent-queue.js";
import { validValidator } from "../api/operator-contract.js";
import "./agent-queue.css";

const labels: Record<AgentStatus, string> = {
  queued: "Queued",
  in_progress: "In progress",
  blocked: "Blocked",
  deployed: "Deployed",
  cancelled: "Cancelled",
};

export function AgentBadge({
  status,
}: {
  status?: AgentStatus | null | undefined;
}) {
  return status ? (
    <span className="agent-badge" data-status={status}>
      Agent · {labels[status]}
    </span>
  ) : null;
}

function Timestamp({ value }: { value: string }) {
  return (
    <time dateTime={value} title={value}>
      {value.slice(0, 19).replace("T", " ")} UTC
    </time>
  );
}

function TaskDetails({ task }: { task: AgentTask }) {
  return (
    <>
      <div className="agent-meta">
        Current revision {task.revision} · Sent by <bdi>{task.requestedBy}</bdi>{" "}
        · <Timestamp value={task.requestedAt} />
        {task.updatedAt.slice(0, 19) !== task.requestedAt.slice(0, 19) && (
          <>
            {" "}
            · Updated <Timestamp value={task.updatedAt} />
          </>
        )}
        {task.leaseUntil && (
          <>
            {" "}
            · Claim expires <Timestamp value={task.leaseUntil} />
          </>
        )}
      </div>
      <div className="agent-meta">
        Sent event <code>{task.eventId}</code>
        {!task.evidenceAvailable && (
          <strong> · Occurrence no longer retained</strong>
        )}
      </div>
      {task.instructions && (
        <div className="agent-note">
          <b>Instructions</b> · <bdi>{task.instructions}</bdi>
        </div>
      )}
      {task.message && (
        <div className="agent-note">
          <b>Status note</b> · <bdi>{task.message}</bdi>
        </div>
      )}
    </>
  );
}

export function staleNotification(action: AgentAction, error: unknown) {
  return (
    action.action === "enqueue" &&
    !!action.notifyDjango &&
    error instanceof ApiRequestError &&
    (error.status === 409 || error.status === 412)
  );
}

interface ControlsProps {
  api: Partial<AgentApi>;
  issueId: number;
  eventId: string | null;
  validator: string;
  task: AgentTask | null;
  open: boolean;
  canChange: boolean;
  /** Pass the verified issue or row so a fresh read can unlock an uncertain write. */
  readToken?: object;
  /** Lists can replace a row entirely when a conflicting edit is refreshed. */
  onNotification?: (issueId: number) => void;
  onQueueError?: ((issueId: number, stale: boolean) => void) | undefined;
  refresh(): void;
}

export function AgentControls(props: ControlsProps) {
  const { issueId, eventId, task, open, api } = props;
  if (!task && (!open || !api.changeAgentTask)) return null;
  // Never apply an unfinished edit or cancellation to a different target.
  const key = JSON.stringify([
    issueId,
    eventId,
    task?.id,
    task?.revision,
    task?.status,
    props.validator,
  ]);
  return <TaskActions key={key} {...props} />;
}

function TaskActions({
  api,
  issueId,
  eventId,
  validator,
  task,
  open,
  canChange,
  readToken,
  onNotification,
  onQueueError,
  refresh,
}: ControlsProps) {
  const mail = useActiveMail();
  const settings = useDotmail();
  const [sendingMail, setSendingMail] = useState(false);
  const [editing, setEditing] = useState(false);
  const [confirming, setConfirming] = useState(false);
  const [result, setResult] = useState<
    | "idle"
    | "saving"
    | "saved"
    | { failedAt: object | undefined; stale: boolean }
  >("idle");
  // A read completed while the write was in flight cannot verify its outcome.
  const latestRead = useRef(readToken);
  useLayoutEffect(() => {
    latestRead.current = readToken;
  }, [readToken]);
  const active =
    task && task.status !== "cancelled" && task.status !== "deployed"
      ? task
      : null;
  const [draft, setDraft] = useState(active?.instructions ?? "");
  const instructions = draft.trim();
  const disabled =
    !canChange ||
    sendingMail ||
    (task !== null && (!task.issueAvailable || task.issueId !== issueId)) ||
    !validValidator(validator) ||
    result === "saving" ||
    result === "saved" ||
    (typeof result === "object" && readToken === result.failedAt);
  const target = active && { taskId: active.id, revision: active.revision };

  async function send(action: AgentAction) {
    if (disabled || !api.changeAgentTask) return;
    setResult("saving");
    setConfirming(false);
    try {
      await api.changeAgentTask(issueId, validator, action);
      setEditing(false);
      setResult("saved");
      if (action.action === "enqueue" && action.notifyDjango)
        onNotification?.(issueId);
    } catch (error) {
      const stale = staleNotification(action, error);
      setResult({ failedAt: latestRead.current, stale });
      if (stale) settings?.refresh();
      onQueueError?.(issueId, stale);
    }
    refresh();
  }

  function enqueue(decision?: Decision) {
    if (eventId)
      void send({
        action: "enqueue",
        eventId,
        ...(instructions && { instructions }),
        ...(task && { previousTaskId: task.id }),
        ...(decision && { notifyDjango: decision }),
      });
  }

  return (
    <section
      className="agent-controls"
      aria-label="Agent request"
      onClickCapture={(event) => {
        if (event.detail > 1 && (event.target as Element).closest("button"))
          event.stopPropagation();
      }}
      onKeyDown={(event) => {
        if (
          event.repeat &&
          event.target instanceof HTMLButtonElement &&
          (event.key === "Enter" || event.key === " ")
        )
          event.preventDefault();
      }}
    >
      {task && (
        <>
          <div className="agent-row">
            <AgentBadge status={task.status} />
            <span>
              Task #{task.id} · {task.project} · {task.environment} · Generation{" "}
              {task.generation}
            </span>
          </div>
          <TaskDetails task={task} />
          <TaskDelivery
            task={task}
            disabled={disabled}
            onSending={setSendingMail}
            {...(api.changeAgentTask &&
              open &&
              !editing &&
              !confirming && { validator })}
          />
          {active && eventId && eventId !== active.eventId && (
            <div className="agent-meta">
              Viewing a different event <code>{eventId}</code>
            </div>
          )}
        </>
      )}
      {open && api.changeAgentTask && (
        <>
          {!active && (
            <div className="agent-meta">
              {eventId ? (
                <>
                  Selected event <code>{eventId}</code>
                </>
              ) : (
                "Select a retained occurrence to send this issue."
              )}
            </div>
          )}
          {editing && (
            <label>
              Instructions for the agent
              <textarea
                autoFocus
                rows={3}
                maxLength={2000}
                value={draft}
                disabled={disabled}
                onChange={(event) => setDraft(event.currentTarget.value)}
              />
              <span className="agent-meta" aria-hidden="true">
                {draft.length} / 2000
              </span>
            </label>
          )}
          {!active && mail && eventId && (
            <EnqueueMail
              key={mail.connection.bindingVersion}
              owner={mail}
              disabled={disabled}
              instructions={instructions}
              items={[
                {
                  issueId,
                  validator,
                  task,
                  target: {
                    issueId,
                    eventId,
                    ...(instructions && { instructions }),
                  },
                },
              ]}
              onSubmit={(choices) => enqueue(choices?.get(issueId))}
            />
          )}
          {confirming && (
            <div role="alert">
              Removing this task prevents further updates. Work already started
              outside SentryBox may continue.
            </div>
          )}
          <div className="agent-row">
            {!active && (!mail || !eventId) && (
              <button
                type="button"
                className="button button-primary"
                disabled={disabled || !eventId}
                onClick={() => enqueue()}
              >
                Send to agent
              </button>
            )}
            {active?.status === "blocked" && target && !editing && (
              <button
                type="button"
                className="button button-primary"
                disabled={disabled}
                onClick={() => void send({ action: "retry", ...target })}
              >
                Retry
              </button>
            )}
            {editing && target && (
              <button
                type="button"
                className="button button-primary"
                disabled={
                  disabled || instructions === (active?.instructions ?? "")
                }
                onClick={() =>
                  void send({ action: "edit", ...target, instructions })
                }
              >
                Save instructions
              </button>
            )}
            {active?.status !== "in_progress" && (
              <button
                type="button"
                className="button sb-quiet"
                disabled={disabled || (!active && !eventId)}
                onClick={() => {
                  setDraft(active?.instructions ?? "");
                  setEditing(!editing);
                }}
              >
                {editing
                  ? "Discard changes"
                  : active
                    ? "Edit instructions"
                    : "Add instructions"}
              </button>
            )}
            {target && !editing && (
              <button
                type="button"
                className="button sb-quiet"
                disabled={disabled}
                onClick={() => {
                  if (active?.status === "in_progress" && !confirming)
                    setConfirming(true);
                  else void send({ action: "cancel", ...target });
                }}
              >
                {confirming ? "Confirm removal" : "Remove from queue"}
              </button>
            )}
            {confirming && (
              <button
                type="button"
                className="button sb-quiet"
                onClick={() => setConfirming(false)}
              >
                Keep task
              </button>
            )}
          </div>
        </>
      )}
      {result === "saving" && <div role="status">Saving…</div>}
      {result === "saved" && <div role="status">Queue change confirmed.</div>}
      {typeof result === "object" && !onQueueError && (
        <div role="alert">
          {result.stale
            ? staleApproval
            : "Queue change unconfirmed. Check the current task before trying again."}
        </div>
      )}
    </section>
  );
}

type StatusFilter = AgentStatus | "";
interface QueueProps {
  api: Partial<AgentApi>;
  scope: URLSearchParams;
  online?: boolean;
  refreshKey?: number;
  initialAfter?: number;
  initialStatus?: StatusFilter;
  headingRef?(el: HTMLHeadingElement | null): void;
  onOpen(item: AgentQueueItem): void;
  onClose?(): void;
  onLoaded?(): void;
  onPageChange?(status: StatusFilter, after: number): void;
}

export function AgentQueueView(props: QueueProps) {
  return <ScopedQueue key={props.scope.toString()} {...props} />;
}

function ScopedQueue({
  api,
  scope,
  online = true,
  refreshKey,
  initialAfter = 0,
  initialStatus = "",
  headingRef,
  onOpen,
  onClose,
  onLoaded,
  onPageChange,
}: QueueProps) {
  const [status, setStatus] = useState(initialStatus);
  const [after, setAfter] = useState(initialAfter);
  const [refresh, setRefresh] = useState(0);
  const [page, setPage] = useState<AgentQueuePage | null>(null);
  const [failed, setFailed] = useState(false);
  const projects = scope.getAll("project");
  const environments = scope.getAll("environment");
  const params = new URLSearchParams();
  for (const project of projects) params.append("project", project);
  if (scope.get("scope") === "all") params.set("scope", "all");
  else if (projects.length > 1) params.set("scope", "set");
  for (const environment of environments)
    params.append("environment", environment);
  if (status) params.set("status", status);
  if (after > 0) params.set("after", String(after));
  const query = params.toString();
  const hasScope = projects.length > 0 || params.has("scope");
  const loaded = useEffectEvent(() => onLoaded?.());

  useEffect(() => {
    if (!online || !hasScope || !api.agentQueue) return;
    const request = new AbortController();
    const { signal } = request;
    setPage(null);
    setFailed(false);
    void api.agentQueue(new URLSearchParams(query), signal).then(
      (result) => {
        if (!signal.aborted) setPage(result);
      },
      () => {
        if (!signal.aborted) setFailed(true);
      },
    );
    return () => request.abort();
  }, [api, query, refresh, refreshKey, online, hasScope]);

  useEffect(() => {
    if (page) loaded();
  }, [page]);

  function navigate(filter: StatusFilter, cursor: number) {
    setStatus(filter);
    setAfter(cursor);
    onPageChange?.(filter, cursor);
  }

  return (
    <section className="agent-queue">
      <div className="agent-row">
        {onClose && (
          <button type="button" className="button sb-quiet" onClick={onClose}>
            Back
          </button>
        )}
        <h1 ref={headingRef} tabIndex={-1}>
          Agent queue
        </h1>
        <label>
          Status{" "}
          <select
            value={status}
            onChange={(event) =>
              navigate(event.currentTarget.value as StatusFilter, 0)
            }
          >
            <option value="">All statuses</option>
            {Object.entries(labels).map(([key, label]) => (
              <option key={key} value={key}>
                {label}
              </option>
            ))}
          </select>
        </label>
        <button
          type="button"
          className="button sb-quiet"
          disabled={
            !online || !api.agentQueue || !hasScope || (!page && !failed)
          }
          onClick={() => setRefresh(refresh + 1)}
        >
          Refresh
        </button>
      </div>
      {hasScope && (
        <div className="agent-meta">
          {projects.length ? projects.join(", ") : "All projects"}
          {" · "}
          {environments.length ? environments.join(", ") : "All environments"}
          {" · "}Oldest first
        </div>
      )}
      {!online ? (
        <div role="status">Reconnect to view the agent queue.</div>
      ) : !hasScope ? (
        <div role="status">Choose a project to view the agent queue.</div>
      ) : !api.agentQueue || failed ? (
        <div role="alert">Could not load the agent queue.</div>
      ) : !page ? (
        <div role="status">Loading agent queue…</div>
      ) : page.items.length === 0 ? (
        <div role="status">No agent tasks match this selection.</div>
      ) : (
        <ol className="agent-list" aria-label="Agent tasks">
          {page.items.map((item) => (
            <li key={item.id}>
              <div className="agent-row">
                <AgentBadge status={item.status} />
                <span>
                  Task #{item.id} · {item.project} · {item.environment}
                </span>
                <span className="agent-meta">
                  Issue #{item.issueId} · Generation {item.generation}
                </span>
                {item.issueAvailable && (
                  <span className="agent-meta">
                    {item.occurrenceCount}{" "}
                    {item.occurrenceCount === 1 ? "occurrence" : "occurrences"}
                  </span>
                )}
              </div>
              <h2>
                {item.issueAvailable
                  ? item.title || "Untitled issue"
                  : "Issue no longer retained"}
              </h2>
              <TaskDetails task={item} />
              <TaskDelivery task={item} background />
              <button
                type="button"
                className="button sb-quiet"
                disabled={!item.issueAvailable}
                onClick={() => onOpen(item)}
              >
                {item.evidenceAvailable
                  ? "Open occurrence for issue"
                  : "Open issue"}{" "}
                #{item.issueId}
              </button>
            </li>
          ))}
        </ol>
      )}
      <div className="agent-row">
        {after > 0 && (
          <button
            type="button"
            className="button sb-quiet"
            onClick={() => navigate(status, 0)}
          >
            First page
          </button>
        )}
        {online && page?.nextAfter && (
          <button
            type="button"
            className="button sb-quiet"
            onClick={() => navigate(status, page.nextAfter!)}
          >
            Next page
          </button>
        )}
      </div>
    </section>
  );
}
