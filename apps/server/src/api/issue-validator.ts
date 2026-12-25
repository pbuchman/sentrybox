import { createHash } from "node:crypto";
import type { ErrorHubDatabase } from "../storage/database.js";
import { badRequest, notFound, PrivateApiError } from "./query.js";

export interface ValidatorFacts {
  readonly projectId: number;
  readonly id: number;
  readonly generation: number;
  readonly status: "unresolved" | "resolved";
  readonly updatedAt: string;
  readonly occurrenceCount: number;
  readonly maxEventRowId: number;
}

export function validatorFromFacts(facts: ValidatorFacts): string {
  // Row identity catches a later insertion even if retention kept the count and last-seen time unchanged.
  const key = [
    facts.projectId,
    facts.id,
    facts.generation,
    facts.status,
    facts.updatedAt,
    facts.occurrenceCount,
    facts.maxEventRowId,
  ];
  return (
    '"' +
    createHash("sha256").update(JSON.stringify(key)).digest("base64url") +
    '"'
  );
}

export function issueValidator(
  db: ErrorHubDatabase,
  id: number,
): string | null {
  const row = db
    .prepare<[number], ValidatorFacts>(
      `SELECT i.id, i.project_id AS projectId, i.generation, i.status,
  i.updated_at AS updatedAt, i.occurrence_count AS occurrenceCount, MAX(e.id) AS maxEventRowId
 FROM issues i JOIN events e ON e.issue_id=i.id WHERE i.id=? GROUP BY i.id`,
    )
    .get(id);
  return row ? validatorFromFacts(row) : null;
}

export function checkIssueValidator(header: string): void {
  if (typeof header !== "string" || !/^"[A-Za-z0-9_-]{43}"$/u.test(header))
    throw badRequest("Expected a single strong issue validator");
}

export function withIssueMatch<T>(
  db: ErrorHubDatabase,
  id: number,
  header: string | undefined,
  change: () => T,
): T {
  if (header === undefined) return change();
  checkIssueValidator(header);
  return db
    .transaction(() => {
      const current = issueValidator(db, id);
      if (current === null) throw notFound("Issue not found");
      if (current !== header)
        throw new PrivateApiError(
          412,
          "stale_issue",
          "This issue changed. Refresh before trying again.",
        );
      return change();
    })
    .immediate();
}
