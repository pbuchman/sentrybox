import { validAgentStatus, type AgentStatus } from "./agent-queue.js";
import { validRow, type OperatorRow } from "./operator-contract.js";
export interface DashboardBucket {
  project: string;
  environment: string;
  open: number;
  created: number;
  regressed: number;
  events: number;
  previousEvents?: number;
}

export interface DashboardIssue {
  agentStatus?: AgentStatus | null;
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
  rows: readonly DashboardBucket[];
  bins: readonly number[];
  recent: readonly OperatorRow[];
  priority?: readonly (DashboardIssue & { cause: "created" | "regressed" })[];
  frequent?: readonly DashboardIssue[];
}
const count = (value: unknown): value is number =>
  typeof value === "number" && Number.isSafeInteger(value) && value >= 0;
const date = (text: unknown): text is string =>
  typeof text === "string" &&
  Number.isFinite(Date.parse(text)) &&
  new Date(text).toISOString() === text;
export function parseDashboard(
  value: unknown,
  params: URLSearchParams,
): Dashboard {
  const data = value as Partial<Dashboard> | null;
  const projects = params.getAll("project"),
    env = params.getAll("environment");
  const inProject = (project: string) =>
    params.get("scope") === "all" || projects.includes(project);
  const inEnv = (environment: string) =>
    !env.length || env.includes(environment);
  function validRanking(
    list: readonly DashboardIssue[] | undefined,
    priority: boolean,
  ) {
    const { from, asOf } = data ?? {};
    if (!from || !asOf || !Array.isArray(list) || list.length > 5) return false;
    return (
      list.every(
        (row) =>
          row &&
          (row.agentStatus == null || validAgentStatus(row.agentStatus)) &&
          count(row.id) &&
          row.id > 0 &&
          typeof row.project === "string" &&
          !!row.project &&
          inProject(row.project) &&
          typeof row.environment === "string" &&
          !!row.environment &&
          inEnv(row.environment) &&
          count(row.generation) &&
          row.generation > 0 &&
          date(row.createdAt) &&
          (row.status === "resolved" || row.status === "unresolved") &&
          (priority
            ? row.status === "unresolved" &&
              (row.cause === "created" || row.cause === "regressed")
            : row.cause === undefined) &&
          (row.service === null || typeof row.service === "string") &&
          typeof row.title === "string" &&
          typeof row.matchingEventId === "string" &&
          !!row.matchingEventId &&
          ["error", "fatal", "warn"].includes(row.matchingLevel) &&
          count(row.matchingCount) &&
          row.matchingCount > 0 &&
          date(row.lastMatchingAt) &&
          row.lastMatchingAt >= from &&
          row.lastMatchingAt < asOf,
      ) && new Set(list.map((row) => row.id)).size === list.length
    );
  }
  // Old servers omit both rankings and the previous-day counts.
  const ranked = data?.priority !== undefined || data?.frequent !== undefined;
  if (
    !data ||
    data.v !== 1 ||
    !date(data.asOf) ||
    !date(data.from) ||
    Date.parse(data.asOf) - Date.parse(data.from) !== 86_400_000 ||
    (ranked &&
      (!validRanking(data.priority, true) ||
        !validRanking(data.frequent, false))) ||
    !Array.isArray(data.rows) ||
    data.rows.some(
      (row) =>
        !row ||
        typeof row.project !== "string" ||
        !inProject(row.project) ||
        typeof row.environment !== "string" ||
        !row.environment ||
        !inEnv(row.environment) ||
        ![row.open, row.created, row.regressed, row.events].every(count) ||
        (ranked
          ? !count(row.previousEvents)
          : row.previousEvents !== undefined) ||
        row.created + row.regressed > row.open,
    ) ||
    new Set(
      data.rows.map((row) => JSON.stringify([row.project, row.environment])),
    ).size !== data.rows.length ||
    !Array.isArray(data.bins) ||
    data.bins.length !== 24 ||
    !data.bins.every(count) ||
    data.bins.reduce((sum, n) => sum + n, 0) !==
      data.rows.reduce((sum, row) => sum + row.events, 0) ||
    !Array.isArray(data.recent) ||
    data.recent.length > 5 ||
    data.recent.some(
      (row) => !validRow(row, params) || !inEnv(row.source.environment),
    ) ||
    new Set(data.recent.map((row) => row.id)).size !== data.recent.length
  ) {
    throw new Error("Incompatible dashboard response. Refresh to try again.");
  }
  return data as Dashboard;
}
