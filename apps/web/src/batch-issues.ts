import type { Decision } from "./api/dotmail.js";
import { validValidator, type OperatorRow } from "./api/operator-contract.js";
import { ApiRequestError } from "./api/client.js";
import type { AgentStatus } from "./api/agent-queue.js";
import type {
  IssueMutation,
  IssueMutationResult,
  IssueStatus,
  OperatorApi,
  Project,
  IssueDetail,
  IssueListItem,
} from "./api/client.js";

export interface BatchTarget {
  readonly id: number;
  readonly projectSlug: string;
  readonly validator: string;
  readonly title: string;
  readonly status: IssueStatus;
  readonly evidence?: {
    readonly eventId: string;
    readonly generation: number;
    readonly environment: string;
  };
}

export type BatchAction = IssueMutation | "enqueue";

export function activeAgentTask(status?: AgentStatus | null) {
  return (
    status === "queued" || status === "in_progress" || status === "blocked"
  );
}

export const agentResolutionNotice =
  "Resolving cancels active agent tasks. Work already started outside SentryBox may continue.";

// Terminal tasks require an explicit new decision with the prior task ID
// from the detail view. A list snapshot alone cannot authorize a resend.
export function canEnqueue(row: OperatorRow) {
  return (
    row.status === "unresolved" &&
    row.agentStatus == null &&
    !!row.matchingEventId
  );
}

export function agentTarget(row: OperatorRow): BatchTarget {
  const target = issueTarget(row, row.validator);
  if (!canEnqueue(row)) return target;
  return {
    ...target,
    evidence: {
      eventId: row.matchingEventId,
      generation: row.generation,
      environment: row.source.environment,
    },
  };
}

export function issueTarget(
  issue: Pick<IssueListItem, "project" | "id" | "title" | "status">,
  validator: string,
): BatchTarget {
  return {
    id: issue.id,
    projectSlug: issue.project.slug,
    title: issue.title,
    status: issue.status,
    validator,
  };
}

export function sameGroup(before: IssueDetail, after: IssueDetail) {
  return (
    before.id === after.id &&
    before.project.id === after.project.id &&
    before.project.slug === after.project.slug &&
    before.generation === after.generation &&
    before.updatedAt === after.updatedAt &&
    before.createdAt === after.createdAt &&
    before.status === after.status &&
    before.occurrenceCount === after.occurrenceCount
  );
}

// Recheck authority at the gesture, even in the interval between catalogue polls.
// Only reads take this cancellation signal. Already started writes must drain.
export async function currentOwner(
  api: OperatorApi,
  project: Project,
  scope: AbortSignal,
): Promise<boolean> {
  try {
    const signal = AbortSignal.any([scope, AbortSignal.timeout(4000)]);
    const { items } = await api.listProjects(signal);
    return (
      !signal.aborted &&
      items.some(
        (item) =>
          item.id === project.id && item.slug === project.slug && item.enabled,
      )
    );
  } catch {
    return false;
  }
}

export interface BatchOutcome {
  readonly target: BatchTarget;
  readonly result: IssueMutationResult | "skipped" | "not-submitted";
}

const MAX_IN_FLIGHT = 3;

type BatchApi = Pick<OperatorApi, "mutateIssue" | "changeAgentTask">;

async function enqueue(
  api: BatchApi,
  target: BatchTarget,
  approvals?: ReadonlyMap<number, Decision>,
): Promise<BatchOutcome["result"]> {
  const { evidence } = target;
  if (target.status !== "unresolved" || !evidence) return "skipped";
  if (!api.changeAgentTask) return "not-submitted";
  const notifyDjango = approvals?.get(target.id);
  if (approvals && !notifyDjango) return "skipped";
  try {
    const receipt = await api.changeAgentTask(target.id, target.validator, {
      action: "enqueue",
      eventId: evidence.eventId,
      ...(notifyDjango && { notifyDjango }),
    });
    return receipt.issueId === target.id &&
      receipt.project === target.projectSlug &&
      receipt.generation === evidence.generation &&
      receipt.environment === evidence.environment &&
      receipt.eventId === evidence.eventId &&
      receipt.status === "queued"
      ? "confirmed"
      : "unknown";
  } catch (error) {
    if (error instanceof ApiRequestError) {
      if (error.status === 404) return "missing";
      if (error.status === 409 || error.status === 412) return "stale";
      if (error.status >= 400 && error.status < 500) return "rejected";
    }
    return "unknown";
  }
}

export async function runIssueBatch(
  api: BatchApi,
  action: BatchAction,
  submittedTargets: readonly BatchTarget[],
  canSubmit: () => boolean,
  onProgress?: (completed: number) => void,
  approvals?: ReadonlyMap<number, Decision>,
): Promise<readonly BatchOutcome[]> {
  const conditions = new Map(
    submittedTargets.map((target) => [target.id, { ...target }]),
  );
  const targets = Array.from(conditions.values());
  if (
    submittedTargets.some((target) => {
      const current = conditions.get(target.id);
      return (
        !target.projectSlug ||
        target.projectSlug !== targets[0]?.projectSlug ||
        !validValidator(target.validator) ||
        current?.validator !== target.validator ||
        (action === "enqueue" &&
          (current.status !== target.status ||
            current.evidence?.eventId !== target.evidence?.eventId ||
            current.evidence?.generation !== target.evidence?.generation ||
            current.evidence?.environment !== target.evidence?.environment))
      );
    })
  ) {
    return targets.map((target) => ({
      target,
      result: "not-submitted" as const,
    }));
  }
  const outcomes: BatchOutcome[] = [];
  let next = 0;
  let completed = 0;
  async function worker(): Promise<void> {
    for (;;) {
      const index = next++;
      const target = targets[index];
      if (target === undefined) return;
      let result: BatchOutcome["result"];
      if (!canSubmit()) result = "not-submitted";
      else if (action === "enqueue")
        result = await enqueue(api, target, approvals);
      else if (
        (action === "resolve" && target.status === "resolved") ||
        (action === "reopen" && target.status === "unresolved")
      )
        result = "skipped";
      else {
        try {
          result = await api.mutateIssue(action, target.id, target.validator);
        } catch {
          result = "unknown";
        }
      }
      outcomes[index] = { target, result };
      completed += 1;
      onProgress?.(completed);
    }
  }
  await Promise.all(
    Array.from({ length: Math.min(MAX_IN_FLIGHT, targets.length) }, worker),
  );
  return outcomes;
}
