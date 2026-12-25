import type { DotRecipient } from "../dotmail/grants.js";
import type { ErrorHubDatabase } from "../storage/database.js";

export interface DotSummary {
  id: string;
  status: "assigned" | "unknown";
}
interface DotDetail extends DotSummary {
  instructions: string | null;
}

// An earlier address still occupies this generation. Show the owner the
// existing outcome, but never return those instructions to a new recipient.
const current = `FROM dot_assignments a
  JOIN issues i ON i.id=a.issue_id AND i.project_id=a.project_id AND i.generation=a.generation
  WHERE a.owner_key=? AND a.outcome IN ('accepted','unknown')`;
const summary = `a.id, CASE a.outcome WHEN 'accepted' THEN 'assigned' ELSE 'unknown' END AS status`;

export function readDotSummaries(
  db: ErrorHubDatabase,
  ids: readonly number[],
  recipient?: DotRecipient | null,
) {
  const result = new Map<number, DotSummary>();
  if (!recipient || !ids.length) return result;
  const rows = db
    .prepare<[string, ...number[]], DotSummary & { issueId: number }>(
      `SELECT a.issue_id AS issueId,${summary} ${current} AND a.issue_id IN (${ids.map(() => "?").join(",")})`,
    )
    .all(recipient.ownerKey, ...ids);
  for (const { issueId, ...dot } of rows) result.set(issueId, dot);
  return result;
}

export function readDotDetail(
  db: ErrorHubDatabase,
  issueId: number,
  recipient?: DotRecipient | null,
) {
  if (!recipient) return undefined;
  return db
    .prepare<[number, string, number], DotDetail>(
      `SELECT ${summary}, CASE WHEN a.recipient_version=? THEN a.instructions END AS instructions
       ${current} AND a.issue_id=?`,
    )
    .get(recipient.recipientVersion, recipient.ownerKey, issueId);
}
