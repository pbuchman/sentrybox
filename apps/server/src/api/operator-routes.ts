import type { FastifyInstance } from "fastify";
import type { ErrorHubDatabase } from "../storage/database.js";
import { readProjectCounts } from "./operator-aggregates.js";
import { readOperatorPage } from "./operator-list.js";
import { parseOperatorQuery, checkedQuery } from "./operator-query.js";
import { readOperatorHistory, parseHistoryQuery } from "./operator-history.js";
import { badRequest, positiveId } from "./query.js";

export function registerOperatorRoutes(
  app: FastifyInstance,
  db: ErrorHubDatabase,
  now: () => Date,
): void {
  app.get("/api/operator/issues", async (request) =>
    readOperatorPage(db, parseOperatorQuery(request.query, now())),
  );
  app.get("/api/operator/project-counts", async (request) => {
    if (Object.keys(checkedQuery(request.query)).length)
      throw badRequest("Project counts take no parameters");
    return { v: 1, counts: readProjectCounts(db) };
  });
  app.get<{ Params: { id: string } }>(
    "/api/operator/issues/:id/history",
    async (request) => {
      const id = positiveId(request.params.id, "issue id");
      return readOperatorHistory(
        db,
        id,
        parseHistoryQuery(request.query, now(), id),
      );
    },
  );
}
