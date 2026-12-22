import type { ErrorHubDatabase } from "../storage/database.js";
import { findAlert, scanAlerts } from "./queue.js";
import type { MobilePush } from "./subscriptions.js";
export interface PushMessage {
  installationId: string;
  address: string;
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
  now: Date,
  send: PushSender,
  signal?: AbortSignal,
) {
  const time = now.getTime();
  if (signal?.aborted) return 0;
  store.gc(time);
  store.plan(scanAlerts(db, store.cursor(), time), time);
  let confirmed = 0;
  for (let n = 0; n < 40 && !signal?.aborted; n++) {
    const item = store.claim(time);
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
    const retry = typeof result === "object" ? result.retryAfterMs : 0;
    store.finish(
      item,
      typeof result === "object" || result === "retry"
        ? time +
            Math.max(
              retry,
              Math.min(3_600_000, 60_000 * 2 ** Math.min(6, item.attempts - 1)),
            )
        : undefined,
    );
  }
  return confirmed;
}
