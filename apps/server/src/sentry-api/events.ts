import type { FastifyInstance } from "fastify";
import {
  decodeNormalizedPayload,
  eventSearchSummary,
  type EventSearchSummary,
} from "../storage/event-repository.js";
import { PrivateApiError } from "../api/query.js";
import {
  eventPayload,
  findEventForIssue,
  resolveIssueContext,
  projectInScope,
  sentryNotFound,
  type SentryFacadeOptions,
  issueIdFromLocator,
  issueShortId,
  eventPermalink,
} from "./model.js";

interface IssueParams {
  readonly Params: { readonly org: string; readonly issueId: string };
}

interface EventParams extends IssueParams {
  readonly Params: IssueParams["Params"] & { readonly eventId: string };
}

// The worker evidence facade supports lookback windows up to 90 days.
const MAX_STATS_PERIOD_MILLISECONDS = 90 * 24 * 60 * 60_000;
const MAX_STATS_PERIOD_DIGITS = 4;
const DATE_TIME_CLIP_LIMIT = 8_640_000_000_000_000;

export function registerSentryEventRoutes(
  app: FastifyInstance,
  options: SentryFacadeOptions,
): void {
  app.get<IssueParams>(
    "/api/0/organizations/:org/issues/:issueId/events/latest/",
    async (request, reply) => {
      const context = resolveIssueContext(
        options,
        request.params.org,
        request.params.issueId,
      );
      return context === null
        ? sentryNotFound(reply)
        : eventPayload(options, context, context.latest);
    },
  );

  app.get<EventParams>(
    "/api/0/organizations/:org/issues/:issueId/events/:eventId/",
    async (request, reply) => {
      const context = resolveIssueContext(
        options,
        request.params.org,
        request.params.issueId,
      );
      if (context === null) return sentryNotFound(reply);
      const event = findEventForIssue(
        options.database,
        context.issue.id,
        request.params.eventId,
      );
      return event === null
        ? sentryNotFound(reply)
        : eventPayload(options, context, event);
    },
  );

  app.get<IssueParams>(
    "/api/0/organizations/:org/issues/:issueId/events/",
    async (request, reply) => {
      const issueId = issueIdFromLocator(request.params.issueId);
      if (request.params.org !== options.organizationSlug || issueId === null)
        return sentryNotFound(reply);
      const context = options.database
        .prepare(
          `SELECT i.occurrence_count, p.slug FROM issues i
         JOIN projects p ON p.id = i.project_id WHERE i.id = ?
           AND EXISTS (SELECT 1 FROM events WHERE issue_id = i.id)`,
        )
        .get(issueId) as { occurrence_count: number; slug: string } | undefined;
      if (context === undefined || !projectInScope(options, context.slug))
        return sentryNotFound(reply);
      const query = parseListQuery(request.query, options);
      const rows = options.database
        .prepare(
          `SELECT event_id, title, level, exception_type, message, culprit, occurred_at,
                environment, release, service, search_summary_json,
                CASE WHEN search_summary_json IS NULL THEN payload_gzip END AS legacy_payload
         FROM events WHERE issue_id = ? ${query.whereSql}
         ORDER BY occurred_at ${query.direction}, event_id ${query.direction}, id ${query.direction}
         LIMIT ?`,
        )
        .all(issueId, ...query.parameters, query.limit) as EventListRow[];
      const events = rows.map((row) => {
        const summary: EventSearchSummary =
          row.legacy_payload !== null
            ? eventSearchSummary(
                decodeNormalizedPayload(row.legacy_payload),
                row.culprit,
              )
            : (JSON.parse(row.search_summary_json) as EventSearchSummary);
        return {
          id: row.event_id,
          eventID: row.event_id,
          issue: issueShortId(issueId),
          project: context.slug,
          title: row.title,
          level: row.level,
          "error.type": row.exception_type,
          "error.value": summary.exceptionValue,
          message: row.message,
          culprit: summary.culprit,
          timestamp: row.occurred_at,
          environment: row.environment,
          release: row.release,
          service: row.service,
          "count()": context.occurrence_count,
          permalink: eventPermalink(options, issueId, row.event_id),
        };
      });
      return reply.type("application/json; charset=utf-8").send(events);
    },
  );
}

type EventListRow = {
  readonly event_id: string;
  readonly title: string;
  readonly level: string;
  readonly exception_type: string | null;
  readonly message: string | null;
  readonly culprit: string | null;
  readonly occurred_at: string;
  readonly environment: string;
  readonly release: string | null;
  readonly service: string | null;
} & (
  | { readonly legacy_payload: Buffer; readonly search_summary_json: null }
  | { readonly legacy_payload: null; readonly search_summary_json: string }
);

function parseListQuery(
  query: unknown,
  options: SentryFacadeOptions,
): {
  readonly whereSql: string;
  readonly parameters: readonly unknown[];
  readonly limit: number;
  readonly direction: "ASC" | "DESC";
} {
  const record =
    typeof query === "object" && query !== null && !Array.isArray(query)
      ? (query as Record<string, unknown>)
      : {};
  const perPage = stringValue(record.per_page) ?? "50";
  if (!/^[1-9]\d*$/u.test(perPage)) return invalidListQuery();
  const limit = Number(perPage);
  if (!Number.isSafeInteger(limit) || limit > 100) return invalidListQuery();
  const sort = stringValue(record.sort) ?? "-timestamp";
  if (sort !== "-timestamp" && sort !== "timestamp") return invalidListQuery();
  const clauses: string[] = [];
  const parameters: unknown[] = [];
  const search = stringValue(record.query)?.trim() ?? "";
  if (search.length > 1_024) return invalidListQuery();
  for (const token of search
    .split(/\s+/u)
    .filter((value) => value.length > 0)) {
    const match = token.match(/^(environment|release|service|level):(.+)$/u);
    if (match === null) continue;
    const column = match[1];
    const value = match[2];
    if (column === undefined || value === undefined) continue;
    clauses.push(`${column} = ?`);
    parameters.push(value.replace(/^"|"$/gu, ""));
  }
  const statsPeriod = stringValue(record.statsPeriod);
  if (statsPeriod !== undefined) {
    const match = statsPeriod.match(
      new RegExp(
        `^([1-9]\\d{0,${String(MAX_STATS_PERIOD_DIGITS - 1)}})([hdw])$`,
        "u",
      ),
    );
    if (match === null) return invalidListQuery();
    const amount = Number(match[1]);
    const unit = match[2];
    const multiplier =
      unit === "h" ? 3_600_000 : unit === "d" ? 86_400_000 : 604_800_000;
    const now = options.now();
    if (
      !Number.isFinite(now.getTime()) ||
      !Number.isSafeInteger(amount) ||
      amount > Math.floor(MAX_STATS_PERIOD_MILLISECONDS / multiplier)
    )
      return invalidListQuery();
    const duration = amount * multiplier;
    const earliest = now.getTime() - duration;
    if (
      !Number.isSafeInteger(duration) ||
      !Number.isFinite(earliest) ||
      Math.abs(earliest) > DATE_TIME_CLIP_LIMIT
    )
      return invalidListQuery();
    clauses.push("occurred_at >= ?");
    parameters.push(new Date(earliest).toISOString());
  }
  return {
    whereSql: clauses.length === 0 ? "" : `AND ${clauses.join(" AND ")}`,
    parameters,
    limit,
    direction: sort === "-timestamp" ? "DESC" : "ASC",
  };
}

function invalidListQuery(): never {
  throw new PrivateApiError(
    400,
    "invalid_request",
    "Sentry event query is invalid",
  );
}

function stringValue(value: unknown): string | undefined {
  const selected = Array.isArray(value) ? value[0] : value;
  return typeof selected === "string" ? selected : undefined;
}
