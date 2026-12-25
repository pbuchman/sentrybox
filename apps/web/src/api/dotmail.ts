import { validValidator, validDotId } from "./operator-contract.js";

const consoleOrigin = "https://sentrybox.intexuraos.cloud";
export const setupUrl = consoleOrigin + "/?settings=dot";
const root = "/api/operator/dotmail";
export interface Connection {
  sender: string;
  recipient: string | null;
  bindingVersion: number;
  connected: boolean;
  enabled: boolean;
  lastSentAt: string | null;
}
interface Decision {
  id: string;
  status: "assigned" | "unknown";
}
type Unavailable = { status: "unavailable"; instructions?: never };
export type DotSummary = Decision | Unavailable;
export type DotDetail =
  (Decision & { instructions: string | null }) | Unavailable;
export interface AssignInput {
  id: string;
  projectId: number;
  environment: string;
  eventId: string;
  bindingVersion: number;
  instructions: string | null;
}
export interface DotResult {
  id: string;
  outcome: "accepted" | "rejected" | "unknown";
  sentAt: string | null;
}
const positive = (n: unknown) =>
  typeof n === "number" && Number.isSafeInteger(n) && n > 0;
const text = (s: unknown): s is string =>
  typeof s === "string" && s.trim().length > 0;
const time = (s: unknown) =>
  text(s) && Number.isFinite(Date.parse(s)) && s.endsWith("Z");
const invalid = () => new Error("Cannot verify the Dotmail response.");
const address =
  /^[^\s@\p{Cc}\p{Bidi_Control}]+@[^\s@\p{Cc}\p{Bidi_Control}]+$/u;

export function validRecipient(value: unknown): value is string {
  return (
    text(value) &&
    value.length <= 254 &&
    /^(?!\.)(?!.*\.\.)[a-zA-Z0-9_'+.-]*[a-zA-Z0-9_+-]@dotmail\.com$/u.test(
      value,
    )
  );
}
function connection(value: unknown) {
  if (typeof value !== "object" || !value) throw invalid();
  if ("available" in value && value.available === false) return null;
  const c = value as Connection;
  if (
    !positive(c.bindingVersion) ||
    !text(c.sender) ||
    !address.test(c.sender) ||
    (c.recipient !== null && !validRecipient(c.recipient)) ||
    typeof c.connected !== "boolean" ||
    typeof c.enabled !== "boolean" ||
    (c.enabled && (!c.connected || !c.recipient)) ||
    (c.lastSentAt !== null && !time(c.lastSentAt))
  )
    throw invalid();
  return c;
}
export class DotmailError extends Error {
  constructor(
    public readonly status: number,
    public readonly code: string,
  ) {
    super("Dotmail request failed.");
  }
}

export type SettingsChange =
  "disconnect" | { recipient: string; enabled: boolean };
export interface DotmailApi {
  canConnect: boolean;
  status(signal: AbortSignal): Promise<Connection | null>;
  update(
    bindingVersion: number,
    change: SettingsChange,
  ): Promise<Connection | null>;
  connect(bindingVersion: number): Promise<string | null>;
  assignDot(
    issueId: number,
    validator: string,
    input: AssignInput,
  ): Promise<DotResult>;
}
export function createDotmailApi(fetcher: typeof fetch): DotmailApi {
  async function request(
    path: string,
    body?: object,
    signal?: AbortSignal,
    validator?: string,
  ) {
    signal?.throwIfAborted();
    if (validator !== undefined && !validValidator(validator)) throw invalid();
    if (body && !navigator.onLine) throw new Error("Offline");
    const response = await fetcher(path, {
      method: body ? "POST" : "GET",
      cache: "no-store",
      credentials: "same-origin",
      mode: "same-origin",
      redirect: "error",
      signal: signal ?? null,
      headers: {
        Accept: "application/json",
        ...(body && { "Content-Type": "application/json" }),
        ...(validator && { "If-Match": validator }),
      },
      ...(body && { body: JSON.stringify(body) }),
    });
    if (
      response.redirected ||
      !response.headers
        .get("content-type")
        ?.toLowerCase()
        .startsWith("application/json")
    )
      throw invalid();
    const value: unknown = await response.json();
    signal?.throwIfAborted();
    if (response.status !== 200) {
      const code = (value as { error?: { code?: unknown } } | null)?.error
        ?.code;
      throw new DotmailError(response.status, text(code) ? code : "");
    }
    return value;
  }
  return {
    canConnect: window.location.origin === consoleOrigin,
    async status(signal: AbortSignal) {
      return connection(await request(root, undefined, signal));
    },
    async update(bindingVersion: number, change: SettingsChange) {
      const command = typeof change === "string" ? change : "settings";
      return connection(
        await request(root + "/" + command, {
          bindingVersion,
          ...(typeof change === "object" && change),
        }),
      );
    },
    async connect(bindingVersion: number) {
      if (window.location.origin !== consoleOrigin) throw invalid();
      const result = (await request(root + "/connect", { bindingVersion })) as {
        url?: unknown;
      } | null;
      if (!text(result?.url)) throw invalid();
      const url = new URL(result.url);
      if (
        url.origin !== "https://accounts.google.com" ||
        url.pathname !== "/o/oauth2/v2/auth" ||
        url.searchParams.getAll("redirect_uri").length !== 1 ||
        url.searchParams.get("redirect_uri") !==
          consoleOrigin + "/auth/google/callback" ||
        url.searchParams.getAll("scope").length !== 1 ||
        url.searchParams.get("scope") !==
          "openid email https://www.googleapis.com/auth/gmail.send" ||
        url.searchParams.getAll("access_type").length !== 1 ||
        url.searchParams.get("access_type") !== "offline" ||
        url.username ||
        url.password ||
        url.hash
      )
        throw invalid();
      return url.href;
    },
    async assignDot(issueId, validator, input) {
      if (
        !positive(issueId) ||
        !validDotId(input.id) ||
        !validValidator(validator)
      )
        throw invalid();
      const result = (await request(
        "/api/issues/" + String(issueId) + "/dot",
        input,
        undefined,
        validator,
      )) as DotResult | null;
      if (
        !result ||
        result.id !== input.id ||
        !["accepted", "rejected", "unknown"].includes(result.outcome) ||
        (result.outcome === "accepted"
          ? !time(result.sentAt)
          : result.sentAt !== null)
      )
        throw invalid();
      return result;
    },
  };
}
