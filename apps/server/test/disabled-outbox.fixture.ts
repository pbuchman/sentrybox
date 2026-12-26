import { randomUUID } from "node:crypto";
import type { OutboxDraft } from "../src/storage/outbox-repository.js";

export function disabledOutbox(): OutboxDraft {
  return {
    deliveryId: randomUUID(),
    mode: "disabled",
    targetUrl: null,
    secretRef: null,
    signature: null,
    body: Buffer.from("{}"),
  };
}
