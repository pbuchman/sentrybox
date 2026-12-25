import type { Dotmail } from "../dotmail/routes.js";
import type { FastifyInstance } from "fastify";
import type { ErrorHubDatabase } from "../storage/database.js";
import { readDashboard } from "./operator-dashboard.js";
import { readProjectCounts } from "./operator-aggregates.js";
import { readOperatorPage } from "./operator-list.js";
import { parseOperatorQuery, checkedQuery } from "./operator-query.js";
import { readOperatorHistory, parseHistoryQuery } from "./operator-history.js";
import { badRequest, positiveId, notFound } from "./query.js";

export function registerOperatorRoutes(
  app: FastifyInstance,
  db: ErrorHubDatabase,
  now: () => Date,
  dotmail?: Dotmail,
): void {
  app.get<{ Params: { id: string } }>(
    "/api/operator/projects/:id/ingest-state",
    async (request) => {
      if (
        request.identity?.kind !== "local" &&
        request.identity?.kind !== "human"
      )
        throw notFound("Project not found");
      const id = positiveId(request.params.id, "project id");
      if (Object.keys(checkedQuery(request.query)).length)
        throw badRequest("Ingest state takes no parameters");
      const state = db
        .prepare("SELECT state FROM project_ingest_state WHERE project_id=?")
        .pluck()
        .get(id);
      if (state === undefined) throw notFound("Project not found");
      return { v: 1, state };
    },
  );
  app.get("/api/operator/dashboard", async (request) => {
    const query = checkedQuery(request.query);
    if (
      Object.keys(query).some(
        (key) => !["scope", "project", "environment"].includes(key),
      )
    )
      throw badRequest("Dashboard accepts project scope and environment only");
    return readDashboard(
      db,
      parseOperatorQuery({ ...query, window: "24h" }, now()),
      dotmail?.recipient(request),
    );
  });
  app.get("/api/operator/issues", async (request) =>
    readOperatorPage(
      db,
      parseOperatorQuery(request.query, now()),
      dotmail?.recipient(request),
    ),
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
