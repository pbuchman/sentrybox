import type { FastifyInstance } from "fastify";
import { z } from "zod";
import { badRequest, PrivateApiError } from "../api/query.js";
import { eventResponse, getEventByLocator } from "../api/read-model.js";
import type { ErrorHubDatabase } from "../storage/database.js";
import type { DotRecipient } from "./grants.js";

export interface AssignmentSource {
  database: ErrorHubDatabase;
  binding: () => DotRecipient | null;
}
interface Assignment {
  id: string;
  projectId: number;
  project: string;
  issueId: number;
  environment: string;
  generation: number;
  eventRowId: number;
  eventId: string;
  instructions: string | null;
}

const unavailable = () =>
  new PrivateApiError(404, "assignment_unavailable", "Assignment unavailable");

export function registerAssignmentRead(
  app: FastifyInstance,
  source?: AssignmentSource,
) {
  app.get<{ Params: { id: string } }>(
    "/api/operator/dotmail/assignments/:id",
    async (request) => {
      const { identity } = request;
      if (identity?.kind !== "machine" || identity.client !== "skill")
        throw new PrivateApiError(403, "forbidden", "Access denied");
      const { id } = request.params;
      if (
        !z.uuidv4().safeParse(id).success ||
        Object.keys(request.query as object).length
      )
        throw badRequest("Invalid assignment request");
      if (!source) throw unavailable();
      const { database } = source;
      return database.transaction(() => {
        const binding = source.binding();
        if (!binding) throw unavailable();
        // Retention can free an SDK ID. The physical event row and open issue
        // generation must both still match the original operator decision.
        const row = database
          .prepare<[string, string, number], Assignment>(
            `
        SELECT a.assignment_id AS id, a.project_id AS projectId,p.slug AS project,a.issue_id AS issueId,
          a.environment,a.generation,a.event_row_id AS eventRowId,a.event_id AS eventId,a.instructions
        FROM dot_assignments a
        JOIN projects p ON p.id=a.project_id AND p.enabled=1
        JOIN issues i ON i.id=a.issue_id AND i.project_id=a.project_id
          AND i.generation=a.generation AND i.status='unresolved'
        JOIN events e ON e.id=a.event_row_id AND e.event_id=a.event_id
          AND e.issue_id=a.issue_id AND e.project_id=a.project_id AND e.environment=a.environment
        WHERE a.assignment_id=? AND a.owner_key=? AND a.recipient_version=? AND a.outcome='accepted'
      `,
          )
          .get(id, binding.ownerKey, binding.recipientVersion);
        if (!row) throw unavailable();
        const { eventRowId, ...assignment } = row;
        return {
          v: 1,
          ...assignment,
          event: eventResponse(getEventByLocator(database, eventRowId), {
            grafanaExploreUrl: null,
          }),
        };
      })();
    },
  );
}
