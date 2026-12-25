import { z } from "zod";
import { badRequest, conflict } from "../api/query.js";
import {
  addresses,
  createDotStore,
  type DotBinding,
  type GoogleConfig,
} from "./grants.js";

export interface DotSettings {
  sender: string;
  recipient: string | null;
  connected: boolean;
  enabled: boolean;
  bindingVersion: number;
  lastSentAt: string | null;
}

const settingsChange = z.strictObject({
  bindingVersion: z.int().positive(),
  recipient: addresses.shape.recipient,
  enabled: z.boolean(),
});
export type SettingsChange = z.infer<typeof settingsChange>;

export function dotSettings(
  b: DotBinding,
  lastSentAt: string | null = null,
): DotSettings {
  return {
    sender: b.sender,
    recipient: b.recipient,
    connected: !!b.grant,
    enabled: b.enabled,
    bindingVersion: b.bindingVersion,
    lastSentAt,
  };
}

export function saveSettings(
  config: GoogleConfig,
  ownerKey: string,
  change: SettingsChange,
  lastSentAt?: (binding: DotBinding) => string | null,
): DotSettings {
  const parsed = settingsChange.safeParse(change);
  if (!parsed.success) throw badRequest("Invalid Dot settings");
  const { bindingVersion, recipient, enabled } = parsed.data;
  const updated = createDotStore(config).savePreferences(
    { ownerKey, bindingVersion },
    recipient,
    enabled,
  );
  if (!updated)
    throw conflict("Review the current Gmail connection and Dot settings");
  return dotSettings(updated, lastSentAt?.(updated));
}
