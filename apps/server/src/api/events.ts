import type { FastifyInstance } from "fastify";
import type { ErrorHubDatabase } from "../storage/database.js";
import {
  badRequest,
  notFound,
  optionalQueryValue,
  positiveId,
} from "./query.js";
import {
  eventResponse,
  getEventByLocator,
  getIssueEventById,
} from "./read-model.js";

interface EventParams {
  readonly Params: { readonly id: string };
}

export function registerEventRoutes(
  app: FastifyInstance,
  database: ErrorHubDatabase,
  grafanaExploreUrl: URL | null = null,
): void {
  app.get<EventParams>("/api/issues/:id/events/by-id", async (request) => {
    const issueId = positiveId(request.params.id, "issue id");
    const eventId = optionalQueryValue(request.query, "eventId");
    if (eventId === null || eventId.length === 0 || eventId.length > 1_024)
      throw badRequest("eventId is invalid");
    const skill =
      request.identity?.kind === "machine" &&
      request.identity.client === "skill";
    const boundTask = optionalQueryValue(request.query, "taskId");
    if (skill || boundTask !== null) {
      const taskId = positiveId(boundTask ?? "", "task id");
      // A producer can reuse an SDK event ID after retention. Match the physical
      // row selected by the operator as well, even in the same issue.
      return database.transaction(() => {
        const match = database
          .prepare(
            `SELECT 1 FROM agent_tasks t
           JOIN projects p ON p.id=t.project_id AND (p.enabled=1 OR ?=0)
           JOIN events e ON e.id=t.event_row_id AND e.issue_id=t.issue_id AND e.project_id=t.project_id
           WHERE t.id=? AND t.issue_id=? AND t.event_id=? AND e.event_id=t.event_id`,
          )
          .get(Number(skill), taskId, issueId, eventId);
        if (!match) throw notFound("Event not found");
        return eventResponse(getIssueEventById(database, issueId, eventId), {
          grafanaExploreUrl: skill ? null : grafanaExploreUrl,
        });
      })();
    }
    return eventResponse(getIssueEventById(database, issueId, eventId), {
      grafanaExploreUrl,
    });
  });

  app.get<EventParams>("/api/events/:id", async (request) =>
    eventResponse(
      getEventByLocator(
        database,
        positiveId(request.params.id, "event locator"),
      ),
      { grafanaExploreUrl },
    ),
  );
}
