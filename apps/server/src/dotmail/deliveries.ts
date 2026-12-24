import { randomUUID } from "node:crypto";
import { z } from "zod";
import { conflict } from "../api/query.js";
import type { ErrorHubDatabase } from "../storage/database.js";
import type { BindingRef } from "./grants.js";
import {
  TEMPLATE_VERSION,
  noticeDigest,
  type Notice,
  type NoticeContext,
} from "./notice.js";

export const mailDecision = z.strictObject({
  bindingVersion: z.int().positive(),
  previewId: z.string().regex(/^[A-Za-z0-9_-]{43}$/u),
});
const send = mailDecision.extend({ revision: z.int().positive() });
export const sendDecision = z.union([
  send,
  send.extend({ deliveryId: z.uuid(), expectedAttempt: z.int().positive() }),
]);

interface Delivery {
  deliveryId: string;
  taskId: number;
  revision: number;
  bindingVersion: number;
  status: "pending" | "sending" | "accepted" | "unknown" | "rejected" | "held";
  attempt: number;
  reason: string | null;
  gmailId: string | null;
  sentAt: string | null;
  nextAttemptAt: string | null;
}

export function latestDelivery(
  db: ErrorHubDatabase,
  taskId: number,
  ownerKey: string,
) {
  return (
    db
      .prepare<[number, string], Delivery>(
        `SELECT delivery_id AS deliveryId,task_id AS taskId,task_revision AS revision,
       binding_version AS bindingVersion,status,attempt,reason,gmail_id AS gmailId,
       sent_at AS sentAt,next_attempt_at AS nextAttemptAt
     FROM agent_mail_deliveries WHERE task_id=? AND owner_key=? ORDER BY position DESC LIMIT 1`,
      )
      .get(taskId, ownerKey) ?? null
  );
}

export function holdBinding(db: ErrorHubDatabase, ref: BindingRef) {
  db.prepare(
    `UPDATE agent_mail_deliveries SET status='held',reason='binding_changed',next_attempt_at=NULL
    WHERE status='pending' AND owner_key=? AND binding_version=?`,
  ).run(ref.ownerKey, ref.bindingVersion);
}

// A verified preview is single-use. The caller owns the issue write lock from
// validator check through insertion, including verification of the owner.
export function queueDelivery(
  db: ErrorHubDatabase,
  { notice, context }: { notice: Notice; context: NoticeContext },
  now: Date,
  retry?: { deliveryId: string; expectedAttempt: number },
) {
  if (!db.inTransaction) throw new Error("Missing assignment transaction");
  const stale = () =>
    conflict("Review the current delivery and confirm a new preview");
  const { taskId, revision, occurrenceCount, previewedAt } = notice;
  const { ownerKey, bindingVersion } = context;
  // A new revision or connection still cannot race a live submission.
  if (
    db
      .prepare(
        "SELECT 1 FROM agent_mail_deliveries WHERE task_id=? AND status='sending'",
      )
      .get(taskId)
  )
    throw stale();
  const deliveryId = retry?.deliveryId ?? randomUUID();
  const values = {
    taskId,
    revision,
    ownerKey,
    bindingVersion,
    deliveryId,
    occurrenceCount,
    previewedAt,
    template: TEMPLATE_VERSION,
    digest: noticeDigest(notice, context, deliveryId),
    time: now.toISOString(),
  };
  if (retry) {
    const changed = db
      .prepare(
        `UPDATE agent_mail_deliveries SET
        attempt=attempt+1,limit_retries=0,status='pending',reason=NULL,next_attempt_at=@time,
        template_version=@template,digest=@digest,occurrence_count=@occurrenceCount,previewed_at=@previewedAt
      WHERE delivery_id=@deliveryId AND task_id=@taskId AND task_revision=@revision
        AND owner_key=@ownerKey AND binding_version=@bindingVersion AND attempt=@expected
        AND status IN ('held','rejected','unknown')`,
      )
      .run({ ...values, expected: retry.expectedAttempt });
    if (!changed.changes) throw stale();
  } else {
    const inserted = db
      .prepare(
        `INSERT INTO agent_mail_deliveries
      (delivery_id,task_id,task_revision,owner_key,binding_version,occurrence_count,
       previewed_at,template_version,digest,status,next_attempt_at)
      VALUES(@deliveryId,@taskId,@revision,@ownerKey,@bindingVersion,@occurrenceCount,
             @previewedAt,@template,@digest,'pending',@time)
      ON CONFLICT(task_id,task_revision,binding_version) DO NOTHING`,
      )
      .run(values);
    if (!inserted.changes) throw stale();
  }
  return latestDelivery(db, taskId, ownerKey)!;
}

export interface Claim extends BindingRef {
  deliveryId: string;
  taskId: number;
  revision: number;
  attempt: number;
  limitRetries: number;
  leaseOwner: string;
  leaseUntil: string;
  occurrenceCount: number;
  previewedAt: string;
  templateVersion: number;
  digest: string;
}

export function claimDelivery(
  db: ErrorHubDatabase,
  processId: string,
  now: Date,
) {
  // The provider deadline is 15s. A lost lease is not proof of rejection.
  const until = new Date(now.getTime() + 60000).toISOString();
  const time = now.toISOString();
  return db
    .transaction(() => {
      db.prepare(
        `UPDATE agent_mail_deliveries SET status='unknown',reason='interrupted',
        lease_owner=NULL,lease_until=NULL
      WHERE status='sending' AND lease_until<=?`,
      ).run(time);
      return db
        .prepare<[string, string, string], Claim>(
          `UPDATE agent_mail_deliveries
      SET status='sending',lease_owner=?,lease_until=?,next_attempt_at=NULL,reason=NULL
      WHERE position=(
        SELECT position FROM agent_mail_deliveries
        WHERE status='pending' AND next_attempt_at<=?
        ORDER BY next_attempt_at,position LIMIT 1
      )
      RETURNING delivery_id AS deliveryId,task_id AS taskId,task_revision AS revision,
        owner_key AS ownerKey,binding_version AS bindingVersion,attempt,limit_retries AS limitRetries,
        lease_owner AS leaseOwner,lease_until AS leaseUntil,occurrence_count AS occurrenceCount,
        previewed_at AS previewedAt,template_version AS templateVersion,digest`,
        )
        .get(processId, until, time);
    })
    .immediate();
}

const owned = `delivery_id=@deliveryId AND status='sending' AND attempt=@attempt
   AND lease_owner=@leaseOwner AND lease_until=@leaseUntil`;

export function claimBlocker(db: ErrorHubDatabase, claim: Claim, now: Date) {
  const row = db
    .prepare<Record<string, unknown>, { reason: string | null }>(
      `SELECT reason FROM agent_mail_deliveries WHERE ${owned}
    AND lease_until>@time AND task_id=@taskId AND task_revision=@revision
    AND binding_version=@bindingVersion AND owner_key=@ownerKey
    AND digest=@digest AND template_version=@templateVersion
    AND occurrence_count=@occurrenceCount AND previewed_at=@previewedAt`,
    )
    .get({ ...claim, time: now.toISOString() });
  if (row?.reason === null) return null;
  return row?.reason === "issue_unavailable" ? "issue_unavailable" : "changed";
}

type Result =
  | { status: "accepted"; gmailId: string; sentAt: string }
  | { status: "held" | "unknown" | "rejected"; reason: string }
  | { status: "pending"; reason: "rate_limited"; nextAttemptAt: string };

export function finishDelivery(
  db: ErrorHubDatabase,
  claim: Claim,
  result: Result,
) {
  db.prepare(
    `UPDATE agent_mail_deliveries SET status=@status,reason=@reason,
      gmail_id=@gmailId,sent_at=@sentAt,next_attempt_at=@nextAttemptAt,
      lease_owner=NULL,lease_until=NULL,attempt=attempt+@retry,limit_retries=limit_retries+@retry
    WHERE ${owned}`,
  ).run({
    ...claim,
    reason: null,
    gmailId: null,
    sentAt: null,
    nextAttemptAt: null,
    ...result,
    retry: Number(result.status === "pending"),
  });
}

export function nextWake(db: ErrorHubDatabase) {
  return db
    .prepare<[], { at: string | null }>(
      `SELECT MIN(at) AS at FROM (
    SELECT MIN(next_attempt_at) AS at FROM agent_mail_deliveries WHERE status='pending'
    UNION ALL SELECT MIN(lease_until) AS at FROM agent_mail_deliveries WHERE status='sending'
  )`,
    )
    .get()!.at;
}
