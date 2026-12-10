import type {
  IssueMutation,
  IssueMutationResult,
  IssueStatus,
  OperatorApi,
} from "./api/client.js";

export interface BatchTarget {
  readonly id: number;
  readonly title: string;
  readonly status: IssueStatus;
}

export interface BatchOutcome {
  readonly target: BatchTarget;
  readonly result: IssueMutationResult | "skipped" | "not-submitted";
}

const MAX_IN_FLIGHT = 3;

export async function runIssueBatch(
  api: Pick<OperatorApi, "mutateIssue">,
  action: IssueMutation,
  submittedTargets: readonly BatchTarget[],
  canSubmit: () => boolean,
  onProgress?: (completed: number) => void,
): Promise<readonly BatchOutcome[]> {
  const targets = Array.from(
    new Map(
      submittedTargets.map((target) => [target.id, { ...target }]),
    ).values(),
  );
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
      else if (action === "resolve" && target.status === "resolved")
        result = "skipped";
      else {
        try {
          result = await api.mutateIssue(action, target.id);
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
