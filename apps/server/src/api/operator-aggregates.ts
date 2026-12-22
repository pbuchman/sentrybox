import type { ErrorHubDatabase } from "../storage/database.js";
import { scalarFacet, type facetsForFilters } from "./read-model.js";
import {
  dashboardListPredicate,
  matchTime,
  type OperatorQuery,
} from "./operator-query.js";

type Facets = ReturnType<typeof facetsForFilters>;
export interface OperatorAggregates {
  readonly binsById: Map<number, number[]>;
  readonly facets: Facets | null;
}

export function readProjectCounts(
  db: ErrorHubDatabase,
): Record<string, number> {
  const rows = db
    .prepare<[], { slug: string; count: number }>(
      `SELECT p.slug,COUNT(i.id) AS count
   FROM projects p LEFT JOIN issues i ON i.project_id=p.id AND i.status='unresolved'
   GROUP BY p.id`,
    )
    .all();
  return Object.fromEntries(rows.map(({ slug, count }) => [slug, count]));
}

const relation =
  "FROM events e JOIN issues i ON i.id=e.issue_id JOIN projects p ON p.id=i.project_id";
function facets(db: ErrorHubDatabase, q: OperatorQuery): Facets {
  const scalar = (
    key: "level" | "environment" | "status" | "service" | "release",
  ) => {
    const filter = dashboardListPredicate(q, { ...q.filters, [key]: [] });
    return scalarFacet(
      db,
      key === "status" ? "i.status" : "e." + key,
      relation + " WHERE " + filter.sql,
      filter.parameters,
      {
        nullable: key === "release" || key === "service",
        unknownVersion: key === "release",
      },
    );
  };
  const match = dashboardListPredicate(q);
  const projects = db
    .prepare(
      `SELECT p.slug AS value,p.name AS label,COUNT(*) AS count ${relation}
   WHERE ${match.sql} GROUP BY p.id ORDER BY p.name,p.slug`,
    )
    .all(...match.parameters) as {
    value: string;
    label: string;
    count: number;
  }[];
  return {
    project: projects.map((row) => ({ ...row, queryValue: row.value })),
    release: scalar("release"),
    environment: scalar("environment"),
    service: scalar("service"),
    level: scalar("level"),
    status: scalar("status"),
  };
}

export function readOperatorAggregates(
  db: ErrorHubDatabase,
  q: OperatorQuery,
  ids: readonly number[],
): OperatorAggregates {
  const binsById = new Map(ids.map((id) => [id, Array<number>(24).fill(0)]));
  if (ids.length) {
    const start = Date.parse(q.chartFrom);
    const end = Date.parse(q.chartTo);
    const match = dashboardListPredicate(q, {
      ...q.filters,
      from: q.chartFrom,
      to: q.chartTo,
    });
    const time = matchTime(q);
    // Attention defines matching groups, not matching occurrence timestamps.
    const chart = q.attention ? `AND ${time} >= ? AND ${time} <= ?` : "";
    // Integer arithmetic avoids floating-point drift at sub-second boundaries.
    const rows = db
      .prepare(
        `
     SELECT e.issue_id,
         CASE WHEN ${time}=? THEN 23
          ELSE ((unixepoch(${time})*1000 + CAST(substr(${time},21,3) AS INTEGER) - ?) * 24) / ? END AS bin,
         COUNT(*) AS count
     ${relation}
     WHERE e.issue_id IN (${ids.map(() => "?").join(",")}) AND ${match.sql} ${chart}
     GROUP BY e.issue_id,bin
   `,
      )
      .all(
        q.chartTo,
        BigInt(start),
        BigInt(end - start),
        ...ids,
        ...match.parameters,
        ...(q.attention ? [q.chartFrom, q.chartTo] : []),
      ) as {
      issue_id: number;
      bin: number;
      count: number;
    }[];
    for (const row of rows) binsById.get(row.issue_id)![row.bin] = row.count;
  }
  return { binsById, facets: q.cursor === null ? facets(db, q) : null };
}
