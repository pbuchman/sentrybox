import type { ErrorHubDatabase } from "../storage/database.js";
import { findAlert, scanAlerts } from "./queue.js";
import type { MobilePush } from "./subscriptions.js";
export interface PushMessage {
  installationId: string;
  address: string;
  remainingLifetimeMs(): number;
  data: {
    alertId: string;
    installationBinding: string;
    project: string;
    environment: string;
    cause: "created" | "regressed";
  };
}
export type SendResult =
  | "accepted"
  | "retry"
  | "unregistered"
  | "rejected"
  | { kind: "retry"; retryAfterMs: number };
export type PushSender = (
  message: PushMessage,
  signal?: AbortSignal,
) => Promise<SendResult>;

export async function dispatchDue(
  db: ErrorHubDatabase,
  store: MobilePush,
  clock: () => Date,
  send: PushSender,
  signal?: AbortSignal,
) {
  const start = clock().getTime();
  if (signal?.aborted) return 0;
  store.gc(start);
  store.plan(scanAlerts(db, store.cursor(), start), start);
  let confirmed = 0;
  for (let n = 0; n < 40 && !signal?.aborted; n++) {
    const claimAt = clock().getTime();
    const item = store.claim(claimAt);
    if (!item) break;
    const transition = findAlert(db, item.alertId);
    if (!transition) {
      store.finish(item);
      continue;
    }
    let result: SendResult;
    try {
      result = await send(
        {
          installationId: item.installationId,
          address: item.address,
          remainingLifetimeMs() {
            const now = clock().getTime();
            if (
              signal?.aborted ||
              now >= item.until ||
              !store.stillEligible(item, now) ||
              !findAlert(db, item.alertId)
            )
              return 0;
            return item.until - now;
          },
          data: {
            alertId: item.alertId,
            installationBinding: item.binding,
            project: transition.project,
            environment: transition.environment,
            cause: transition.cause,
          },
        },
        signal,
      );
    } catch {
      result = "retry";
    }
    if (result === "accepted") confirmed++;
    if (result === "unregistered") store.dropAddress(item);
    // Retries are measured from the provider's response, not the claim.
    const responseAt = Math.max(claimAt, clock().getTime());
    const retry = typeof result === "object" ? result.retryAfterMs : 0;
    store.finish(
      item,
      typeof result === "object" || result === "retry"
        ? responseAt +
            Math.max(
              retry,
              Math.min(3_600_000, 60_000 * 2 ** Math.min(6, item.attempts - 1)),
            )
        : undefined,
    );
  }
  return confirmed;
}
