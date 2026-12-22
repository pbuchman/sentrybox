import type { ErrorHubDatabase } from "../storage/database.js";
import {
  readOperatorPage,
  ensureProjectScope,
  type OperatorRow,
} from "./operator-list.js";
import type { OperatorQuery } from "./operator-query.js";

export interface Bucket {
  project: string;
  environment: string;
  open: number;
  created: number;
  regressed: number;
  events: number;
}
export interface Dashboard {
  v: 1;
  asOf: string;
  from: string;
  rows: Bucket[];
  bins: number[];
  recent: readonly OperatorRow[];
}

export function readDashboard(
  db: ErrorHubDatabase,
  query: OperatorQuery,
): Dashboard {
  const asOf = query.asOf;
  const from = new Date(Date.parse(asOf) - 86_400_000).toISOString();
  const { project, environment } = query.filters;
  const where = (column: string) =>
    [
      ...(project.length
        ? [`p.slug IN (${project.map(() => "?").join(",")})`]
        : []),
      ...(environment.length
        ? [`${column} IN (${environment.map(() => "?").join(",")})`]
        : []),
    ].join(" AND ") || "1";
  const scope = [...project, ...environment];
  return db.transaction((): Dashboard => {
    ensureProjectScope(db, project);
    const rows = new Map<string, Bucket>();
    function bucket(project: string, environment: string) {
      const key = JSON.stringify([project, environment]);
      const found = rows.get(key);
      if (found) return found;
      const value = {
        project,
        environment,
        open: 0,
        created: 0,
        regressed: 0,
        events: 0,
      };
      rows.set(key, value);
      return value;
    }
    const known = db
      .prepare(
        `SELECT p.slug AS project,k.environment FROM projects p JOIN project_ingest_keys k ON k.project_id=p.id WHERE ${where("k.environment")}`,
      )
      .all(...scope) as Pick<Bucket, "project" | "environment">[];
    for (const row of known) bucket(row.project, row.environment);
    const groups = db
      .prepare(
        `WITH grouped AS (
      SELECT DISTINCT i.id,i.generation,p.slug AS project,e.environment FROM issues i JOIN projects p ON p.id=i.project_id JOIN events e ON e.issue_id=i.id
      WHERE i.status='unresolved' AND ${where("e.environment")}
    ) SELECT g.project,g.environment,COUNT(*) AS open,
      SUM(CASE WHEN t.cause='created' THEN 1 ELSE 0 END) AS created,
      SUM(CASE WHEN t.cause='regressed' THEN 1 ELSE 0 END) AS regressed
      FROM grouped g LEFT JOIN webhook_outbox t ON t.issue_id=g.id AND t.generation=g.generation
        AND (t.environment=g.environment OR t.environment IS NULL) AND t.created_at>=? AND t.created_at<?
      GROUP BY g.project,g.environment`,
      )
      .all(...scope, from, asOf) as Omit<Bucket, "events">[];
    for (const { project, environment, open, created, regressed } of groups)
      Object.assign(bucket(project, environment), { open, created, regressed });
    const start = Date.parse(from);
    const activity = db
      .prepare(
        `SELECT p.slug AS project,e.environment,
      (unixepoch(e.received_at)*1000+CAST(substr(e.received_at,21,3) AS INTEGER)-?)/3600000 AS bin,COUNT(*) AS events
      FROM events e JOIN projects p ON p.id=e.project_id WHERE ${where("e.environment")} AND e.received_at>=? AND e.received_at<?
      GROUP BY p.slug,e.environment,bin`,
      )
      .all(BigInt(start), ...scope, from, asOf) as (Pick<
      Bucket,
      "project" | "environment" | "events"
    > & { bin: number })[];
    const bins = Array<number>(24).fill(0);
    for (const row of activity) {
      bucket(row.project, row.environment).events += row.events;
      bins[row.bin] = (bins[row.bin] ?? 0) + row.events;
    }
    const recent = readOperatorPage(db, {
      ...query,
      attention: null,
      activity: "received",
      limit: 5,
      sort: "last-desc",
      filters: { ...query.filters, from, to: asOf },
    }).items;
    const prod = (value: string) =>
      ["prod", "production"].includes(value.toLowerCase());
    return {
      v: 1,
      asOf,
      from,
      rows: [...rows.values()].sort(
        (a, b) =>
          Number(prod(b.environment)) - Number(prod(a.environment)) ||
          a.project.localeCompare(b.project) ||
          a.environment.localeCompare(b.environment),
      ),
      bins,
      recent,
    };
  })();
}
