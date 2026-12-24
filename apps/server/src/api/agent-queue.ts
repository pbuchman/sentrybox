import { createHash, randomBytes } from "node:crypto";
import type { FastifyInstance } from "fastify";
import { z } from "zod";
import { mailDecision, queueDelivery } from "../dotmail/deliveries.js";
import type { Dotmail } from "../dotmail/routes.js";
import type { ErrorHubDatabase } from "../storage/database.js";
import { withIssueMatch } from "./issue-validator.js";
import { badRequest, conflict, notFound, positiveId } from "./query.js";
import {
  forbidden,
  readAgentQueue,
  readAgentTask,
  readAgentTaskById,
  taskById,
  type AgentTask,
} from "./agent-queue-read.js";

export {
  readAgentTask,
  readAgentStatuses,
  type AgentTask,
  type AgentStatus,
} from "./agent-queue-read.js";

const leaseMs = 30 * 60_000;
const bodyLimit = 16 * 1024;
const idSchema = z.int().positive();
const label = z
  .string()
  .min(1)
  .max(1024)
  .refine((s) => s.trim() === s && !s.includes("\0"));
const note = z
  .string()
  .trim()
  .max(2000)
  .refine((s) => !s.includes("\0"))
  .optional();
const operatorAction = z.union([
  z.strictObject({
    action: z.literal("enqueue"),
    eventId: label,
    instructions: note,
    previousTaskId: idSchema.optional(),
    notifyDjango: mailDecision.optional(),
  }),
  z.strictObject({
    action: z.enum(["edit", "cancel", "retry"]),
    taskId: idSchema,
    revision: idSchema,
    instructions: note,
  }),
]);
const machineAction = z.enum(["claim", "progress", "block", "complete"]);
const machineBody = z.strictObject({
  project: label,
  environment: label,
  revision: idSchema,
  claimId: z
    .string()
    .regex(/^[A-Za-z0-9_-]{43}$/u)
    .optional(),
  message: note,
});

export function registerAgentQueueRoutes(
  app: FastifyInstance,
  db: ErrorHubDatabase,
  now: () => Date,
  dotmail?: Dotmail,
): void {
  app.get("/api/operator/agent-queue", async (request) => {
    const identity = request.identity;
    if (
      !identity ||
      (identity.kind === "machine" && identity.client !== "skill")
    )
      throw forbidden();
    return db.transaction(() =>
      readAgentQueue(db, request.query, identity.kind === "machine", now()),
    )();
  });
  app.get<{ Params: { id: string } }>(
    "/api/operator/agent-queue/:id",
    async (request) => {
      if (
        request.identity?.kind !== "local" &&
        request.identity?.kind !== "human"
      )
        throw forbidden();
      const id = positiveId(request.params.id, "task id");
      if (Object.keys(request.query as object).length)
        throw badRequest("Unexpected agent task filters");
      const task = readAgentTaskById(db, id, now());
      if (!task) throw notFound("Agent task not found");
      return { v: 1, task };
    },
  );
  app.post<{ Params: { id: string } }>(
    "/api/issues/:id/agent",
    { bodyLimit },
    async (request) => {
      if (
        request.identity?.kind !== "local" &&
        request.identity?.kind !== "human"
      )
        throw forbidden();
      const id = positiveId(request.params.id, "issue id");
      const validator = request.headers["if-match"];
      if (validator === undefined) throw badRequest("If-Match is required");
      const body = operatorAction.safeParse(request.body);
      if (!body.success || Object.keys(request.query as object).length)
        throw badRequest("Invalid agent task request");
      const decision =
        body.data.action === "enqueue" ? body.data.notifyDjango : undefined;
      const task = withIssueMatch(db, id, validator, () => {
        if (decision && !dotmail?.owner(request)) throw forbidden();
        const date = now();
        const task = changeTask(
          db,
          id,
          body.data,
          request.operatorName?.trim() || "Operator",
          date,
        );
        if (decision && dotmail) {
          queueDelivery(
            db,
            dotmail.verifyPreview(request, task, decision, "enqueue"),
            date,
          );
        }
        return task;
      });
      if (decision) dotmail?.wake();
      return { v: 1, task };
    },
  );
  app.post<{ Params: { id: string; action: string } }>(
    "/api/operator/agent-queue/:id/:action",
    { bodyLimit },
    async (request) => {
      const identity = request.identity;
      if (identity?.kind !== "machine" || identity.client !== "skill")
        throw forbidden();
      const id = positiveId(request.params.id, "task id");
      const body = machineBody.safeParse(request.body);
      const action = machineAction.safeParse(request.params.action);
      if (
        !body.success ||
        !action.success ||
        Object.keys(request.query as object).length ||
        (action.data === "claim") !== (body.data.claimId === undefined) ||
        (action.data === "block" && !body.data.message) ||
        (body.data.claimId && body.data.message?.includes(body.data.claimId))
      )
        throw badRequest("Invalid agent update");
      return db
        .transaction(() =>
          updateClaim(
            db,
            id,
            identity.id,
            { action: action.data, ...body.data },
            now(),
          ),
        )
        .immediate();
    },
  );
}

// withIssueMatch holds the write lock from validator comparison to commit.
function changeTask(
  db: ErrorHubDatabase,
  issueId: number,
  body: z.infer<typeof operatorAction>,
  requestedBy: string,
  now: Date,
): AgentTask {
  const issue = db
    .prepare<
      [number],
      { projectId: number; generation: number; status: string; enabled: number }
    >(
      "SELECT i.project_id AS projectId,i.generation,i.status,p.enabled FROM issues i JOIN projects p ON p.id=i.project_id WHERE i.id=?",
    )
    .get(issueId);
  if (!issue) throw notFound("Issue not found");
  if (issue.status !== "unresolved")
    throw conflict("Only open issues can be assigned");
  if (!issue.enabled && body.action !== "cancel") throw forbidden();
  const task = readAgentTask(db, issueId, issue.generation, now);
  const time = now.toISOString();
  if (body.action === "enqueue") {
    if (
      task?.id !== body.previousTaskId ||
      (task && task.status !== "cancelled" && task.status !== "deployed")
    )
      throw conflict("Review the current task before assigning this issue");
    // Operators may explicitly choose older evidence in the same issue.
    // Always bind the decision itself to the current open generation.
    const result = db
      .prepare(
        `INSERT INTO agent_tasks (
      project_id,environment,issue_id,generation,event_row_id,event_id,
      requested_by,requested_at,updated_at,instructions
    )
    SELECT project_id,environment,issue_id,?,id,event_id,?,?,?,?
    FROM events WHERE project_id=? AND event_id=? AND issue_id=?`,
      )
      .run(
        issue.generation,
        requestedBy,
        time,
        time,
        body.instructions || null,
        issue.projectId,
        body.eventId,
        issueId,
      );
    if (!result.changes)
      throw conflict(
        "Selected occurrence is no longer available for this issue",
      );
    return taskById(db, Number(result.lastInsertRowid), now);
  }
  if (!task || task.id !== body.taskId || task.revision !== body.revision)
    throw conflict("This task changed. Refresh before trying again.");
  if (
    task.status === "cancelled" ||
    task.status === "deployed" ||
    (task.status === "in_progress" && body.action !== "cancel") ||
    (body.action === "retry" && task.status !== "blocked")
  )
    throw conflict("Action unavailable for this task");
  const status =
    body.action === "cancel"
      ? "cancelled"
      : body.action === "retry"
        ? "queued"
        : task.status;
  db.prepare(
    `UPDATE agent_tasks SET status=?, revision=revision+1, updated_at=?, instructions=?,
    message=?, installation=NULL, claim_digest=NULL, lease_until=NULL WHERE id=?`,
  ).run(
    status,
    time,
    body.instructions === undefined
      ? task.instructions
      : body.instructions || null,
    body.action === "retry" ? null : task.message,
    task.id,
  );
  return taskById(db, task.id, now);
}

function digest(value: string) {
  return createHash("sha256").update(value).digest();
}

function updateClaim(
  db: ErrorHubDatabase,
  id: number,
  installation: string,
  body: z.infer<typeof machineBody> & { action: z.infer<typeof machineAction> },
  now: Date,
) {
  const time = now.toISOString();
  const claimId =
    body.action === "claim" ? randomBytes(32).toString("base64url") : undefined;
  const status =
    body.action === "block"
      ? "blocked"
      : body.action === "complete"
        ? "deployed"
        : "in_progress";
  const active = status === "in_progress";
  const guard = claimId
    ? "(status='queued' OR (status='in_progress' AND lease_until<=?))"
    : "status='in_progress' AND lease_until>? AND installation=? AND claim_digest=?";
  // Compare ownership, revision and expiry in the same write. Never persist
  // the raw claim token or take the installation identity from the caller.
  const result = db
    .prepare(
      `
    UPDATE agent_tasks SET revision=revision+1,status=?,updated_at=?,
      message=CASE WHEN ? THEN message ELSE ? END,
      installation=?,claim_digest=?,lease_until=?
    WHERE id=? AND revision=? AND environment=?
      AND project_id=(SELECT id FROM projects WHERE slug=? AND enabled=1)
      AND EXISTS (SELECT 1 FROM issues i WHERE i.id=agent_tasks.issue_id
        AND i.generation=agent_tasks.generation AND i.status='unresolved')
      AND ${guard}`,
    )
    .run(
      status,
      time,
      Number(body.action === "progress" && body.message === undefined),
      body.message || null,
      active ? installation : null,
      active ? digest(claimId ?? body.claimId!) : null,
      active ? new Date(now.getTime() + leaseMs).toISOString() : null,
      id,
      body.revision,
      body.environment,
      body.project,
      time,
      ...(claimId ? [] : [installation, digest(body.claimId!)]),
    );
  if (!result.changes)
    throw conflict(
      "Task, scope or claim has changed. Refresh before trying again.",
    );
  return { v: 1, task: taskById(db, id, now), ...(claimId ? { claimId } : {}) };
}
