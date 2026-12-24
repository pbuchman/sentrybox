import { randomBytes } from "node:crypto";
import type { FastifyInstance, FastifyRequest } from "fastify";
import { z } from "zod";
import { forbidden, readAgentTaskById } from "../api/agent-queue-read.js";
import { withIssueMatch } from "../api/issue-validator.js";
import {
  badRequest,
  conflict,
  notFound,
  positiveId,
  PrivateApiError,
} from "../api/query.js";
import { dotmailCookie, operatorSession } from "../auth/guard.js";
import { INTERNET_ORIGIN } from "../config.js";
import type { ErrorHubDatabase } from "../storage/database.js";
import {
  holdBinding,
  latestDelivery,
  queueDelivery,
  sendDecision,
} from "./deliveries.js";
import { createGmail } from "./gmail.js";
import {
  createGrantStore,
  matches,
  modes,
  type Binding,
  type BindingRef,
  type GoogleConfig,
} from "./grants.js";
import type { Consent } from "./oauth.js";
import { createPreviews } from "./previews.js";
import { registerNoticeRead } from "./receiver.js";
import { createSender } from "./sender.js";

const path = "/api/operator/dotmail";
const unavailable = { v: 1, available: false };
const version = z.strictObject({ bindingVersion: z.int().positive() });
const mode = version.extend({ mode: modes, notifyByDefault: z.boolean() });
const stale = () =>
  conflict("Review the current Gmail connection before continuing");
const invalid = () => badRequest("Invalid Dotmail command");
function context({ ownerKey, bindingVersion }: BindingRef) {
  return { ownerKey, bindingVersion, consoleOrigin: new URL(INTERNET_ORIGIN) };
}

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
  const store = createGrantStore(config);
  const gmail = createGmail(config, options.request);
  const pending = new Map<string, PendingConsent>();
  function active() {
    const b = store.current();
    return b?.mode === "active" && b.grant ? context(b) : null;
  }
  const sender = createSender(database, active, gmail.sendNotice, now);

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
  function status(request: FastifyRequest) {
    const owner = session(request);
    if (!owner) return unavailable;
    const {
      sender,
      recipient,
      mode,
      grant,
      bindingVersion,
      notifyByDefault,
      reason,
      lastTest,
    } = owner.b;
    return {
      v: 1,
      available: true,
      sender,
      recipient,
      mode,
      bindingVersion,
      notifyByDefault,
      reason,
      lastTest,
      connected: !!grant,
      canConnect: owner.publicWeb && !grant,
      setupUrl: INTERNET_ORIGIN + "/?settings=django",
    };
  }
  const previews = createPreviews(database, now, (request, version) => {
    const { b, view } = requireOwner(request);
    if (b.bindingVersion !== version || b.mode !== "active" || !b.grant)
      throw stale();
    return { context: context(b), view };
  });
  async function connect(request: FastifyRequest, b: Binding) {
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
    store.change(b, (next) => {
      next.grant = token;
      next.mode = token ? "test" : "off";
      next.notifyByDefault = false;
      next.reason = token ? null : "authorization_denied";
      next.bindingVersion++;
    });
  }

  async function test(request: FastifyRequest, b: Binding) {
    if (!b.grant || b.mode === "off") throw stale();
    const date = now();
    const code = "SB-TEST-" + randomBytes(4).toString("hex").toUpperCase();
    // Reserve durably before any external operation. Unknown survives a crash.
    let allowed = false;
    const reserved = store.change(b, (next) => {
      if (
        !next.lastTest ||
        date.getTime() - Date.parse(next.lastTest.at) >= 60000
      ) {
        allowed = true;
        next.lastTest = { code, status: "unknown", at: date.toISOString() };
      }
    });
    if (!reserved) throw stale();
    if (!allowed)
      throw new PrivateApiError(
        429,
        "test_limit",
        "Wait one minute before sending another test",
      );
    const outcome = await gmail.sendTest(code, b, () => {
      const owner = session(request);
      return !!owner && matches(owner.b, b) && owner.b.lastTest?.code === code;
    });
    if (
      outcome.kind === "rejected" &&
      outcome.reason === "grant_store_unavailable"
    )
      throw new PrivateApiError(
        503,
        "grant_store_unavailable",
        "Gmail access could not be cleared. Check protected storage.",
      );
    const owner = requireOwner(request);
    if (owner.b.lastTest?.code === code) {
      store.change(owner.b, (next) => {
        if (next.lastTest?.code !== code) return;
        next.lastTest.status =
          outcome.kind === "held" ? "rejected" : outcome.kind;
        if (
          matches(next, b) &&
          outcome.kind === "rejected" &&
          outcome.reason === "unavailable"
        )
          next.reason = "unavailable";
        if (outcome.kind === "accepted") {
          next.lastTest.gmailId = outcome.id;
          if (matches(next, b)) next.reason = null;
        }
      });
    }
  }

  function register(app: FastifyInstance) {
    registerNoticeRead(app, { database, now, binding: store.noticeBinding });
    const taskPath = path + "/tasks/:id";
    app.get<{ Params: { id: string } }>(taskPath, async (request) => {
      const { b } = requireOwner(request);
      if (Object.keys(request.query as object).length) throw invalid();
      const id = positiveId(request.params.id, "task id");
      return database.transaction(() => {
        if (!readAgentTaskById(database, id, now()))
          throw notFound("Agent task not found");
        return { v: 1, delivery: latestDelivery(database, id, b.ownerKey) };
      })();
    });
    app.post<{ Params: { id: string } }>(
      taskPath + "/send",
      { bodyLimit: 1024 },
      async (request) => {
        requireOwner(request);
        const id = positiveId(request.params.id, "task id");
        const validator = request.headers["if-match"];
        if (!validator)
          throw new PrivateApiError(
            428,
            "issue_validator_required",
            "If-Match is required",
          );
        const input = sendDecision.safeParse(request.body);
        if (!input.success || Object.keys(request.query as object).length)
          throw invalid();
        const action = input.data;
        const issueId = readAgentTaskById(database, id, now())?.issueId;
        if (!issueId) throw notFound("Agent task not found");
        const delivery = withIssueMatch(database, issueId, validator, () => {
          const date = now();
          const task = readAgentTaskById(database, id, date);
          if (
            !task ||
            task.issueId !== issueId ||
            task.revision !== action.revision ||
            task.status !== "queued"
          )
            throw conflict("Review the current queued task before sending");
          const verified = previews.verifyPreview(
            request,
            task,
            action,
            "existing",
          );
          return queueDelivery(
            database,
            verified,
            date,
            "deliveryId" in action ? action : undefined,
          );
        });
        sender.wake();
        return { v: 1, delivery };
      },
    );

    for (const command of [
      "connect",
      "test",
      "disconnect",
      "mode",
      "preview",
    ] as const) {
      app.post(
        path + "/" + command,
        { bodyLimit: command === "preview" ? 16384 : 1024 },
        async (request, reply) => {
          const { b } = requireOwner(request);
          if (Object.keys(request.query as object).length) throw invalid();
          if (command === "preview") return previews.preview(request);
          if (command === "mode") {
            const input = mode.safeParse(request.body);
            if (!input.success) throw invalid();
            if (!b.grant || b.bindingVersion !== input.data.bindingVersion)
              throw stale();
            if (
              !store.change(b, (next) => {
                if (
                  next.mode !== input.data.mode ||
                  next.notifyByDefault !== input.data.notifyByDefault
                )
                  next.bindingVersion++;
                next.mode = input.data.mode;
                next.notifyByDefault = input.data.notifyByDefault;
              })
            )
              throw stale();
          } else {
            const input = version.safeParse(request.body);
            if (!input.success) throw invalid();
            if (input.data.bindingVersion !== b.bindingVersion) throw stale();
            if (command === "connect") {
              const result = await connect(request, b);
              reply.header("set-cookie", result.cookie);
              return { url: result.url };
            }
            if (command === "test") await test(request, b);
            // Google revocation also affects login grants in the shared project.
            // Disconnect only the dedicated local credential.
            if (
              command === "disconnect" &&
              !store.change(b, (next) => {
                next.mode = "off";
                next.grant = null;
                next.reason = null;
                next.notifyByDefault = false;
                next.bindingVersion++;
              })
            )
              throw stale();
          }
          const current = requireOwner(request);
          if (!matches(current.b, b)) holdBinding(database, b);
          return status(request);
        },
      );
    }
  }

  return {
    register,
    ...sender,
    status,
    complete,
    verifyPreview: previews.verifyPreview,
    sendNotice: gmail.sendNotice,
    owner(request: FastifyRequest) {
      const owner = session(request);
      return owner ? context(owner.b) : null;
    },
    active,
  };
}

export function registerDotmailRoutes(app: FastifyInstance, dotmail?: Dotmail) {
  app.get(path, async (request) => {
    if (Object.keys(request.query as object).length) throw invalid();
    return dotmail?.status(request) ?? unavailable;
  });
  if (dotmail) dotmail.register(app);
  else registerNoticeRead(app);
}
