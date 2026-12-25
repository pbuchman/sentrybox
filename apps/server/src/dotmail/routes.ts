import { randomBytes } from "node:crypto";
import type { FastifyInstance, FastifyRequest } from "fastify";
import { z } from "zod";
import {
  badRequest,
  conflict,
  positiveId,
  PrivateApiError,
} from "../api/query.js";
import { dotmailCookie, operatorSession } from "../auth/guard.js";
import type { ErrorHubDatabase } from "../storage/database.js";
import { assignInput, createDotAssignments } from "./assign.js";
import { createGmail } from "./gmail.js";
import {
  activeRecipient,
  createDotStore,
  matches,
  type DotBinding,
  type BindingRef,
  type GoogleConfig,
} from "./grants.js";
import type { Consent } from "./oauth.js";
import { registerAssignmentRead, type AssignmentSource } from "./receiver.js";
import { dotSettings, saveSettings, type SettingsChange } from "./settings.js";

const path = "/api/operator/dotmail";
const unavailable = { available: false };
const version = z.strictObject({ bindingVersion: z.int().positive() });
const stale = () =>
  conflict("Review the current Gmail connection before continuing");
const forbidden = () =>
  new PrivateApiError(403, "forbidden", "Dot access denied");
const invalid = () => badRequest("Invalid Dot command");

interface PendingConsent extends BindingRef {
  view: string;
  binding: string;
  transaction: Consent;
  expires: number;
}
export type Dotmail = ReturnType<typeof createDotmail>;
export function createDotmail(
  database: ErrorHubDatabase,
  config: GoogleConfig,
  options: { request?: typeof fetch; now?: () => Date } = {},
) {
  const now = options.now ?? (() => new Date());
  const store = createDotStore(config);
  // Upgrade an existing grant before serving requests. Missing or damaged
  // storage disables Dot without preventing the operator console from starting.
  store.current();
  const gmail = createGmail(config, options.request);
  const pending = new Map<string, PendingConsent>();
  const { assignIssue, lastSentAt } = createDotAssignments(
    database,
    store,
    gmail,
    now,
  );
  function session(request: FastifyRequest) {
    const session = operatorSession(request);
    if (!session) return null;
    const b = store.current();
    if (
      !b ||
      b.issuer !== session.human.issuer ||
      b.sub !== session.human.sub ||
      b.sender !== session.email
    )
      return null;
    return { b, view: session.view, publicWeb: session.publicWeb };
  }
  function requireOwner(request: FastifyRequest) {
    const owner = session(request);
    if (!owner) throw forbidden();
    return owner;
  }
  async function connect(request: FastifyRequest, b: DotBinding) {
    const owner = requireOwner(request);
    if (!owner.publicWeb) throw forbidden();
    if (b.grant) throw stale();
    const { url, transaction } = await gmail.begin();
    const current = requireOwner(request);
    if (current.view !== owner.view || !matches(current.b, b)) throw stale();
    const time = now().getTime();
    for (const [key, value] of pending)
      if (value.expires <= time || value.view === current.view)
        pending.delete(key);
    if (pending.size >= 32)
      throw new PrivateApiError(
        429,
        "connection_limit",
        "Too many open connections",
      );
    const binding = randomBytes(32).toString("base64url");
    pending.set(transaction.state, {
      ownerKey: b.ownerKey,
      bindingVersion: b.bindingVersion,
      binding,
      transaction,
      view: current.view,
      expires: time + 600000,
    });
    return { url, cookie: dotmailCookie(binding) };
  }
  async function complete(request: FastifyRequest, url: URL, binding: string) {
    const state = url.searchParams.get("state") ?? "";
    const transaction = pending.get(state);
    if (!transaction || transaction.binding !== binding) return;
    pending.delete(state);
    const valid = () => {
      const owner = session(request);
      return owner?.publicWeb &&
        owner.view === transaction.view &&
        transaction.expires > now().getTime() &&
        matches(owner.b, transaction) &&
        !owner.b.grant
        ? owner.b
        : null;
    };
    const b = valid();
    if (!b) return;
    const token = await gmail.exchange(url, transaction.transaction, b);
    if (!valid()) return;
    store.setConsent(b, token);
  }

  const assignments: AssignmentSource = {
    database,
    binding: store.activeRecipient,
  };
  return {
    complete,
    assignments,
    recipient(request: FastifyRequest) {
      return activeRecipient(session(request)?.b ?? null);
    },
    status(request: FastifyRequest) {
      const owner = session(request);
      return owner ? dotSettings(owner.b, lastSentAt(owner.b)) : unavailable;
    },
    async configure(
      request: FastifyRequest,
      command: "settings" | "connect" | "disconnect",
    ) {
      const { b } = requireOwner(request);
      if (Object.keys(request.query as object).length) throw invalid();
      if (command === "settings")
        return saveSettings(
          config,
          b.ownerKey,
          request.body as SettingsChange,
          lastSentAt,
        );
      const input = version.safeParse(request.body);
      if (!input.success) throw invalid();
      if (input.data.bindingVersion !== b.bindingVersion) throw stale();
      if (command === "connect") return connect(request, b);
      // Google revocation also affects login grants in the shared project.
      // Disconnect only the dedicated local credential.
      const disconnected = store.disconnect(b);
      if (!disconnected) throw stale();
      return dotSettings(disconnected, lastSentAt(disconnected));
    },
    async assign(request: FastifyRequest<{ Params: { id: string } }>) {
      const { b, view } = requireOwner(request);
      const input = assignInput.safeParse(request.body);
      if (!input.success || Object.keys(request.query as object).length)
        throw invalid();
      const id = positiveId(request.params.id, "issue id");
      const stillOwner = () => {
        const owner = session(request);
        return owner?.view === view && owner.b.ownerKey === b.ownerKey;
      };
      const result = await assignIssue(
        id,
        request.headers["if-match"],
        input.data,
        b.ownerKey,
        stillOwner,
      );
      if (!stillOwner()) throw forbidden();
      return result;
    },
  };
}

export function registerDotmailRoutes(app: FastifyInstance, dotmail?: Dotmail) {
  registerAssignmentRead(app, dotmail?.assignments);
  app.get(path, async (request) => {
    if (Object.keys(request.query as object).length) throw invalid();
    return dotmail?.status(request) ?? unavailable;
  });
  for (const command of ["settings", "connect", "disconnect"] as const) {
    app.post(
      path + "/" + command,
      { bodyLimit: 1024 },
      async (request, reply) => {
        if (!dotmail) throw forbidden();
        const result = await dotmail.configure(request, command);
        if ("cookie" in result) {
          reply.header("set-cookie", result.cookie);
          return { url: result.url };
        }
        return result;
      },
    );
  }
  app.post<{ Params: { id: string } }>(
    "/api/issues/:id/dot",
    { bodyLimit: 16384 },
    async (request) => {
      if (!dotmail) throw forbidden();
      return dotmail.assign(request);
    },
  );
}
