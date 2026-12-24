import { createHmac, randomBytes, timingSafeEqual } from "node:crypto";
import { isIP } from "node:net";
import { FixedWindowRateLimiter } from "../ingest/rate-limit.js";
import type { FastifyInstance, FastifyReply, FastifyRequest } from "fastify";
import {
  consoleDestination,
  GOOGLE_TRANSACTION_COOKIE,
  GoogleLoginError,
  googleTransactionCookie,
  type GoogleLogin,
} from "./google.js";
import {
  authorizeMobile,
  mobileAuthorization,
  MOBILE_TRANSACTION_COOKIE,
  registerMobileAuth,
} from "./mobile.js";
import { registerOperatorLibrary } from "./operator-library.js";
import { renderLogin, type LoginState } from "./login.js";
import { PROBE_IDS, type Machine, type MachineRegistry } from "./machines.js";
import {
  sessionView,
  type Human,
  type Sessions,
  type Viewer,
} from "./sessions.js";
import { isPreferencePatch } from "./operator-preferences.js";

export type AuthServices =
  | { readonly mode: "local" }
  | {
      readonly mode: "google";
      readonly google: GoogleLogin;
      readonly registry: MachineRegistry;
      readonly sessions: Sessions;
    };
export type AuthRuntime = AuthServices & {
  readonly dotmailCallback?: (
    request: FastifyRequest,
    url: URL,
    binding: string,
  ) => Promise<void>;
  readonly internetOperator?: boolean;
  readonly listener: "operator" | "worker";
  readonly origin: string;
};

declare module "fastify" {
  interface FastifyRequest {
    identity?: Human | Machine | { readonly kind: "local" } | null;
    mobileAuthenticated?: boolean;
    operatorName?: string;
  }
}

const mobileSessions = new WeakMap<FastifyRequest, string>();
export const mobileSessionId = (request: FastifyRequest) =>
  mobileSessions.get(request);

const SESSION = "__Host-sentrybox";
const MAIL_COOKIE = "__Host-sentrybox-dotmail";
export function dotmailCookie(value: string | null): string {
  return (
    MAIL_COOKIE +
    "=" +
    (value ?? "") +
    "; Path=/; Secure; HttpOnly; SameSite=Lax; Max-Age=" +
    (value === null ? "0" : "600")
  );
}

interface OperatorSession {
  human: Human;
  email: string;
  view: string;
  publicWeb: boolean;
}
// Expose only live, verified session evidence. Never pass a browser cookie,
// mobile token or session identifier to the mail service.
const operators = new WeakMap<FastifyRequest, () => OperatorSession | null>();
export function operatorSession(
  request: FastifyRequest,
): OperatorSession | null {
  return operators.get(request)?.() ?? null;
}

const ANONYMOUS = new Set([
  "/login",
  "/auth/google/start",
  "/auth/google/callback",
  "/auth/mobile/start",
]);
const SKILL_READS = new Set([
  "/api/projects",
  "/api/operator/issues",
  "/api/export",
  "/api/issues/:id/events/by-id",
  "/api/issues/:id",
]);
const WORKER_READS = new Set([
  "/api/0/projects/:org/:project/",
  "/api/0/organizations/:org/issues/:issueId/",
  "/api/0/organizations/:org/issues/:issueId/events/",
  "/api/0/organizations/:org/issues/:issueId/events/latest/",
  "/api/0/organizations/:org/issues/:issueId/events/:eventId/",
]);

const DEV_READS = new Set([
  ...SKILL_READS,
  ...WORKER_READS,
  "/api/issues",
  "/api/issues/:id/events",
  "/api/events/:id",
  "/api/events/:id/download",
  "/api/issues/:id/download",
  "/api/facets",
  "/api/system/status",
  "/api/operator/issues/:id/history",
  "/api/operator/project-counts",
]);

function allowed(
  machine: Machine,
  listener: AuthRuntime["listener"],
  request: FastifyRequest,
): boolean {
  const route = request.routeOptions.url;
  if (!route || route.includes("*")) return false;
  const read = request.method === "GET";
  if (machine.id === PROBE_IDS.selector)
    return (
      machine.client === "probe" &&
      listener === "worker" &&
      read &&
      route === "/health/probe-issue"
    );
  if (machine.client === "probe")
    return (
      machine.id === PROBE_IDS[listener] &&
      read &&
      (route === "/health/live" || route === "/health/ready")
    );
  if (listener === "worker")
    return machine.client === "worker" && read && WORKER_READS.has(route);
  switch (machine.client) {
    case "monitor":
      return read && (route === "/health/ready" || route === "/metrics");
    case "dev":
      return (read || request.method === "HEAD") && DEV_READS.has(route);
    case "skill":
      return (
        (read &&
          (SKILL_READS.has(route) ||
            route === "/api/operator/agent-queue" ||
            route === "/api/operator/dotmail/notices/:deliveryId")) ||
        (request.method === "POST" &&
          (route === "/api/issues/:id/resolve" ||
            route === "/api/operator/agent-queue/:id/:action"))
      );
    case "worker":
      return false;
  }
}

function deny(reply: FastifyReply, status: 401 | 403 | 415) {
  const [code, message] =
    status === 401
      ? ["unauthorized", "Authentication required"]
      : status === 403
        ? ["forbidden", "Access denied"]
        : ["json_required", "Mutation requests require application/json"];
  return reply.code(status).send({ error: { code, message } });
}

function cookie(request: FastifyRequest, name: string): string | undefined {
  const matches = request.headers.cookie
    ?.split(";")
    .map((value) => value.trim())
    .filter((value) => value.startsWith(name + "="));
  if (!matches?.length) return undefined;
  return matches.length === 1 ? matches[0]!.slice(name.length + 1) : "";
}

function sessionCookie(id: string | null): string {
  return (
    SESSION +
    "=" +
    (id ?? "") +
    "; Path=/; Secure; HttpOnly; SameSite=Lax; Max-Age=" +
    (id === null ? "0" : "2592000")
  );
}

// Keep only the console filters and occurrence selectors used by the web UI.
// Never round-trip provider callback parameters or arbitrary form data.
const NAVIGATION_PARAMS = new Set([
  "project",
  "scope",
  "status",
  "issueId",
  "query",
  "from",
  "to",
  "window",
  "attention",
  "activity",
  "dashboardOpen",
  "sort",
  "service",
  "environment",
  "release",
  "level",
  "issue",
  "agentTask",
  "event",
  "asOf",
]);

function loginDestination(value: string): string {
  const split = value.indexOf("?");
  if (split === -1 || value.includes("#")) return consoleDestination(value);
  // Discard unknown fields before validation. An escaped slash in a provider
  // code must not invalidate an otherwise valid console link.
  const path = value.slice(0, split);
  const fields = value
    .slice(split + 1)
    .split("&")
    .filter((field) => {
      const key = new URLSearchParams(field).keys().next().value;
      return (
        field === "settings=django" ||
        (key !== undefined && NAVIGATION_PARAMS.has(key))
      );
    });
  return consoleDestination(
    fields.length ? path + "?" + fields.join("&") : path,
  );
}

function loginLocation(state: LoginState, next: string): string {
  const query = new URLSearchParams();
  if (state !== "start") query.set("state", state);
  if (next !== "/") query.set("next", next);
  return query.size ? "/login?" + query.toString() : "/login";
}

function recovery(reply: FastifyReply, error: unknown, destination?: string) {
  const failure =
    error instanceof GoogleLoginError
      ? error
      : new GoogleLoginError("unavailable");
  return reply.redirect(
    loginLocation(
      failure.reason,
      destination ?? loginDestination(failure.next),
    ),
    303,
  );
}

export function installAuth(app: FastifyInstance, auth: AuthRuntime): void {
  app.decorateRequest("identity", null);
  if (auth.mode === "local") {
    app.addHook("onRequest", async (request) => {
      request.identity = { kind: "local" };
    });
    if (auth.listener === "operator")
      app.get("/auth/session", async () => ({ mode: "local" }));
    return;
  }
  if (auth.mode !== "google") throw new Error("Missing authentication profile");
  if (auth.internetOperator) {
    // The public tunnel sets CF-Connecting-IP. Keep a separate ceiling even
    // when client addresses change or the header is unavailable.
    const perClient = new FixedWindowRateLimiter(20, 10_000);
    const total = new FixedWindowRateLimiter(500, 10_000);
    const signIn = new Set([
      "/auth/google/start",
      "/auth/google/callback",
      "/auth/mobile/start",
      "/auth/mobile/exchange",
    ]);
    app.addHook("onRequest", async (request, reply) => {
      if (!signIn.has(request.routeOptions.url ?? "")) return;
      const ip = request.headers["cf-connecting-ip"];
      const client = typeof ip === "string" && isIP(ip) ? ip : request.ip;
      const now = Date.now();
      const local = perClient.consume(client, now);
      const decision = local.allowed ? total.consume("all", now) : local;
      if (!decision.allowed)
        return reply
          .code(429)
          .header("Retry-After", decision.retryAfterSeconds)
          .header("Cache-Control", "no-store")
          .send({
            error: { code: "rate_limited", message: "Try again later" },
          });
    });
  }
  const { sessions, google, registry, listener, origin } = auth;
  // A fresh in-memory key derives the same unpredictable token in every tab.
  // No session IDs or per-session CSRF state accumulate after expiry.
  const key = randomBytes(32);
  const csrf = (id: string) =>
    createHmac("sha256", key).update(id).digest("base64url");
  const ids = new WeakMap<FastifyRequest, string>();
  app.decorateRequest("mobileAuthenticated", false);
  function trackSession(
    request: FastifyRequest,
    id: string,
    type: "browser" | "mobile",
  ) {
    operators.set(request, () => {
      const human = sessions.read(id, type);
      const email = human && sessions.viewer(id, type)?.email;
      if (!human || !email) return null;
      return {
        human,
        email,
        view: sessionView(id),
        publicWeb: type === "browser" && auth.internetOperator === true,
      };
    });
  }
  // Persist only the operator's display name, never a session or account identifier.
  function setRequester(
    request: FastifyRequest,
    id: string,
    type: "mobile" | "browser",
  ) {
    trackSession(request, id, type);
    if (request.routeOptions.url !== "/api/issues/:id/agent") return;
    const name = sessions.viewer(id, type)?.name?.trim();
    if (name && !name.includes("@")) request.operatorName = name.slice(0, 100);
  }
  app.addHook("onRequest", async (request, reply) => {
    const authorization = request.headers.authorization;
    const id = cookie(request, SESSION);
    if (authorization !== undefined) {
      if (
        id !== undefined ||
        cookie(request, GOOGLE_TRANSACTION_COOKIE) !== undefined ||
        request.raw.rawHeaders.filter(
          (part, index) =>
            index % 2 === 0 && part.toLowerCase() === "authorization",
        ).length !== 1
      )
        return deny(reply, 401);
      const nativeToken = mobileAuthorization(authorization);
      if (nativeToken) {
        if (
          request.headers.cookie !== undefined ||
          request.headers.origin !== undefined
        )
          return deny(reply, 401);
        const human = sessions.read(nativeToken, "mobile");
        if (!human) return deny(reply, 401);
        if (listener !== "operator") return deny(reply, 403);
        authorizeMobile(request);
        ids.set(request, nativeToken);
        mobileSessions.set(request, nativeToken);
        request.identity = human;
        request.mobileAuthenticated = true;
        setRequester(request, nativeToken, "mobile");
        delete request.headers.authorization;
        return;
      }
      if (auth.internetOperator) return deny(reply, 401);
      const token = /^Bearer ([A-Za-z0-9_-]{43})$/u.exec(authorization)?.[1];
      const machine = token && registry.verify(token);
      if (!machine) return deny(reply, 401);
      if (!allowed(machine, listener, request)) return deny(reply, 403);
      request.identity = machine;
      delete request.headers.authorization;
      return;
    }
    const route = request.routeOptions.url;
    const path = request.url.split("?", 1)[0]!;
    if (
      listener === "operator" &&
      request.method === "GET" &&
      route &&
      ANONYMOUS.has(route) &&
      path === route
    )
      return;
    if (
      listener === "operator" &&
      route === "/auth/mobile/exchange" &&
      path === route &&
      request.method === "POST"
    ) {
      if (
        request.headers.cookie !== undefined ||
        request.headers.origin !== undefined
      )
        return deny(reply, 401);
      if (
        !/^application\/json(?:\s*;|$)/iu.test(
          request.headers["content-type"] ?? "",
        )
      )
        return deny(reply, 415);
      return;
    }
    if (route?.startsWith("/auth/mobile/")) return deny(reply, 401);
    const human = id && sessions.read(id);
    if (!human) {
      if (
        listener === "operator" &&
        request.method === "GET" &&
        request.headers.accept?.includes("text/html") &&
        (path === "/" || consoleDestination(path) !== "/")
      )
        return reply.redirect(
          loginLocation("start", loginDestination(request.url)),
          303,
        );
      return deny(reply, 401);
    }
    if (listener !== "operator") return deny(reply, 403);
    const view = request.headers["x-session-view"];
    if (view !== undefined && view !== sessionView(id)) {
      reply.header("x-session-changed", "1");
      // The old document must still stop. It may keep its route when
      // bootstrapping a fresh document for the very same operator.
      if (typeof view === "string" && sessions.replacesView(id, view))
        reply.header("x-session-renewed", "1");
      return deny(reply, 403);
    }
    if (route === "/auth/session" && !sessions.browserReady(id)) {
      reply.header("x-session-changed", "1");
    }
    if (request.method !== "GET" && request.method !== "HEAD") {
      if (request.headers.origin !== origin) return deny(reply, 403);
      if (
        !/^application\/json(?:\s*;|$)/iu.test(
          request.headers["content-type"] ?? "",
        )
      )
        return deny(reply, 415);
      const supplied = request.headers["x-csrf-token"];
      if (
        typeof supplied !== "string" ||
        !/^[a-zA-Z0-9_-]{43}$/u.test(supplied) ||
        !timingSafeEqual(Buffer.from(supplied), Buffer.from(csrf(id)))
      ) {
        reply.header("x-csrf-refresh", "required");
        return deny(reply, 403);
      }
    }
    if (route === "/auth/session/ready" && view === undefined)
      return deny(reply, 403);
    request.identity = human;
    ids.set(request, id);
    setRequester(request, id, "browser");
    delete request.headers.cookie;
    delete request.headers["x-csrf-token"];
    delete request.headers["x-session-view"];
  });

  if (listener !== "operator") return;
  registerOperatorLibrary(app, sessions);
  const mobile = registerMobileAuth(
    app,
    { google, sessions, origin },
    (request) => (request.mobileAuthenticated ? ids.get(request) : undefined),
  );
  app.get("/login", async (request, reply) => {
    const query = new URL(request.url, origin).searchParams;
    const state = query.get("state");
    return reply
      .type("text/html; charset=utf-8")
      .send(
        renderLogin(
          state === "denied" || state === "expired" || state === "unavailable"
            ? state
            : "start",
          loginDestination(query.get("next") ?? "/"),
        ),
      );
  });
  app.get("/auth/google/start", async (request, reply) => {
    const next = loginDestination(
      new URL(request.url, origin).searchParams.get("next") ?? "/",
    );
    try {
      const { url, binding } = await google.begin(next);
      return reply
        .header("set-cookie", googleTransactionCookie(binding))
        .redirect(url.href, 303);
    } catch (error) {
      return recovery(reply, error, next);
    }
  });
  app.get("/auth/google/callback", async (request, reply) => {
    const callback = new URL(request.url, origin);
    if (
      callback.searchParams
        .getAll("state")
        .some((s) => s.startsWith("dotmail."))
    ) {
      const id = cookie(request, SESSION);
      if (auth.internetOperator && id && auth.dotmailCallback) {
        trackSession(request, id, "browser");
        try {
          await auth.dotmailCallback(
            request,
            callback,
            cookie(request, MAIL_COOKIE) ?? "",
          );
        } catch {
          /* Leave the grant disabled. Never log the callback or provider errors. */
        }
      }
      return reply
        .header("set-cookie", dotmailCookie(null))
        .redirect("/?settings=django", 303);
    }
    if (
      await mobile.complete(
        callback,
        cookie(request, MOBILE_TRANSACTION_COOKIE) ?? "",
        reply,
      )
    )
      return reply;
    reply.header("set-cookie", googleTransactionCookie(null));
    try {
      const { human, viewer, next } = await google.finish(
        callback,
        cookie(request, GOOGLE_TRANSACTION_COOKIE) ?? "",
      );
      const id = sessions.issue(
        human.issuer,
        human.sub,
        viewer,
        cookie(request, SESSION),
      );
      return reply
        .header("set-cookie", sessionCookie(id))
        .redirect(loginDestination(next), 303);
    } catch (error) {
      return recovery(reply, error);
    }
  });
  app.get("/auth/session", async (request, reply) => {
    const id = ids.get(request)!;
    reply.header("x-session-view", sessionView(id));
    let viewer: Viewer | null;
    try {
      viewer = sessions.viewer(id);
    } catch {
      // The request guard already verified the session. Display data is optional.
      viewer = null;
    }
    return {
      mode: "google",
      accountKey: sessions.accountKey(request.identity as Human),
      csrf: csrf(id),
      viewer,
      preferences: sessions.preferences(id),
    };
  });
  app.post("/auth/session/ready", async (request, reply) => {
    if (!sessions.confirmBrowserReady(ids.get(request)!))
      return deny(reply, 401);
    return reply.code(204).send();
  });
  app.post("/auth/preferences", { bodyLimit: 4096 }, async (request, reply) => {
    if (!isPreferencePatch(request.body)) {
      return reply.code(400).send({
        error: {
          code: "invalid_preferences",
          message: "Invalid preference change",
        },
      });
    }
    if (!sessions.savePreferences(ids.get(request)!, request.body))
      return deny(reply, 401);
    return reply.code(204).send();
  });
  for (const action of ["activity", "logout", "logout-all"] as const) {
    app.post("/auth/" + action, async (request, reply) => {
      const id = ids.get(request)!;
      if (action === "activity") sessions.touch(id);
      else {
        if (action === "logout") sessions.revoke(id);
        else sessions.revokeSubject(id);
        reply.header("set-cookie", sessionCookie(null));
      }
      return reply.code(204).send();
    });
  }
}
