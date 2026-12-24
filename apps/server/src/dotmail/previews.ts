import { randomBytes } from "node:crypto";
import type { FastifyRequest } from "fastify";
import { z } from "zod";
import { type AgentTask, readAgentTaskById } from "../api/agent-queue-read.js";
import { issueValidator, withIssueMatch } from "../api/issue-validator.js";
import { badRequest, conflict, PrivateApiError } from "../api/query.js";
import type { ErrorHubDatabase } from "../storage/database.js";
import { latestDelivery } from "./deliveries.js";
import {
  loadNotice,
  previewDigest,
  previewNotice,
  type NoticeContext,
  type NoticeSnapshot,
} from "./notice.js";

const id = z.int().positive();
const body = z.union([
  z.strictObject({
    bindingVersion: id,
    issueId: id,
    eventId: z.string().min(1).max(64),
    instructions: z.string().max(2000).nullable().optional(),
  }),
  z.strictObject({ bindingVersion: id, taskId: id, revision: id }),
]);
interface Approval {
  session: string;
  expires: number;
  validator: string;
  digest: string;
  snapshot: NoticeSnapshot;
  taskState: string;
  deliveryState: string | null;
  purpose: "enqueue" | "existing";
}
export interface Decision {
  previewId: string;
  bindingVersion: number;
}
export function createPreviews(
  db: ErrorHubDatabase,
  now: () => Date,
  authorize: (
    request: FastifyRequest,
    version: number,
  ) => { context: NoticeContext; view: string },
) {
  const pending = new Map<string, Approval>();
  // An old preview must not authorize a retry after an intervening attempt.
  function deliveryState(taskId: number, ownerKey: string) {
    const current = latestDelivery(db, taskId, ownerKey);
    return current
      ? [current.deliveryId, current.attempt, current.status].join(":")
      : null;
  }
  function taskState(issueId: number, generation: number, before?: number) {
    const row = db
      .prepare<
        [number, number, number],
        { id: number; revision: number; status: string }
      >(
        "SELECT id,revision,status FROM agent_tasks WHERE issue_id=? AND generation=? AND id<? ORDER BY id DESC LIMIT 1",
      )
      .get(issueId, generation, before ?? Number.MAX_SAFE_INTEGER);
    return JSON.stringify(row ?? null);
  }
  function preview(request: FastifyRequest) {
    const input = body.safeParse(request.body);
    if (!input.success) throw badRequest("Invalid preview request");
    const validator = request.headers["if-match"];
    if (!validator)
      throw new PrivateApiError(
        428,
        "issue_validator_required",
        "If-Match is required",
      );
    const data = input.data;
    const date = now();
    const target = "taskId" in data ? data : undefined;
    const issueId =
      "issueId" in data
        ? data.issueId
        : readAgentTaskById(db, data.taskId, date)?.issueId;
    if (!issueId) throw conflict("Review the current task before sending");
    return withIssueMatch(db, issueId, validator, () => {
      const { context, view } = authorize(request, data.bindingVersion);
      const draft = previewNotice(
        db,
        issueId,
        "eventId" in data ? data.eventId : undefined,
        "instructions" in data ? data.instructions : undefined,
        target?.taskId,
        target?.revision,
        date,
      );
      if ("reason" in draft)
        throw new PrivateApiError(409, draft.reason, draft.message);
      for (const [key, value] of pending)
        if (value.expires <= date.getTime()) pending.delete(key);
      if (pending.size >= 512)
        throw new PrivateApiError(
          429,
          "preview_limit",
          "Too many open previews",
        );
      const previewId = randomBytes(32).toString("base64url");
      const expires = date.getTime() + 300000;
      pending.set(previewId, {
        expires,
        validator,
        session: view,
        purpose: target ? "existing" : "enqueue",
        digest: previewDigest(draft, context, target),
        snapshot: {
          occurrenceCount: draft.occurrenceCount,
          previewedAt: draft.previewedAt,
        },
        taskState: taskState(issueId, draft.generation),
        deliveryState: target
          ? deliveryState(target.taskId, context.ownerKey)
          : null,
      });
      const {
        issueId: issue,
        generation,
        project,
        projectName,
        environment,
        eventId,
        occurredAt,
        occurrenceCount,
        previewedAt,
        release,
        exceptionType,
        description,
        instructions,
      } = draft;
      return {
        v: 1,
        previewId,
        expiresAt: new Date(expires).toISOString(),
        notice: {
          issueId: issue,
          generation,
          project,
          projectName,
          environment,
          eventId,
          occurredAt,
          occurrenceCount,
          previewedAt,
          release,
          exceptionType,
          description,
          instructions,
          ...(target
            ? { taskId: target.taskId, revision: target.revision }
            : {}),
        },
      };
    });
  }

  // Called inside withIssueMatch, after inserting the new task (or looking up
  // the existing one). No message text or raw session is held in the cache.
  function verifyPreview(
    request: FastifyRequest,
    task: AgentTask,
    decision: Decision,
    purpose: Approval["purpose"],
  ) {
    const { view, context } = authorize(request, decision.bindingVersion);
    const date = now();
    const approval = pending.get(decision.previewId);
    const stale = () =>
      conflict("Review the current message and confirm a new preview");
    if (
      !db.inTransaction ||
      !approval ||
      approval.session !== view ||
      approval.purpose !== purpose ||
      (purpose === "existing" &&
        approval.deliveryState !== deliveryState(task.id, context.ownerKey)) ||
      approval.expires <= date.getTime() ||
      approval.validator !== request.headers["if-match"] ||
      approval.validator !== issueValidator(db, task.issueId) ||
      approval.taskState !==
        taskState(
          task.issueId,
          task.generation,
          purpose === "enqueue" ? task.id : undefined,
        )
    )
      throw stale();
    const notice = loadNotice(
      db,
      task.id,
      task.revision,
      date,
      approval.snapshot,
    );
    if (
      "reason" in notice ||
      approval.digest !==
        previewDigest(
          notice,
          context,
          purpose === "existing" ? notice : undefined,
        )
    )
      throw stale();
    pending.delete(decision.previewId);
    return { notice, context };
  }
  return { preview, verifyPreview };
}
