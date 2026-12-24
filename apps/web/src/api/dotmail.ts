import { validValidator } from "./operator-contract.js";

const consoleOrigin = "https://sentrybox.intexuraos.cloud";
export const setupUrl = consoleOrigin + "/?settings=django";
const root = "/api/operator/dotmail";
export type Mode = "off" | "test" | "active";
export interface Connection {
  v: 1;
  available: true;
  bindingVersion: number;
  connected: boolean;
  canConnect: boolean;
  sender: string;
  recipient: string;
  setupUrl: string;
  mode: Mode;
  notifyByDefault: boolean;
  reason: string | null;
  lastTest: {
    code: string;
    at: string;
    status: "accepted" | "unknown" | "rejected" | "limited";
    gmailId?: string;
  } | null;
}
export interface Decision {
  bindingVersion: number;
  previewId: string;
}
export type PreviewTarget =
  | { issueId: number; eventId: string; instructions?: string }
  | { taskId: number; revision: number };
export interface Preview {
  v: 1;
  previewId: string;
  expiresAt: string;
  notice: {
    issueId: number;
    generation: number;
    project: string;
    projectName: string;
    environment: string;
    eventId: string;
    occurrenceCount: number;
    occurredAt: string;
    previewedAt: string;
    release: string | null;
    exceptionType: string | null;
    description: string;
    instructions: string | null;
    taskId?: number;
    revision?: number;
  };
}
export interface Delivery {
  deliveryId: string;
  taskId: number;
  revision: number;
  bindingVersion: number;
  attempt: number;
  status: "pending" | "sending" | "accepted" | "unknown" | "held" | "rejected";
  reason: string | null;
  gmailId: string | null;
  sentAt: string | null;
  nextAttemptAt: string | null;
}

const positive = (n: unknown) =>
  typeof n === "number" && Number.isSafeInteger(n) && n > 0;
const text = (s: unknown): s is string =>
  typeof s === "string" && s.trim().length > 0;
const nullable = (s: unknown) => s === null || text(s);
const time = (s: unknown) =>
  text(s) && Number.isFinite(Date.parse(s)) && s.endsWith("Z");
const invalid = () => new Error("Cannot verify the Dotmail response.");
const address =
  /^[^\s@\p{Cc}\p{Bidi_Control}]+@[^\s@\p{Cc}\p{Bidi_Control}]+$/u;

function connection(value: unknown) {
  const c = value as Connection | { v: 1; available: false } | null;
  if (c?.v === 1 && c.available === false) return null;
  if (
    c?.v !== 1 ||
    c.available !== true ||
    !positive(c.bindingVersion) ||
    !text(c.sender) ||
    !address.test(c.sender) ||
    !text(c.recipient) ||
    !address.test(c.recipient) ||
    !c.recipient.endsWith("@dotmail.com") ||
    typeof c.connected !== "boolean" ||
    typeof c.canConnect !== "boolean" ||
    typeof c.notifyByDefault !== "boolean" ||
    c.setupUrl !== setupUrl ||
    !["off", "test", "active"].includes(c.mode) ||
    !nullable(c.reason) ||
    (c.lastTest !== null &&
      (!c.lastTest ||
        !text(c.lastTest.code) ||
        !time(c.lastTest.at) ||
        !["accepted", "unknown", "limited", "rejected"].includes(
          c.lastTest.status,
        )))
  )
    throw invalid();
  return c;
}

function readPreview(value: unknown, target: PreviewTarget) {
  const p = value as Preview | null;
  const n = p?.notice;
  if (
    p?.v !== 1 ||
    !text(p.previewId) ||
    !/^[a-zA-Z0-9_-]{43}$/u.test(p.previewId) ||
    !time(p.expiresAt) ||
    !n ||
    !positive(n.issueId) ||
    !positive(n.generation) ||
    !positive(n.occurrenceCount) ||
    !text(n.eventId) ||
    !text(n.project) ||
    !text(n.projectName) ||
    !text(n.environment) ||
    !time(n.occurredAt) ||
    !time(n.previewedAt) ||
    !nullable(n.release) ||
    !nullable(n.exceptionType) ||
    !text(n.description) ||
    !nullable(n.instructions) ||
    ("taskId" in target
      ? n.taskId !== target.taskId || n.revision !== target.revision
      : n.issueId !== target.issueId ||
        n.eventId !== target.eventId ||
        n.taskId !== undefined ||
        n.revision !== undefined ||
        n.instructions !== (target.instructions ?? null))
  )
    throw invalid();
  return p;
}

function readDelivery(value: unknown, id: number) {
  const result = value as { v: 1; delivery: Delivery | null } | null;
  if (result?.v !== 1) throw invalid();
  const d = result.delivery;
  if (d === null) return null;
  if (
    !d ||
    d.taskId !== id ||
    !text(d.deliveryId) ||
    !positive(d.revision) ||
    !positive(d.bindingVersion) ||
    !positive(d.attempt) ||
    !["pending", "sending", "accepted", "unknown", "held", "rejected"].includes(
      d.status,
    ) ||
    !nullable(d.reason) ||
    (d.status === "accepted"
      ? !time(d.sentAt) || !text(d.gmailId)
      : d.sentAt !== null || d.gmailId !== null) ||
    (d.nextAttemptAt !== null && !time(d.nextAttemptAt))
  )
    throw invalid();
  return d;
}

export class DotmailError extends Error {
  constructor(
    public readonly status: number,
    public readonly code: string,
  ) {
    super("Dotmail request failed.");
  }
}

function taskPath(id: number) {
  if (!positive(id)) throw invalid();
  return "/tasks/" + String(id);
}

export type SettingsChange =
  "test" | "disconnect" | { mode: Mode; notifyByDefault: boolean };
export type DotmailApi = ReturnType<typeof createDotmailApi>;
export function createDotmailApi(fetcher: typeof fetch) {
  // Android serializes operator requests. Keep queued rows out of the
  // native bridge until a previous read actually settles, even on abort.
  let backgroundReads = 0;
  const waiting = new Set<() => void>();
  function waitForRead(signal: AbortSignal) {
    return new Promise<void>((resolve, reject) => {
      function cancel() {
        waiting.delete(start);
        reject(signal.reason);
      }
      function start() {
        waiting.delete(start);
        signal.removeEventListener("abort", cancel);
        resolve();
      }
      waiting.add(start);
      signal.addEventListener("abort", cancel, { once: true });
    });
  }

  async function request(
    path: string,
    body?: object,
    signal?: AbortSignal,
    validator?: string,
  ) {
    signal?.throwIfAborted();
    if (validator !== undefined && !validValidator(validator)) throw invalid();
    if (body && !navigator.onLine) throw new Error("Offline");
    const response = await fetcher(root + path, {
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
    async status(signal: AbortSignal) {
      return connection(await request("", undefined, signal));
    },
    async update(bindingVersion: number, change: SettingsChange) {
      const command = typeof change === "string" ? change : "mode";
      return connection(
        await request("/" + command, {
          bindingVersion,
          ...(typeof change === "object" && change),
        }),
      );
    },
    async connect(bindingVersion: number) {
      const result = (await request("/connect", { bindingVersion })) as {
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
        url.username ||
        url.password ||
        url.hash
      )
        throw invalid();
      return url.href;
    },
    async preview(
      bindingVersion: number,
      target: PreviewTarget,
      validator: string,
      signal: AbortSignal,
    ) {
      return readPreview(
        await request(
          "/preview",
          { bindingVersion, ...target },
          signal,
          validator,
        ),
        target,
      );
    },
    async delivery(
      id: number,
      signal: AbortSignal,
      priority: "interactive" | "background" = "interactive",
    ) {
      signal.throwIfAborted();
      if (priority === "background") {
        if (backgroundReads < 2) backgroundReads++;
        else await waitForRead(signal);
      }
      try {
        return readDelivery(await request(taskPath(id), undefined, signal), id);
      } finally {
        if (priority === "background") {
          const next = waiting.values().next().value;
          if (next) next();
          else backgroundReads--;
        }
      }
    },
    async send(
      id: number,
      revision: number,
      validator: string,
      decision: Decision,
      retry?: Delivery,
    ) {
      const value = await request(
        taskPath(id) + "/send",
        {
          revision,
          ...decision,
          ...(retry && {
            deliveryId: retry.deliveryId,
            expectedAttempt: retry.attempt,
          }),
        },
        undefined,
        validator,
      );
      const d = readDelivery(value, id);
      if (
        !d ||
        d.status !== "pending" ||
        d.revision !== revision ||
        d.bindingVersion !== decision.bindingVersion ||
        (retry &&
          (d.deliveryId !== retry.deliveryId ||
            d.attempt !== retry.attempt + 1))
      )
        throw invalid();
      return d;
    },
  };
}
