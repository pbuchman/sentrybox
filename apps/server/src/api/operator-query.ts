import {
  badRequest,
  canonicalTimestamp,
  parseFilters,
  parsePageLimit,
  positiveId,
  type PrivateFilters,
} from "./query.js";

import { operatorPredicate } from "./read-model.js";

export const sorts = [
  "last-desc",
  "last-asc",
  "first-desc",
  "first-asc",
  "events-desc",
  "events-asc",
  "severity-desc",
] as const;
export type SortKey = (typeof sorts)[number];
const minutes = {
  "15m": 15,
  "1h": 60,
  "6h": 360,
  "12h": 720,
  "24h": 1440,
  "48h": 2880,
  "7d": 10080,
  "14d": 20160,
  "30d": 43200,
} as const;
export type WindowKey = keyof typeof minutes | "all" | "custom" | "legacy";
export interface OperatorQuery {
  readonly filters: PrivateFilters;
  readonly scope: "single" | "set" | "all";
  readonly issueId: number | null;
  readonly sort: SortKey;
  readonly limit: number;
  readonly cursor: string | null;
  readonly window: WindowKey;
  readonly serverTime: string;
  readonly asOf: string;
  readonly chartFrom: string;
  readonly chartTo: string;
  readonly attention: "created" | "regressed" | null;
  readonly activity: "received" | null;
}
const repeated = new Set([
  "project",
  "service",
  "environment",
  "release",
  "level",
]);
const scalar = new Set([
  "issueId",
  "scope",
  "sort",
  "status",
  "query",
  "from",
  "to",
  "window",
  "asOf",
  "limit",
  "cursor",
  "attention",
  "activity",
]);
export function checkedQuery(
  raw: unknown,
  extra: readonly string[] = [],
): Record<string, string | string[]> {
  if (!raw || typeof raw !== "object" || Array.isArray(raw))
    throw badRequest("Expected query parameters");
  const result: Record<string, string | string[]> = Object.create(null);
  for (const [key, value] of Object.entries(raw)) {
    if (repeated.has(key)) {
      if (
        typeof value !== "string" &&
        (!Array.isArray(value) ||
          !value.length ||
          value.length > 20 ||
          value.some((x) => typeof x !== "string"))
      )
        throw badRequest("Invalid filter");
    } else if (
      (!scalar.has(key) && !extra.includes(key)) ||
      typeof value !== "string"
    )
      throw badRequest("Invalid or repeated parameter");
    result[key] = value;
  }
  return result;
}
function before(end: string, minutes: number): string {
  return canonicalTimestamp(
    new Date(Date.parse(end) - minutes * 60000).toISOString(),
    "window start",
  );
}
function ordered<T extends string | null>(values: readonly T[]): readonly T[] {
  return [...values].sort((a, b) =>
    a === b ? 0 : a === null ? -1 : b === null ? 1 : a < b ? -1 : 1,
  );
}

export function parseOperatorQuery(raw: unknown, now: Date): OperatorQuery {
  const values = checkedQuery(raw);
  // Scalar keys have already been checked before the legacy parser can pick a first value.
  const {
    scope,
    sort = "last-desc",
    window,
    issueId,
    asOf: rawAsOf,
    cursor,
    attention,
    activity,
  } = values as Record<string, string>;
  if (
    (attention !== undefined &&
      attention !== "created" &&
      attention !== "regressed") ||
    (activity !== undefined && activity !== "received") ||
    (attention && activity) ||
    ((attention || activity) && window !== "24h")
  )
    throw badRequest("Invalid dashboard drill-down filter");
  const f = parseFilters(values);
  const count = f.project.length;
  if (
    scope === "all"
      ? values.project !== undefined
      : scope === "set"
        ? !Array.isArray(values.project) ||
          count < 2 ||
          values.project.length !== count
        : scope !== undefined ||
          typeof values.project !== "string" ||
          count !== 1
  )
    throw badRequest(
      "Choose one project, a set of 2–20 unique projects or All",
    );
  if (f.project.some((slug) => /\s/u.test(slug)))
    throw badRequest("Invalid project slug");
  if (!sorts.some((key) => sort === key)) throw badRequest("Invalid sort");
  if (cursor !== undefined && (!cursor || cursor.length > 2048))
    throw badRequest("Invalid cursor");
  const serverTime = now.toISOString();
  const asOf =
    rawAsOf === undefined ? serverTime : canonicalTimestamp(rawAsOf, "asOf");
  let { from, to } = f;
  let key: WindowKey;
  if (window === undefined) {
    key = from && to ? "custom" : from || to ? "legacy" : "all";
  } else if (window === "custom") {
    if (!from || !to) throw badRequest("Set both UTC bounds");
    key = "custom";
  } else {
    if (from || to) throw badRequest("Unexpected time bounds");
    if (window === "all") key = "all";
    else {
      if (!Object.hasOwn(minutes, window)) throw badRequest("Invalid window");
      key = window as keyof typeof minutes;
      to = asOf;
      from = before(to, minutes[key]);
    }
  }
  const chartTo = to ?? (from && from > asOf ? from : asOf);
  return {
    filters: {
      ...f,
      project: ordered(f.project),
      release: ordered(f.release),
      environment: ordered(f.environment),
      service: ordered(f.service),
      level: ordered(f.level),
      from,
      to,
    },
    scope: scope === "all" || scope === "set" ? scope : "single",
    issueId: issueId === undefined ? null : positiveId(issueId, "issueId"),
    sort: sort as SortKey,
    limit: parsePageLimit(values),
    cursor: cursor ?? null,
    window: key,
    serverTime,
    asOf,
    chartTo,
    attention: attention ?? null,
    activity: activity ?? null,
    chartFrom: from ?? before(chartTo, minutes["30d"]),
  };
}

export const matchTime = (query: OperatorQuery) =>
  query.activity === "received" ? "e.received_at" : "e.occurred_at";
export function dashboardListPredicate(
  query: OperatorQuery,
  filters: PrivateFilters = query.filters,
) {
  const { attention, activity, issueId } = query;
  if (!attention && !activity) return operatorPredicate(filters, issueId);
  const base = operatorPredicate({ ...filters, from: null, to: null }, issueId);
  if (activity)
    return {
      sql: base.sql + " AND e.received_at >= ? AND e.received_at < ?",
      parameters: [...base.parameters, filters.from, filters.to],
    };
  return {
    sql:
      base.sql +
      ` AND i.status='unresolved' AND e.received_at < ? AND EXISTS (
    SELECT 1 FROM webhook_outbox AS transition WHERE transition.issue_id=i.id AND transition.generation=i.generation
      AND (transition.environment=e.environment OR transition.environment IS NULL)
      AND transition.cause=? AND transition.created_at >= ? AND transition.created_at < ?
  )`,
    parameters: [
      ...base.parameters,
      query.asOf,
      attention,
      query.filters.from,
      query.filters.to,
    ],
  };
}
