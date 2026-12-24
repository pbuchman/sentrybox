import type { ErrorHubDatabase } from "./database.js";

// The caller has already resolved or removed the issues in its write
// transaction. A retention batch may have removed only some occurrences.
export function cancelInactiveTasks(
  db: ErrorHubDatabase,
  issueIds: readonly number[],
  now: string,
  reason: "resolved" | "expired",
): void {
  db.prepare(
    `UPDATE agent_tasks SET status='cancelled', revision=revision+1,
        updated_at=?, message=?, installation=NULL, claim_digest=NULL, lease_until=NULL
      WHERE issue_id IN (${issueIds.map(() => "?").join(",")})
        AND status IN ('queued', 'in_progress', 'blocked')
        AND NOT EXISTS (SELECT 1 FROM issues i WHERE i.id=agent_tasks.issue_id AND i.status='unresolved')`,
  ).run(
    now,
    reason === "resolved"
      ? "Issue resolved."
      : "Issue expired under retention.",
    ...issueIds,
  );

  // The task can remain queued when just its selected event has expired.
  // Stop pending mail without disturbing an in-flight provider response.
  if (reason === "expired") {
    db.prepare(
      `UPDATE agent_mail_deliveries SET status='held',reason='evidence_missing',next_attempt_at=NULL
      WHERE status='pending' AND task_id IN (
        SELECT t.id FROM agent_tasks t
        WHERE t.issue_id IN (${issueIds.map(() => "?").join(",")})
          AND NOT EXISTS(SELECT 1 FROM events e WHERE e.id=t.event_row_id)
      )`,
    ).run(...issueIds);
  }
}
