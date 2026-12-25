import type { FastifyInstance } from "fastify";
import type { ErrorHubDatabase } from "../storage/database.js";
import { badRequest, optionalQueryValue, positiveId } from "./query.js";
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
    if (optionalQueryValue(request.query, "taskId") !== null)
      throw badRequest("Unsupported event selector");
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
