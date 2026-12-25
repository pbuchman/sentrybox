import { validValidator } from "./api/operator-contract.js";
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
}
export type BatchAction = IssueMutation;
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

type BatchApi = Pick<OperatorApi, "mutateIssue">;
export async function runIssueBatch(
  api: BatchApi,
  action: BatchAction,
  submittedTargets: readonly BatchTarget[],
  canSubmit: () => boolean,
  onProgress?: (completed: number) => void,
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
        current?.validator !== target.validator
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
