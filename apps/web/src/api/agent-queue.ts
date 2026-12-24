import type { Decision } from "./dotmail.js";
const statuses = [
  "queued",
  "in_progress",
  "blocked",
  "deployed",
  "cancelled",
] as const;
export type AgentStatus = (typeof statuses)[number];

export interface AgentTask {
  readonly id: number;
  readonly revision: number;
  readonly issueId: number;
  readonly generation: number;
  readonly project: string;
  readonly environment: string;
  readonly eventId: string;
  readonly status: AgentStatus;
  readonly requestedBy: string;
  readonly requestedAt: string;
  readonly updatedAt: string;
  readonly instructions: string | null;
  readonly message: string | null;
  readonly leaseUntil: string | null;
  readonly evidenceAvailable: boolean;
  readonly issueAvailable: boolean;
}
export interface AgentQueueItem extends AgentTask {
  readonly title: string | null;
  readonly occurrenceCount: number;
}
export interface AgentQueuePage {
  readonly v: 1;
  readonly items: readonly AgentQueueItem[];
  readonly nextAfter: number | null;
}

export type AgentAction =
  | {
      action: "enqueue";
      eventId: string;
      instructions?: string;
      previousTaskId?: number;
      notifyDjango?: Decision;
    }
  | {
      action: "edit" | "cancel" | "retry";
      taskId: number;
      revision: number;
      instructions?: string;
    };

export interface AgentApi {
  getAgentTask(id: number, signal: AbortSignal): Promise<AgentTask>;
  agentQueue(
    params: URLSearchParams,
    signal: AbortSignal,
  ): Promise<AgentQueuePage>;
  changeAgentTask(
    issueId: number,
    validator: string,
    action: AgentAction,
  ): Promise<AgentTask>;
}

const positive = (n: unknown): n is number =>
  typeof n === "number" && Number.isSafeInteger(n) && n > 0;
const text = (s: unknown): s is string =>
  typeof s === "string" && s.trim().length > 0;
const timestamp = (s: unknown) =>
  text(s) && Number.isFinite(Date.parse(s)) && new Date(s).toISOString() === s;
export function validAgentStatus(value: unknown): value is AgentStatus {
  return statuses.some((status) => status === value);
}
export function validAgentTask(value: unknown): value is AgentTask {
  const task = value as Partial<AgentTask> | null;
  return (
    !!task &&
    positive(task.id) &&
    positive(task.revision) &&
    positive(task.issueId) &&
    positive(task.generation) &&
    text(task.project) &&
    text(task.environment) &&
    text(task.eventId) &&
    validAgentStatus(task.status) &&
    text(task.requestedBy) &&
    timestamp(task.requestedAt) &&
    timestamp(task.updatedAt) &&
    (task.instructions === null || typeof task.instructions === "string") &&
    (task.message === null || typeof task.message === "string") &&
    (task.status === "in_progress"
      ? timestamp(task.leaseUntil)
      : task.leaseUntil === null) &&
    typeof task.issueAvailable === "boolean" &&
    typeof task.evidenceAvailable === "boolean" &&
    (!task.evidenceAvailable || task.issueAvailable)
  );
}

export function parseAgentPage(
  value: unknown,
  params: URLSearchParams,
): AgentQueuePage {
  const page = value as AgentQueuePage | null;
  const projects = params.getAll("project");
  const environments = params.getAll("environment");
  const status = params.get("status");
  const after = Number(params.get("after"));
  if (
    !page ||
    page.v !== 1 ||
    !Array.isArray(page.items) ||
    page.items.length > 100 ||
    !page.items.every(
      (item: AgentQueueItem, index: number) =>
        validAgentTask(item) &&
        item.id > (index === 0 ? after : page.items[index - 1]!.id) &&
        (params.get("scope") === "all" || projects.includes(item.project)) &&
        (!environments.length || environments.includes(item.environment)) &&
        (status === null || status === item.status) &&
        (item.title === null || typeof item.title === "string") &&
        Number.isSafeInteger(item.occurrenceCount) &&
        item.occurrenceCount >= 0,
    ) ||
    (page.nextAfter !== null &&
      (!positive(page.nextAfter) || page.nextAfter !== page.items.at(-1)?.id))
  )
    throw new Error("Incompatible agent queue. Refresh to try again.");
  return page;
}

export function parseAgentTask(value: unknown, id: number): AgentTask {
  const result = value as { v?: unknown; task?: unknown } | null;
  if (result?.v === 1 && validAgentTask(result.task) && result.task.id === id)
    return result.task;
  throw new Error("Could not verify the requested agent task.");
}

export function parseAgentChange(
  value: unknown,
  id: number,
  action: AgentAction,
): AgentTask {
  const result = value as { v?: unknown; task?: unknown } | null;
  const task = result?.task;
  if (
    result?.v === 1 &&
    validAgentTask(task) &&
    task.issueId === id &&
    (action.action === "enqueue"
      ? task.status === "queued" &&
        task.eventId === action.eventId &&
        task.id !== action.previousTaskId
      : task.id === action.taskId &&
        task.revision > action.revision &&
        (action.action === "cancel"
          ? task.status === "cancelled"
          : action.action === "retry"
            ? task.status === "queued"
            : task.status === "queued" || task.status === "blocked"))
  )
    return task;
  throw new Error("Unconfirmed agent queue change.");
}
