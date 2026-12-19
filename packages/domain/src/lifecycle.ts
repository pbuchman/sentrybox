export interface UnresolvedIssueSnapshot {
  readonly status: "unresolved";
  readonly generation: number;
  readonly resolvedAt: null;
}

export interface ResolvedIssueSnapshot {
  readonly status: "resolved";
  readonly generation: number;
  readonly resolvedAt: string;
}

export type IssueSnapshot = UnresolvedIssueSnapshot | ResolvedIssueSnapshot;
export type IssueStatus = IssueSnapshot["status"];

export type OccurrenceDecision =
  | {
      readonly outcome: "repeated";
      readonly next: UnresolvedIssueSnapshot;
      readonly outbox: null;
    }
  | {
      readonly outcome: "created" | "regressed";
      readonly next: UnresolvedIssueSnapshot;
      readonly outbox: "record-transition";
    };

export interface ResolveDecision {
  readonly outcome: "resolved";
  readonly next: IssueSnapshot;
}

export interface ManualReopenDecision {
  readonly outcome: "manually_reopened";
  readonly next: IssueSnapshot;
}

export interface DeleteDecision {
  readonly outcome: "deleted";
  readonly next: null;
}

export function decideOccurrence(
  current: IssueSnapshot | null,
): OccurrenceDecision {
  if (current === null) {
    return {
      outcome: "created",
      next: { status: "unresolved", generation: 1, resolvedAt: null },
      outbox: "record-transition",
    };
  }
  assertValidGeneration(current);
  if (current.status === "unresolved") {
    return { outcome: "repeated", next: current, outbox: null };
  }
  if (current.generation === Number.MAX_SAFE_INTEGER) {
    throw new RangeError(
      "issue generation cannot exceed Number.MAX_SAFE_INTEGER",
    );
  }
  return {
    outcome: "regressed",
    next: {
      status: "unresolved",
      generation: current.generation + 1,
      resolvedAt: null,
    },
    outbox: "record-transition",
  };
}

export function decideResolve(
  current: UnresolvedIssueSnapshot,
  resolvedAt: string,
): ResolveDecision {
  assertValidGeneration(current);
  return {
    outcome: "resolved",
    next: { status: "resolved", generation: current.generation, resolvedAt },
  };
}

export function decideManualReopen(
  current: ResolvedIssueSnapshot,
): ManualReopenDecision {
  assertValidGeneration(current);
  return {
    outcome: "manually_reopened",
    next: {
      status: "unresolved",
      generation: current.generation,
      resolvedAt: null,
    },
  };
}

export function decideDelete(current: IssueSnapshot): DeleteDecision {
  assertValidGeneration(current);
  return { outcome: "deleted", next: null };
}

function assertValidGeneration(current: IssueSnapshot): void {
  if (!Number.isSafeInteger(current.generation) || current.generation < 1) {
    throw new RangeError("issue generation must be a positive safe integer");
  }
}
