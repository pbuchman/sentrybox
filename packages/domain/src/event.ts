import type { NormalizedEventInput } from "@sentrybox/protocol";
import { createHash } from "node:crypto";
import { fingerprintEvent, type FingerprintResult } from "./fingerprint.js";

export interface ScopedIssueInput {
  readonly projectId: number;
  readonly event: NormalizedEventInput;
}

export interface ScopedIssueKey {
  readonly projectId: number;
  readonly fingerprintVersion: 2;
  readonly fingerprint: string;
}

/** Shared by live grouping and migration 011. The v1 hex digest is fixed-width. */
export function environmentFingerprintV2(
  digest: string,
  environment: string,
): string {
  if (
    !/^[a-f0-9]{64}$/.test(digest) ||
    typeof environment !== "string" ||
    environment.length === 0
  ) {
    throw new TypeError("Expected a v1 digest and verified environment");
  }
  return createHash("sha256")
    .update(digest, "ascii")
    .update(environment, "utf8")
    .digest("hex");
}

/** Call after verifying both project and exact environment against the ingest key. */
export function scopedIssueKey(input: ScopedIssueInput): ScopedIssueKey {
  const fingerprint = fingerprintEvent(input.event);
  if (typeof input.event.environment !== "string")
    throw new TypeError("Missing environment");
  return scopedIssueKeyForFingerprint(
    input.projectId,
    fingerprint,
    input.event.environment,
  );
}

export function scopedIssueKeyForFingerprint(
  projectId: number,
  fingerprint: FingerprintResult,
  environment: string,
): ScopedIssueKey {
  if (!Number.isSafeInteger(projectId) || projectId < 0) {
    throw new Error("projectId must be a non-negative safe integer");
  }
  return {
    projectId,
    fingerprintVersion: 2,
    fingerprint: environmentFingerprintV2(fingerprint.digest, environment),
  };
}
