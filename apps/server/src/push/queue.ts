import { randomUUID } from "node:crypto";
import type { ErrorHubDatabase } from "../storage/database.js";
import type { OutboxTransition } from "../storage/outbox-repository.js";
export const deliveryAge = 86_400_000;
export const receiptAge = 30 * deliveryAge;
export interface AlertTransition {
  position: number;
  alertId: string;
  project: string;
  environment: string;
  issueId: number;
  eventId: string;
  cause: "created" | "regressed";
  receivedAt: string;
}
const select = `SELECT a.position,a.id AS alertId,p.slug AS project,a.environment,a.issue_id AS issueId,a.event_id AS eventId,a.cause,a.received_at AS receivedAt
FROM mobile_alerts a JOIN projects p ON p.id=a.project_id`;
export function recordAlert(
  db: ErrorHubDatabase,
  transition: OutboxTransition,
  receivedAt: string,
) {
  db.prepare(
    `INSERT INTO mobile_alerts (id,project_id,issue_id,event_id,generation,environment,cause,received_at) VALUES (?,?,?,?,?,?,?,?) ON CONFLICT(issue_id,generation) DO NOTHING`,
  ).run(
    randomUUID(),
    transition.projectId,
    transition.issueId,
    transition.eventId,
    transition.generation,
    transition.environment,
    transition.cause,
    receivedAt,
  );
}
export function scanAlerts(db: ErrorHubDatabase, after: number, now: number) {
  return db
    .prepare<[number, string], AlertTransition>(
      `${select} WHERE a.position>? AND a.received_at>=? ORDER BY a.position LIMIT 256`,
    )
    .all(after, new Date(now - deliveryAge).toISOString());
}
export function findAlert(db: ErrorHubDatabase, id: string) {
  return db
    .prepare<[string], AlertTransition>(`${select} WHERE a.id=?`)
    .get(id);
}
export function pruneAlertBatch(
  db: ErrorHubDatabase,
  now: number,
  limit: number,
) {
  return db
    .prepare(
      `DELETE FROM mobile_alerts WHERE position IN (SELECT position FROM mobile_alerts WHERE received_at<=? ORDER BY received_at,position LIMIT ?)`,
    )
    .run(new Date(now - receiptAge).toISOString(), limit).changes;
}
