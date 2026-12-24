import type { ErrorHubDatabase } from "../storage/database.js";
import { checkedQuery } from "./operator-query.js";
import {
  badRequest,
  parseFilters,
  positiveId,
  PrivateApiError,
} from "./query.js";

const statuses = [
  "queued",
  "in_progress",
  "blocked",
  "deployed",
  "cancelled",
] as const;
export type AgentStatus = (typeof statuses)[number];
export interface AgentTask {
  id: number;
  revision: number;
  issueId: number;
  generation: number;
  project: string;
  environment: string;
  eventId: string;
  status: AgentStatus;
  requestedBy: string;
  requestedAt: string;
  updatedAt: string;
  instructions: string | null;
  message: string | null;
  leaseUntil: string | null;
  evidenceAvailable: boolean;
  issueAvailable: boolean;
}

interface TaskRow extends Omit<
  AgentTask,
  "issueAvailable" | "evidenceAvailable"
> {
  issueAvailable: number;
  evidenceAvailable: number;
  title: string | null;
  occurrenceCount: number;
}

// Expiry is a read-time transition. A replacement claim changes the revision
// and installs a new token even when the same machine resumes the work.
export const taskStatusSql = `CASE WHEN t.status='in_progress' AND t.lease_until<=?
                   THEN 'queued' ELSE t.status END`;
const taskSql = `
  SELECT t.id, t.revision, t.issue_id AS issueId, t.generation, p.slug AS project,
         t.environment, t.event_id AS eventId, ${taskStatusSql} AS status,
         t.requested_by AS requestedBy, t.requested_at AS requestedAt,
         t.updated_at AS updatedAt, t.instructions, t.message, t.lease_until AS leaseUntil,
         e.id IS NOT NULL AS evidenceAvailable, i.id IS NOT NULL AS issueAvailable,
         i.title, COALESCE(i.occurrence_count, 0) AS occurrenceCount
    FROM agent_tasks t
    JOIN projects p ON p.id=t.project_id
    LEFT JOIN issues i ON i.id=t.issue_id AND i.project_id=t.project_id
    LEFT JOIN events e ON e.id=t.event_row_id AND e.issue_id=i.id
      AND e.event_id=t.event_id AND e.environment=t.environment`;

function taskFromRow(row: TaskRow): AgentTask {
  return {
    id: row.id,
    revision: row.revision,
    issueId: row.issueId,
    generation: row.generation,
    project: row.project,
    environment: row.environment,
    eventId: row.eventId,
    status: row.status,
    requestedBy: row.requestedBy,
    requestedAt: row.requestedAt,
    updatedAt: row.updatedAt,
    instructions: row.instructions,
    message: row.message,
    leaseUntil: row.status === "in_progress" ? row.leaseUntil : null,
    evidenceAvailable: Boolean(row.evidenceAvailable),
    issueAvailable: Boolean(row.issueAvailable),
  };
}

export function readAgentTask(
  db: ErrorHubDatabase,
  issueId: number,
  generation: number,
  now: Date,
): AgentTask | null {
  const row = db
    .prepare<[string, number, number], TaskRow>(
      `${taskSql} WHERE t.issue_id=? AND t.generation=? ORDER BY t.id DESC LIMIT 1`,
    )
    .get(now.toISOString(), issueId, generation);
  return row ? taskFromRow(row) : null;
}

export function readAgentTaskById(
  db: ErrorHubDatabase,
  id: number,
  now: Date,
): AgentTask | null {
  const row = db
    .prepare<[string, number], TaskRow>(`${taskSql} WHERE t.id=?`)
    .get(now.toISOString(), id);
  return row ? taskFromRow(row) : null;
}

export function taskById(
  db: ErrorHubDatabase,
  id: number,
  now: Date,
): AgentTask {
  const task = readAgentTaskById(db, id, now);
  if (!task) throw new Error("Missing agent task after update");
  return task;
}

export function readAgentStatuses(
  db: ErrorHubDatabase,
  issueIds: readonly number[],
  now: Date,
): Map<number, AgentStatus> {
  if (!issueIds.length) return new Map();
  const rows = db
    .prepare<[string, ...number[]], { id: number; status: AgentStatus }>(
      `SELECT i.id, ${taskStatusSql} AS status
       FROM issues i JOIN agent_tasks t ON t.id=(
         SELECT MAX(id) FROM agent_tasks WHERE issue_id=i.id AND generation=i.generation
       )
      WHERE i.id IN (${issueIds.map(() => "?").join(",")})`,
    )
    .all(now.toISOString(), ...issueIds);
  return new Map(rows.map(({ id, status }) => [id, status]));
}

export function forbidden(): PrivateApiError {
  return new PrivateApiError(403, "forbidden", "Access denied");
}

export function readAgentQueue(
  db: ErrorHubDatabase,
  raw: unknown,
  skill: boolean,
  now: Date,
) {
  const query = checkedQuery(raw, ["after"]);
  if (
    Object.keys(query).some(
      (key) =>
        !["project", "scope", "environment", "status", "after"].includes(key),
    )
  )
    throw badRequest("Unexpected agent queue filter");
  const { project, environment } = parseFilters({
    project: query.project,
    environment: query.environment,
  });
  const { scope, status, after } = query as Record<string, string>;
  if (skill && (scope !== undefined || typeof query.project !== "string"))
    throw forbidden();
  if (
    scope === "all"
      ? project.length > 0
      : !project.length ||
        (scope !== undefined && (scope !== "set" || project.length < 2)) ||
        (Array.isArray(query.project) &&
          project.length !== query.project.length) ||
        project.some((slug) => /\s/u.test(slug))
  )
    throw badRequest("Choose a project, a set of unique projects or All");
  if (status !== undefined && !statuses.some((s) => s === status))
    throw badRequest("Invalid agent status");

  const time = now.toISOString();
  const filters = ["t.id > ?"];
  const args: (string | number)[] = [
    time,
    after === undefined ? 0 : positiveId(after, "after"),
  ];
  if (project.length) {
    const placeholders = project.map(() => "?").join(",");
    const projects = db
      .prepare<string[], { id: number; enabled: number }>(
        `SELECT id,enabled FROM projects WHERE slug IN (${placeholders})`,
      )
      .all(...project);
    if (skill && !projects[0]?.enabled) throw forbidden();
    if (projects.length !== project.length)
      throw badRequest("Unknown project in scope");
    filters.push(`t.project_id IN (${placeholders})`);
    args.push(...projects.map((p) => p.id));
  }
  if (environment.length) {
    filters.push(`t.environment IN (${environment.map(() => "?").join(",")})`);
    args.push(...environment);
  }
  if (status !== undefined) {
    filters.push(`${taskStatusSql}=?`);
    args.push(time, status);
  }
  const rows = db
    .prepare<(string | number)[], TaskRow>(
      `${taskSql} WHERE ${filters.join(" AND ")} ORDER BY t.id LIMIT 101`,
    )
    .all(...args);
  const items = rows.slice(0, 100).map((row) => ({
    ...taskFromRow(row),
    title: row.title,
    occurrenceCount: row.occurrenceCount,
  }));
  return { v: 1, items, nextAfter: rows.length > 100 ? rows[99]!.id : null };
}
