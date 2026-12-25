import {
  readOperatorAggregates,
  type OperatorAggregates,
} from "./operator-aggregates.js";
import { readDotSummaries, type DotSummary } from "./dot-status.js";
import type { DotRecipient } from "../dotmail/grants.js";
import { createHash } from "node:crypto";
import type { ErrorHubDatabase } from "../storage/database.js";
import { validatorFromFacts } from "./issue-validator.js";
import {
  encodeOperatorCursor,
  decodeOperatorCursor,
} from "./operator-cursor.js";
import {
  dashboardListPredicate,
  matchTime,
  type OperatorQuery,
  type SortKey,
} from "./operator-query.js";
import { badRequest } from "./query.js";
import {
  mapIssueListRow,
  type IssueListRow,
  type IssueListItem,
  type EventSummary,
} from "./read-model.js";

export interface OperatorRowBase extends IssueListItem {
  readonly dot?: DotSummary;
  readonly matchingEventId: string;
  readonly firstMatchingAt: string;
  readonly lastMatchingAt: string;
  readonly matchingLevel: EventSummary["level"];
  readonly validator: string;
  readonly source: Pick<
    EventSummary,
    | "service"
    | "release"
    | "environment"
    | "exceptionType"
    | "culprit"
    | "title"
  >;
}
export interface IssuePageBase {
  readonly v: 1;
  readonly items: readonly OperatorRowBase[];
  readonly nextCursor: string | null;
  readonly serverTime: string;
  readonly asOf: string;
  readonly chartFrom: string;
  readonly chartTo: string;
  readonly from: string | null;
  readonly to: string | null;
  readonly revision: string;
}

export interface OperatorRow extends OperatorRowBase {
  readonly bins: number[];
}
export interface IssuePage extends IssuePageBase {
  readonly items: readonly OperatorRow[];
  readonly facets: OperatorAggregates["facets"];
}

interface Row extends IssueListRow {
  first_match: string;
  last_match: string;
  severity: number;
  max_event_id: number;
  service: string | null;
  environment: string;
  release: string | null;
  exception_type: string | null;
  event_title: string;
  culprit: string | null;
}

type SortField =
  "first_match" | "last_match" | "matching_count" | "severity" | "id";
type Order = readonly (readonly [SortField, "ASC" | "DESC"])[];
const tail = [
  ["last_match", "DESC"],
  ["id", "DESC"],
] as const;
const orderings: Record<SortKey, Order> = {
  "last-desc": tail,
  "last-asc": [
    ["last_match", "ASC"],
    ["id", "DESC"],
  ],
  "first-desc": [
    ["first_match", "DESC"],
    ["id", "DESC"],
  ],
  "first-asc": [
    ["first_match", "ASC"],
    ["id", "DESC"],
  ],
  "events-desc": [["matching_count", "DESC"], ...tail],
  "events-asc": [["matching_count", "ASC"], ...tail],
  "severity-desc": [["severity", "DESC"], ...tail],
};

function seek(q: OperatorQuery, order: Order) {
  if (!q.cursor) return { sql: "", parameters: [] };
  const tuple = decodeOperatorCursor(q, q.cursor);
  const parameters: unknown[] = [];
  const choices = order.map(([field, direction], n) => {
    const equal = order.slice(0, n).map(([name]) => name + " = ?");
    parameters.push(...tuple.slice(0, n + 1));
    return (
      "(" +
      [...equal, field + (direction === "DESC" ? " < ?" : " > ?")].join(
        " AND ",
      ) +
      ")"
    );
  });
  return { sql: "WHERE " + choices.join(" OR "), parameters };
}

export function ensureProjectScope(
  db: ErrorHubDatabase,
  slugs: readonly string[],
) {
  if (slugs.length) {
    const found = db
      .prepare(
        "SELECT id FROM projects WHERE slug IN (" +
          slugs.map(() => "?").join(",") +
          ")",
      )
      .all(...slugs);
    if (found.length !== slugs.length)
      throw badRequest("Unknown project in scope");
  }
}

function pageRows(db: ErrorHubDatabase, q: OperatorQuery, order: Order) {
  ensureProjectScope(db, q.filters.project);
  const match = dashboardListPredicate(q);
  const time = matchTime(q);
  const cursor = seek(q, order);
  const sort = order
    .map(([name, direction]) => name + " " + direction)
    .join(", ");
  // Stored occurrence times are canonical 24-character UTC instants. The
  // suffix of the largest (instant, SDK ID) is the exact matching source.
  return db
    .prepare(
      `
  WITH matches AS (
    SELECT i.id, COUNT(*) AS matching_count,
           MIN(${time}) AS first_match, MAX(${time}) AS last_match,
           MAX(CASE e.level WHEN 'fatal' THEN 3 WHEN 'error' THEN 2 ELSE 1 END) AS severity,
           substr(MAX(${time} || e.event_id),25) AS matching_event_id
    FROM issues i JOIN projects p ON p.id = i.project_id JOIN events e ON e.issue_id=i.id
    WHERE ${match.sql}
    GROUP BY i.id
  ), page AS MATERIALIZED (
    SELECT * FROM matches ${cursor.sql} ORDER BY ${sort} LIMIT ?
  ), retained AS (
    SELECT e.issue_id, MAX(e.id) AS max_event_id
    FROM page JOIN events e ON e.issue_id=page.id GROUP BY e.issue_id
  )
  SELECT page.*,i.project_id,p.slug AS project_slug,p.name AS project_name,
    i.title,i.status,i.generation,i.occurrence_count,i.first_seen,i.last_seen,
    i.last_received_at,i.highest_level,i.resolved_at,i.created_at,i.updated_at,
    retained.max_event_id,e.service,e.environment,e.release,e.exception_type,e.title AS event_title,e.culprit
  FROM page JOIN issues i ON i.id=page.id JOIN projects p ON p.id=i.project_id
    JOIN retained ON retained.issue_id=i.id
    JOIN events e ON e.project_id=i.project_id AND e.event_id=page.matching_event_id AND e.issue_id=i.id
  ORDER BY ${order.map(([name, direction]) => "page." + name + " " + direction).join(", ")}
 `,
    )
    .all(...match.parameters, ...cursor.parameters, q.limit + 1) as Row[];
}

function mapRow(r: Row): OperatorRowBase {
  return {
    ...mapIssueListRow(r),
    firstMatchingAt: r.first_match,
    lastMatchingAt: r.last_match,
    matchingLevel:
      r.severity === 3 ? "fatal" : r.severity === 2 ? "error" : "warn",
    validator: validatorFromFacts({
      id: r.id,
      projectId: r.project_id,
      generation: r.generation,
      status: r.status,
      updatedAt: r.updated_at,
      occurrenceCount: r.occurrence_count,
      maxEventRowId: r.max_event_id,
    }),
    source: {
      service: r.service,
      environment: r.environment,
      release: r.release,
      exceptionType: r.exception_type,
      title: r.event_title,
      culprit: r.culprit,
    },
  };
}

export function readOperatorPage(
  db: ErrorHubDatabase,
  q: OperatorQuery,
  recipient?: DotRecipient | null,
): IssuePage {
  return db.transaction((): IssuePage => {
    const order = orderings[q.sort];
    const rows = pageRows(db, q, order);
    const page = rows.slice(0, q.limit);
    const last = page.at(-1);
    const statuses = readDotSummaries(
      db,
      page.map((row) => row.id),
      recipient,
    );
    const items = page.map((row) => {
      const dot = statuses.get(row.id);
      return { ...mapRow(row), ...(dot ? { dot } : {}) };
    });
    const revision = createHash("sha256")
      .update(JSON.stringify(items))
      .digest("base64url");
    const { binsById, facets } = readOperatorAggregates(
      db,
      q,
      items.map((r) => r.id),
    );
    return {
      v: 1,
      items: items.map((row) => ({ ...row, bins: binsById.get(row.id)! })),
      facets,
      revision,
      serverTime: q.serverTime,
      asOf: q.asOf,
      chartFrom: q.chartFrom,
      chartTo: q.chartTo,
      from: q.filters.from,
      to: q.filters.to,
      nextCursor:
        rows.length > q.limit && last
          ? encodeOperatorCursor(
              q,
              order.map(([name]) => last[name]),
            )
          : null,
    };
  })();
}
