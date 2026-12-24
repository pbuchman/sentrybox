import { randomUUID } from "node:crypto";
import type { ErrorHubDatabase } from "../storage/database.js";
import {
  claimBlocker,
  claimDelivery,
  finishDelivery,
  nextWake,
  type Claim,
} from "./deliveries.js";
import type { createGmail, SendOutcome } from "./gmail.js";
import {
  loadNotice,
  noticeDigest,
  TEMPLATE_VERSION,
  type NoticeContext,
} from "./notice.js";
import { renderNotice } from "./render.js";

const reconciliationMs = 30_000;

export function createSender(
  db: ErrorHubDatabase,
  active: () => NoticeContext | null,
  sendNotice: ReturnType<typeof createGmail>["sendNotice"],
  now: () => Date,
) {
  const processId = randomUUID();
  const controller = new AbortController();
  const signal = controller.signal;
  let started = false;
  let timer: NodeJS.Timeout | undefined;
  let running: Promise<void> | undefined;

  // Reload the exact evidence and the claimed decision together. Also run this
  // synchronously after OAuth refresh, just before Gmail submission.
  function approved(claim: Claim) {
    const context = active();
    if (
      !context ||
      context.ownerKey !== claim.ownerKey ||
      context.bindingVersion !== claim.bindingVersion
    )
      return { reason: "binding_changed" } as const;
    return db.transaction(() => {
      const date = now();
      const reason = claimBlocker(db, claim, date);
      if (reason) return { reason };
      const notice = loadNotice(db, claim.taskId, claim.revision, date, claim);
      if ("reason" in notice) return notice;
      if (
        claim.templateVersion !== TEMPLATE_VERSION ||
        claim.digest !== noticeDigest(notice, context, claim.deliveryId)
      )
        return { reason: "preview_changed" } as const;
      return { notice, context };
    })();
  }

  function limited(claim: Claim, retryAfterMs: number) {
    // At most three submissions per approval. Only definite rate-limit
    // refusals can advance the attempt automatically.
    const delay = Math.max(retryAfterMs, 30000 * (claim.limitRetries + 1));
    const next = now().getTime() + delay;
    if (claim.limitRetries >= 2 || next > Date.parse("9999-12-31T23:59:59Z")) {
      finishDelivery(db, claim, { status: "rejected", reason: "rate_limited" });
      return;
    }
    db.transaction(() => {
      const check = approved(claim);
      finishDelivery(
        db,
        claim,
        "reason" in check
          ? { status: "held", reason: check.reason }
          : {
              status: "pending",
              reason: "rate_limited",
              nextAttemptAt: new Date(next).toISOString(),
            },
      );
    }).immediate();
  }

  async function dispatch() {
    const claim = claimDelivery(db, processId, now());
    if (!claim) return;
    const check = approved(claim);
    if ("reason" in check) {
      finishDelivery(db, claim, { status: "held", reason: check.reason });
      return;
    }
    const mail = renderNotice(
      check.notice,
      check.context.consoleOrigin,
      claim.deliveryId,
    );
    let holdReason: string | undefined;
    let result: SendOutcome;
    try {
      result = await sendNotice(mail, signal, claim, () => {
        const latest = approved(claim);
        if ("reason" in latest) holdReason = latest.reason;
        return holdReason === undefined && !signal.aborted;
      });
    } catch {
      result = { kind: "unknown", reason: "uncertain" };
    }
    // A provider response is evidence even if the task was cancelled in
    // flight. Only the exact claimed attempt may record it.
    if (!db.open) return;
    switch (result.kind) {
      case "accepted":
        finishDelivery(db, claim, {
          status: "accepted",
          gmailId: result.id,
          sentAt: now().toISOString(),
        });
        return;
      case "limited":
        limited(claim, result.retryAfterMs);
        return;
      case "held":
        finishDelivery(db, claim, {
          status: "held",
          reason: holdReason ?? result.reason,
        });
        return;
      default:
        finishDelivery(db, claim, {
          status: result.kind,
          reason: result.reason,
        });
    }
  }

  // Another process can claim work and disappear without waking this one.
  // Read only the indexed deadlines while idle. Enter a write transaction
  // only when there is a due approval or a lease to recover.
  async function reconcile() {
    const next = nextWake(db);
    if (!next) return reconciliationMs;
    const delay = Date.parse(next) - now().getTime();
    if (!Number.isFinite(delay)) return reconciliationMs;
    if (delay > 0) return delay;
    await dispatch();
    return 0;
  }

  function schedule(delay: number) {
    if (!started || signal.aborted || running) return;
    clearTimeout(timer);
    timer = setTimeout(
      () => {
        timer = undefined;
        running = reconcile()
          .then((delay) => {
            running = undefined;
            schedule(delay);
          })
          .catch(() => {
            // A storage fault must neither busy-loop nor retry an uncertain call.
            // Leave any live lease to expire before recovery.
            running = undefined;
            schedule(5000);
          });
      },
      Math.min(delay, reconciliationMs),
    );
    timer.unref();
  }

  function wake() {
    schedule(0);
  }
  function abort() {
    controller.abort();
    clearTimeout(timer);
  }
  return {
    wake,
    start(parent?: AbortSignal) {
      if (started || signal.aborted) return;
      started = true;
      if (parent?.aborted) return abort();
      parent?.addEventListener("abort", abort, { once: true, signal });
      wake();
    },
    async stop() {
      abort();
      await running;
    },
  };
}
