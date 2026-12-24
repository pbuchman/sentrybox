import type { FastifyInstance } from "fastify";
import type { ErrorHubDatabase } from "../storage/database.js";
import { readAgentTask } from "./agent-queue.js";
import { issueValidator, withIssueMatch } from "./issue-validator.js";
import { IssueRepository } from "../storage/issue-repository.js";
import {
  decodeCursor,
  notFound,
  optionalQueryValue,
  parseFilters,
  parsePageLimit,
  positiveId,
} from "./query.js";
import {
  facetsForFilters,
  getIssueDetail,
  listIssueEvents,
  listIssues,
} from "./read-model.js";

interface IssueParams {
  readonly Params: { readonly id: string };
}

export function registerIssueRoutes(
  app: FastifyInstance,
  options: { readonly database: ErrorHubDatabase; readonly now: () => Date },
): void {
  app.get("/api/issues", async (request) => {
    const filters = parseFilters(request.query);
    const page = listIssues(
      options.database,
      filters,
      parsePageLimit(request.query),
      decodeCursor(optionalQueryValue(request.query, "cursor"), "number"),
    );
    return { ...page, facets: facetsForFilters(options.database, filters) };
  });

  app.get<IssueParams>("/api/issues/:id", async (request, reply) => {
    const operator = optionalQueryValue(request.query, "view") === "operator";
    if (operator) reply.header("cache-control", "no-store");
    const id = positiveId(request.params.id, "issue id");
    const { database } = options;
    if (!operator) return getIssueDetail(database, id);
    return database.transaction(() => {
      const issue = getIssueDetail(database, id);
      const groupValidator = issueValidator(database, id);
      if (groupValidator === null) throw notFound("Issue not found");
      if (request.identity?.kind === "machine")
        return { issue, groupValidator };
      const agentTask = readAgentTask(
        database,
        id,
        issue.generation,
        options.now(),
      );
      return { issue, groupValidator, agentTask };
    })();
  });

  app.get<IssueParams>("/api/issues/:id/events", async (request) =>
    listIssueEvents(
      options.database,
      positiveId(request.params.id, "issue id"),
      parsePageLimit(request.query),
      decodeCursor(optionalQueryValue(request.query, "cursor"), "string"),
    ),
  );

  for (const action of ["resolve", "reopen"] as const) {
    app.post<IssueParams>(`/api/issues/:id/${action}`, async (request) => {
      const id = positiveId(request.params.id, "issue id");
      return withIssueMatch(
        options.database,
        id,
        request.headers["if-match"],
        () => {
          const issue = new IssueRepository(options.database)[action](
            id,
            canonicalNow(options.now),
          );
          if (issue === null) throw notFound("Issue not found");
          return getIssueDetail(options.database, id);
        },
      );
    });
  }

  app.delete<IssueParams>("/api/issues/:id", async (request, reply) => {
    const id = positiveId(request.params.id, "issue id");
    const deleted = withIssueMatch(
      options.database,
      id,
      request.headers["if-match"],
      () => new IssueRepository(options.database).delete(id),
    );
    if (!deleted) throw notFound("Issue not found");
    return reply.code(204).send();
  });
}

function canonicalNow(now: () => Date): string {
  const value = now();
  if (!Number.isFinite(value.getTime()))
    throw new TypeError("private API clock must be valid");
  return value.toISOString();
}
