import type { ErrorHubDatabase } from "./database.js";

export interface DotDecision {
  id: string;
  assignmentId: string;
  ownerKey: string;
  bindingVersion: number;
  recipientVersion: number;
  projectId: number;
  environment: string;
  issueId: number;
  generation: number;
  eventRowId: number;
  eventId: string;
  instructions: string | null;
  createdAt: string;
}

export function reserveDecision(
  db: ErrorHubDatabase,
  input: DotDecision,
): "new" | "duplicate" | "conflict" {
  return db
    .transaction(() => {
      // Bind to the current generation, even when the operator selected an older
      // occurrence. An interrupted request leaves 'unknown' blocking a second send.
      const inserted = db
        .prepare(
          `
      INSERT INTO dot_assignments (
        id, assignment_id, owner_key, binding_version, recipient_version, project_id, environment,
        issue_id, generation, event_row_id, event_id, instructions, created_at
      )
      SELECT @id, @assignmentId, @ownerKey, @bindingVersion, @recipientVersion, e.project_id, e.environment,
        i.id, i.generation, e.id, e.event_id, @instructions, @createdAt
      FROM events e
      JOIN issues i ON i.id=e.issue_id AND i.project_id=e.project_id
      JOIN projects p ON p.id=i.project_id
      WHERE e.id=@eventRowId AND e.event_id=@eventId AND e.environment=@environment
        AND i.id=@issueId AND i.generation=@generation AND i.status='unresolved'
        AND p.id=@projectId AND p.enabled=1
      ON CONFLICT DO NOTHING
    `,
        )
        .run(input);
      if (inserted.changes) return "new";

      // Match original decisions even after retention or a definite rejection.
      const duplicate = db
        .prepare(
          `
      SELECT 1 FROM dot_assignments
      WHERE id=@id AND owner_key=@ownerKey AND binding_version=@bindingVersion
        AND recipient_version=@recipientVersion AND project_id=@projectId
        AND environment=@environment AND issue_id=@issueId AND generation=@generation
        AND event_row_id=@eventRowId AND event_id=@eventId AND instructions IS @instructions
    `,
        )
        .get(input);
      return duplicate ? "duplicate" : "conflict";
    })
    .immediate();
}

export function finishDecision(
  db: ErrorHubDatabase,
  {
    assignmentId,
    issueId,
    generation,
  }: Pick<DotDecision, "assignmentId" | "issueId" | "generation">,
  outcome: "accepted" | "rejected" | "unknown",
  sentAt: string | null,
): void {
  // An outstanding reply belongs only to its original mail and issue generation.
  db.prepare(
    `UPDATE dot_assignments SET outcome=?, sent_at=?
    WHERE assignment_id=? AND issue_id=? AND generation=? AND outcome='unknown'`,
  ).run(outcome, sentAt, assignmentId, issueId, generation);
}
