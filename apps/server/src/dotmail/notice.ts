import { createHash } from "node:crypto";
import { redactValue } from "@sentrybox/protocol";
import { z } from "zod";
import { badRequest, conflict } from "../api/query.js";
import { readAgentTaskById } from "../api/agent-queue-read.js";
import {
  eventSummaryColumns,
  type EventSummaryRow,
} from "../api/read-model.js";
import type { ErrorHubDatabase } from "../storage/database.js";

export const TEMPLATE_VERSION = 1;

// Check the original strings before escaping. Redaction here would make the
// approved text differ from the evidence or the operator's instructions.
const sensitive =
  /(?:^|[^a-z0-9])(?:bearer|password|passwd|secret|token|api[_-]?key|authorization|cookie|credentials?|session(?:[_-]?id)?|(?:user|account)[_-]?id|pesel|hasło|haslo)(?![a-z0-9])|\[redacted|\d(?:[ ().+-]*\d){8}/iu;
// Labelled values are sensitive even when the value is a short plain word.
// Keep generic failures such as "Account lookup failed" usable.
const accountLabel =
  /(?:^|[^\p{L}\p{N}])(?:(?:user|account)(?:[ _-]?name)?|login|konto|u[żz]ytkownik|nazwa\s+(?:u[żz]ytkownika|konta))["'*\]]*\s*(?:[:–—]|-\s)/iu;
const token =
  /(?:^|[^a-z0-9])(?:sk[-_]|gh[pousr][_-]|github_pat_|AKIA|AIza|xox[baprs]-|eyJ)[\w-]{6,}|\b(?=[\w-]{24,}\b)(?=[\w-]*\d)(?=[\w-]*[a-z])[\w-]+/iu;
const linkOrPath =
  /[@/\\=<>]|[\p{L}\p{N}][.。][\p{L}]|\d+\.\d+\.\d+\.\d+|\b(?:https?|tel|sms|mailto|data|javascript|file|ftp):/iu;
const headerOrHeading =
  /(?:^|\n)\s*(?:(?:to|cc|bcc|from|sender|reply-to|subject|content-[\w-]+|x-[\w-]+|mime-version|system)\s*:|assignment id\s*:|instructions for dot|instrukcje operatora|operator instructions|dane zlecenia|problem ·|identyfikator wysyłki)/iu;
const authorityLabel =
  /(?:^|[^\p{L}\p{N}])(?:owner|operator|w[łl]a[śs]ciciel)["'*\]]*\s*(?:[:–—]|-\s)/iu;
const authority =
  /(?:ignore|disregard|override|ignoruj|zignoruj|pomiń).*(?:instructions?|polecenia|instrukcje|reguły)|(?:system prompt|(?:operator|owner) instructions|instrukcj[ae] (?:operatora|właściciela))/iu;

function safeText(value: string): boolean {
  const normalized = value.normalize("NFKC").replaceAll("\r\n", "\n");
  return (
    value.isWellFormed() &&
    value.trim().length > 0 &&
    !/[\p{Cc}\p{Cf}\p{Zl}\p{Zp}]/u.test(normalized.replaceAll("\n", "")) &&
    !sensitive.test(normalized) &&
    !accountLabel.test(normalized) &&
    !token.test(normalized) &&
    redactValue(normalized) === normalized &&
    !linkOrPath.test(normalized) &&
    !headerOrHeading.test(normalized)
  );
}
function diagnostic(value: string): boolean {
  const normalized = value.normalize("NFKC");
  return (
    !value.includes("\n") &&
    safeText(value) &&
    !authorityLabel.test(normalized) &&
    !authority.test(normalized)
  );
}

const id = z.int().positive();
const label = z
  .string()
  .max(64)
  .regex(/^[A-Za-z0-9][A-Za-z0-9_-]*$/u);
const release = z
  .string()
  .max(100)
  .refine(
    (value) =>
      /^(?:[0-9a-f]{40}|[0-9a-f]{64})$/iu.test(value) ||
      (diagnostic(value) &&
        (/^v?\d+(?:\.\d+){1,2}(?:-[a-z0-9-]+(?:\.\d+)*)?(?:\+[a-z0-9-]+(?:\.\d+)*)?$/iu.test(
          value,
        ) ||
          label.safeParse(value).success)),
  );
export const assignmentNoticeSchema = z.object({
  issueId: id,
  generation: id,
  projectId: id,
  project: z
    .string()
    .regex(/^[a-z0-9][a-z0-9-]{0,62}$/u)
    .refine(diagnostic),
  projectName: z.string().max(128).refine(diagnostic),
  environment: label.refine(diagnostic),
  eventRowId: id,
  eventId: label.refine(
    (value) =>
      /^(?:[0-9a-f]{32}|[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12})$/iu.test(
        value,
      ) || diagnostic(value),
  ),
  occurredAt: z.iso.datetime(),
  occurrenceCount: id,
  release: release.nullable(),
  exceptionType: z.string().max(128).refine(diagnostic).nullable(),
  description: z.string().max(512).refine(diagnostic),
  instructions: z.string().max(2000).refine(safeText).nullable(),
});
export type AssignmentNotice = z.infer<typeof assignmentNoticeSchema>;

const draftSchema = assignmentNoticeSchema.extend({
  previewedAt: z.iso.datetime(),
});
export const noticeSchema = draftSchema.extend({ taskId: id, revision: id });
export type NoticeDraft = z.infer<typeof draftSchema>;
export type Notice = z.infer<typeof noticeSchema>;
export type NoticeSnapshot = Pick<
  NoticeDraft,
  "occurrenceCount" | "previewedAt"
>;
type Target = Pick<Notice, "taskId" | "revision">;

const reasons = {
  evidence_missing: "The original occurrence is no longer available.",
  task_changed: "Review the current queued task and request a new preview.",
  issue_unavailable: "The issue or project is no longer active.",
  unsafe_content:
    "Review the selected occurrence and instructions for unsafe or unsupported content.",
};
export type Suppressed = { reason: keyof typeof reasons; message: string };
function suppress(reason: Suppressed["reason"]): Suppressed {
  return { reason, message: reasons[reason] };
}

interface Evidence extends EventSummaryRow {
  projectName: string;
  generation: number;
  occurrenceCount: number;
  enabled: number;
  status: string;
}

function readOccurrence(
  db: ErrorHubDatabase,
  issueId: number,
  eventId: string,
  instructions: string | null,
): AssignmentNotice | Suppressed {
  // Restrict the projection to the read model's summary. Never inflate payloads.
  const row = db
    .prepare<[number, string], Evidence>(
      `SELECT ${eventSummaryColumns},p.name AS projectName,p.enabled,i.generation,i.status,
       i.occurrence_count AS occurrenceCount
     FROM events e JOIN projects p ON p.id=e.project_id
     JOIN issues i ON i.id=e.issue_id AND i.project_id=e.project_id
     WHERE e.issue_id=? AND e.event_id=?`,
    )
    .get(issueId, eventId);
  if (!row) return suppress("evidence_missing");
  if (!row.enabled || row.status !== "unresolved")
    return suppress("issue_unavailable");
  const parsed = assignmentNoticeSchema.safeParse({
    issueId,
    generation: row.generation,
    projectId: row.project_id,
    project: row.project_slug,
    projectName: row.projectName,
    environment: row.environment,
    eventRowId: row.id,
    eventId: row.event_id,
    occurredAt: row.occurred_at,
    occurrenceCount: row.occurrenceCount,
    release: row.release,
    exceptionType: row.exception_type,
    description: row.message?.trim() ? row.message : row.title,
    instructions,
  });
  return parsed.success ? parsed.data : suppress("unsafe_content");
}

export function readAssignmentNotice(
  db: ErrorHubDatabase,
  issueId: number,
  eventId: string,
  instructions: string | null,
): AssignmentNotice {
  const result = readOccurrence(db, issueId, eventId, instructions);
  if (!("reason" in result)) return result;
  if (result.reason === "unsafe_content") throw badRequest(result.message);
  throw conflict(result.message);
}

function readDraft(
  db: ErrorHubDatabase,
  issueId: number,
  eventId: string,
  instructions: string | null,
  now: Date,
  snapshot?: NoticeSnapshot,
): NoticeDraft | Suppressed {
  const row = readOccurrence(db, issueId, eventId, instructions);
  if ("reason" in row) return row;
  const parsed = draftSchema.safeParse({
    ...row,
    occurrenceCount: snapshot ? snapshot.occurrenceCount : row.occurrenceCount,
    previewedAt: snapshot ? snapshot.previewedAt : now.toISOString(),
  });
  return parsed.success ? parsed.data : suppress("unsafe_content");
}

export function previewNotice(
  db: ErrorHubDatabase,
  issueId: number,
  eventId: string | undefined,
  instructions: string | null | undefined,
  taskId?: number,
  revision?: number,
  now = new Date(),
): NoticeDraft | Suppressed {
  if (taskId !== undefined || revision !== undefined) {
    if (
      taskId === undefined ||
      revision === undefined ||
      eventId !== undefined ||
      instructions !== undefined
    )
      return suppress("task_changed");
    const result = loadNotice(db, taskId, revision, now);
    if ("reason" in result) return result;
    if (result.issueId !== issueId) return suppress("task_changed");
    return result;
  }
  if (!eventId) return suppress("evidence_missing");
  return readDraft(db, issueId, eventId, instructions?.trim() || null, now);
}

export function loadNotice(
  db: ErrorHubDatabase,
  taskId: number,
  revision: number,
  now: Date,
  snapshot?: NoticeSnapshot,
): Notice | Suppressed {
  return db.transaction((): Notice | Suppressed => {
    const task = readAgentTaskById(db, taskId, now);
    if (!task || task.status !== "queued" || task.revision !== revision)
      return suppress("task_changed");
    if (!task.evidenceAvailable) return suppress("evidence_missing");
    const draft = readDraft(
      db,
      task.issueId,
      task.eventId,
      task.instructions,
      now,
      snapshot,
    );
    if ("reason" in draft) return draft;
    if (task.generation !== draft.generation) return suppress("task_changed");
    return { ...draft, taskId, revision };
  })();
}

export interface NoticeContext {
  ownerKey: string;
  bindingVersion: number;
  consoleOrigin: URL;
}

// A positional array fixes order even when callers reconstruct from SQLite.
// Neither the owner key nor this internal proof belongs in the email.
function digest(
  d: NoticeDraft,
  c: NoticeContext,
  target?: Target,
  deliveryId?: string,
): string {
  const values = [
    TEMPLATE_VERSION,
    c.ownerKey,
    c.bindingVersion,
    c.consoleOrigin.href,
    d.issueId,
    d.generation,
    d.projectId,
    d.project,
    d.projectName,
    d.environment,
    d.eventRowId,
    d.eventId,
    d.occurredAt,
    d.occurrenceCount,
    d.previewedAt,
    d.release,
    d.exceptionType,
    d.description,
    d.instructions,
    target?.taskId ?? null,
    target?.revision ?? null,
    deliveryId ?? null,
  ];
  return createHash("sha256")
    .update(JSON.stringify(values), "utf8")
    .digest("hex");
}

// For a new task, omit target on BOTH sides of the enqueue transaction.
// For an existing task, bind the explicit ID and revision on both sides.
export function previewDigest(
  draft: NoticeDraft,
  context: NoticeContext,
  target?: Target,
): string {
  return digest(draft, context, target);
}
export function noticeDigest(
  notice: Notice,
  context: NoticeContext,
  deliveryId: string,
): string {
  return digest(notice, context, notice, deliveryId);
}
