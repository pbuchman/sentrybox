import type { DotRecipient } from "../dotmail/grants.js";
import type { ErrorHubDatabase } from "../storage/database.js";

interface Decision {
  id: string;
  status: "assigned" | "unknown";
}
const unavailable = { status: "unavailable" } as const;
export type DotSummary = Decision | typeof unavailable;
type ScopedDecision = { id: string | null; status: Decision["status"] };

// A fresh owner binding cannot inspect a restored decision. It still blocks
// the generation, so withhold the action without disclosing the old outcome.
const current = `FROM dot_assignments a
  JOIN issues i ON i.id=a.issue_id AND i.project_id=a.project_id AND i.generation=a.generation
  WHERE a.outcome IN ('accepted','unknown')`;
const summary = `CASE WHEN a.owner_key=? THEN a.id END AS id,
  CASE a.outcome WHEN 'accepted' THEN 'assigned' ELSE 'unknown' END AS status`;

export function readDotSummaries(
  db: ErrorHubDatabase,
  ids: readonly number[],
  recipient?: DotRecipient | null,
) {
  const result = new Map<number, DotSummary>();
  if (!recipient || !ids.length) return result;
  const rows = db
    .prepare<[string, ...number[]], ScopedDecision & { issueId: number }>(
      `SELECT a.issue_id AS issueId,${summary} ${current} AND a.issue_id IN (${ids.map(() => "?").join(",")})`,
    )
    .all(recipient.ownerKey, ...ids);
  for (const { issueId, id, status } of rows)
    result.set(issueId, id === null ? unavailable : { id, status });
  return result;
}

export function readDotDetail(
  db: ErrorHubDatabase,
  issueId: number,
  recipient?: DotRecipient | null,
) {
  if (!recipient) return undefined;
  const row = db
    .prepare<
      [string, string, number, number],
      ScopedDecision & { instructions: string | null }
    >(
      `SELECT ${summary}, CASE WHEN a.owner_key=? AND a.recipient_version=? THEN a.instructions END AS instructions
       ${current} AND a.issue_id=?`,
    )
    .get(
      recipient.ownerKey,
      recipient.ownerKey,
      recipient.recipientVersion,
      issueId,
    );
  return row?.id === null ? unavailable : row;
}
