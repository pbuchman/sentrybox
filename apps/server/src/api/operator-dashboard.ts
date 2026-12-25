import { readDotSummaries, type DotSummary } from "./dot-status.js";
import type { DotRecipient } from "../dotmail/grants.js";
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
  previousEvents: number;
}

export interface DashboardIssue {
  dot?: DotSummary;
  id: number;
  project: string;
  generation: number;
  createdAt: string;
  status: "unresolved" | "resolved";
  environment: string;
  service: string | null;
  title: string;
  matchingLevel: OperatorRow["matchingLevel"];
  matchingCount: number;
  matchingEventId: string;
  lastMatchingAt: string;
}
export interface Dashboard {
  v: 1;
  asOf: string;
  from: string;
  rows: Bucket[];
  bins: number[];
  recent: readonly OperatorRow[];
  priority: readonly (DashboardIssue & { cause: "created" | "regressed" })[];
  frequent: readonly DashboardIssue[];
}

export function readDashboard(
  db: ErrorHubDatabase,
  query: OperatorQuery,
  recipient?: DotRecipient | null,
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
        previousEvents: 0,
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
      .all(...scope, from, asOf) as Omit<Bucket, "events" | "previousEvents">[];
    for (const { project, environment, open, created, regressed } of groups)
      Object.assign(bucket(project, environment), { open, created, regressed });
    const start = Date.parse(from) - 86_400_000;
    const activity = db
      .prepare(
        `SELECT p.slug AS project,e.environment,
      (unixepoch(e.received_at)*1000+CAST(substr(e.received_at,21,3) AS INTEGER)-?)/3600000 AS bin,COUNT(*) AS events
      FROM events e JOIN projects p ON p.id=e.project_id WHERE ${where("e.environment")} AND e.received_at>=? AND e.received_at<?
      GROUP BY p.slug,e.environment,bin`,
      )
      .all(
        BigInt(start),
        ...scope,
        new Date(start).toISOString(),
        asOf,
      ) as (Pick<Bucket, "project" | "environment" | "events"> & {
      bin: number;
    })[];
    const bins = Array<number>(24).fill(0);
    for (const row of activity) {
      const target = bucket(row.project, row.environment);
      if (row.bin < 24) target.previousEvents += row.events;
      else {
        target.events += row.events;
        bins[row.bin - 24] = (bins[row.bin - 24] ?? 0) + row.events;
      }
    }
    // Rank the whole 24h selection before truncating either list. Match
    // operator-list's (received_at, event_id) tie-break for exact drill-down.
    const ranked = db
      .prepare(
        `
      WITH matches AS (
        SELECT e.issue_id, COUNT(*) AS matchingCount,
               CASE MAX(CASE e.level WHEN 'fatal' THEN 3 WHEN 'error' THEN 2 ELSE 1 END)
                 WHEN 3 THEN 'fatal' WHEN 2 THEN 'error' ELSE 'warn' END AS matchingLevel,
               MAX(e.received_at || e.event_id) AS latest
        FROM events e JOIN projects p ON p.id=e.project_id
        WHERE ${where("e.environment")} AND e.received_at>=? AND e.received_at<?
        GROUP BY e.issue_id
      ), candidates AS MATERIALIZED (
        SELECT i.id,p.slug AS project,i.generation,i.created_at AS createdAt,i.status,
               e.environment,e.service,e.title,m.matchingCount,m.matchingLevel,
               e.event_id AS matchingEventId,e.received_at AS lastMatchingAt,t.cause
        FROM matches m JOIN issues i ON i.id=m.issue_id JOIN projects p ON p.id=i.project_id
        JOIN events e ON e.project_id=i.project_id AND e.event_id=substr(m.latest,25)
        LEFT JOIN webhook_outbox t ON t.issue_id=i.id AND t.generation=i.generation
          AND (t.environment=e.environment OR t.environment IS NULL)
          AND t.created_at>=? AND t.created_at<?
      ), urgent AS (
        SELECT * FROM candidates WHERE status='unresolved' AND cause IS NOT NULL
        ORDER BY lower(environment) IN ('prod','production') DESC,
          cause='regressed' DESC, matchingCount DESC, lastMatchingAt DESC, id DESC
        LIMIT 5
      ), frequent AS (
        SELECT * FROM candidates ORDER BY matchingCount DESC,lastMatchingAt DESC,id DESC LIMIT 5
      )
      SELECT * FROM (
        SELECT 'priority' AS section,* FROM urgent
        UNION ALL SELECT 'frequent' AS section,* FROM frequent
      ) ORDER BY section,
        (section='priority' AND lower(environment) IN ('prod','production')) DESC,
        (section='priority' AND cause='regressed') DESC,
        matchingCount DESC,lastMatchingAt DESC,id DESC
    `,
      )
      .all(...scope, from, asOf, from, asOf) as (DashboardIssue & {
      section: "priority" | "frequent";
      cause: "created" | "regressed" | null;
    })[];
    const priority: (DashboardIssue & { cause: "created" | "regressed" })[] =
      [];
    const frequent: DashboardIssue[] = [];
    const statuses = readDotSummaries(
      db,
      ranked.map((row) => row.id),
      recipient,
    );
    for (const { section, cause, ...item } of ranked) {
      const dot = statuses.get(item.id);
      if (dot) item.dot = dot;
      if (section === "frequent") frequent.push(item);
      else if (cause) priority.push({ ...item, cause });
    }
    const recent = readOperatorPage(
      db,
      {
        ...query,
        attention: null,
        activity: "received",
        limit: 5,
        sort: "last-desc",
        filters: { ...query.filters, from, to: asOf },
      },
      recipient,
    ).items;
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
      priority,
      frequent,
    };
  })();
}
