import { createHash, randomBytes, timingSafeEqual } from "node:crypto";
import type { FastifyInstance, FastifyReply, FastifyRequest } from "fastify";
import type { GoogleLogin, GoogleLoginError } from "./google.js";
import type { Human, Sessions, Viewer } from "./sessions.js";
import { PrivateApiError } from "../api/query.js";

const APP_CALLBACK = "com.sentrybox.mobile:/oauth/callback";
export const MOBILE_TRANSACTION_COOKIE = "__Host-sentrybox-mobile-login";
const MAX_PENDING = 256;
const BROWSER_MS = 600_000;
const CODE_MS = 60_000;
const token = /^[a-zA-Z0-9_-]{43}$/u;
const statePattern = /^[a-zA-Z0-9_-]{43,128}$/u;
const verifierPattern = /^[a-zA-Z0-9._~-]{43,128}$/u;
const json = /^application\/json(?:\s*;|$)/iu;

const reads = new Set([
  "/auth/mobile/session",
  "/auth/library",
  "/api/mobile/subscriptions",
  "/api/mobile/alerts/:id",
  "/api/mobile/preview/index.json",
  "/api/mobile/preview/assets/:filename",
  "/api/projects",
  "/api/operator/projects/:id/ingest-state",
  "/api/operator/issues",
  "/api/operator/dashboard",
  "/api/operator/agent-queue",
  "/api/operator/dotmail",
  "/api/operator/dotmail/tasks/:id",
  "/api/operator/issues/:id/history",
  "/api/operator/project-counts",
  "/api/issues/:id",
  "/api/issues/:id/events",
  "/api/issues/:id/events/by-id",
  "/api/events/:id",
  "/api/facets",
  "/api/system/status",
]);
const writes = new Set([
  "/auth/mobile/activity",
  "/auth/mobile/logout",
  "/auth/mobile/logout-all",
  "/api/issues/:id/agent",
  "/api/operator/dotmail/preview",
  "/api/operator/dotmail/test",
  "/api/operator/dotmail/mode",
  "/api/operator/dotmail/disconnect",
  "/api/operator/dotmail/tasks/:id/send",
  "/api/issues/:id/resolve",
  "/api/issues/:id/reopen",
]);

export function authorizeMobile(request: FastifyRequest): void {
  const route = request.routeOptions.url;
  if (route?.startsWith("/api/operator/dotmail")) {
    const id = (request.params as { id?: string }).id;
    if (
      (id !== undefined &&
        (!/^[1-9]\d*$/u.test(id) || !Number.isSafeInteger(Number(id)))) ||
      request.url !== route.replace(":id", id ?? "")
    ) {
      throw new PrivateApiError(403, "forbidden", "Access denied");
    }
  }
  if (route && request.method === "GET" && reads.has(route)) return;
  if (
    !route ||
    !(
      (request.method === "POST" && writes.has(route)) ||
      (request.method === "PUT" &&
        [
          "/auth/library",
          "/api/mobile/subscriptions",
          "/api/mobile/device",
        ].includes(route)) ||
      (request.method === "DELETE" && route === "/api/mobile/device")
    )
  ) {
    throw new PrivateApiError(403, "forbidden", "Access denied");
  }
  if (!json.test(request.headers["content-type"] ?? "")) {
    throw new PrivateApiError(
      415,
      "json_required",
      "Mutation requests require application/json",
    );
  }
  if (
    (route.startsWith("/api/issues/") ||
      route === "/api/operator/dotmail/preview" ||
      route === "/api/operator/dotmail/tasks/:id/send") &&
    request.headers["if-match"] === undefined
  ) {
    throw new PrivateApiError(
      428,
      "issue_validator_required",
      "Refresh before changing the issue status",
    );
  }
}

export function mobileAuthorization(value: string): string | undefined {
  const match = /^SentryBox-Mobile ([a-zA-Z0-9_-]{43})$/u.exec(value);
  return match?.[1];
}

function transactionCookie(binding: string | null): string {
  return `${MOBILE_TRANSACTION_COOKIE}=${binding ?? ""}; Path=/; Secure; HttpOnly; SameSite=Lax; Max-Age=${binding === null ? 0 : BROWSER_MS / 1000}`;
}

function appLocation(
  state: string,
  result: { code: string } | { error: string },
): string {
  return (
    APP_CALLBACK + "?" + new URLSearchParams({ state, ...result }).toString()
  );
}

function safeEqual(a: string, b: string): boolean {
  const left = Buffer.from(a),
    right = Buffer.from(b);
  return left.length === right.length && timingSafeEqual(left, right);
}

interface BrowserTransaction {
  challenge: string;
  state: string;
  binding: string;
  expires: number;
}
interface ExchangeCode {
  challenge: string;
  human: Human;
  viewer: Viewer;
  expires: number;
}

const digest = (value: string) =>
  createHash("sha256").update(value).digest("base64url");
function unauthorized(reply: FastifyReply) {
  return reply.code(401).send({
    error: { code: "unauthorized", message: "Authentication required" },
  });
}

// Owns only the native arm of the existing Google callback. No web cookie is
// minted and neither account data nor the resulting session crosses the URI.
export function registerMobileAuth(
  app: FastifyInstance,
  {
    google,
    sessions,
    origin,
  }: { google: GoogleLogin; sessions: Sessions; origin: string },
  sessionId: (request: FastifyRequest) => string | undefined,
) {
  const browser = new Map<string, BrowserTransaction>();
  const codes = new Map<string, ExchangeCode>();
  function prune<T extends { expires: number }>(map: Map<string, T>) {
    const now = Date.now();
    for (const [id, value] of map) if (value.expires <= now) map.delete(id);
  }
  app.get("/auth/mobile/start", async (request, reply) => {
    const params = new URL(request.url, origin).searchParams;
    const challenge = params.get("challenge") ?? "",
      state = params.get("state") ?? "";
    if (
      [...params.keys()].length !== 2 ||
      !token.test(challenge) ||
      !statePattern.test(state)
    ) {
      throw new PrivateApiError(
        400,
        "invalid_mobile_login",
        "Invalid sign-in request",
      );
    }
    prune(browser);
    try {
      if (browser.size >= MAX_PENDING) throw new Error();
      const result = await google.begin("/");
      const googleState = result.url.searchParams.get("state");
      if (!googleState || browser.size >= MAX_PENDING) throw new Error();
      browser.set(googleState, {
        challenge,
        state,
        binding: result.binding,
        expires: Date.now() + BROWSER_MS,
      });
      return reply
        .header("set-cookie", transactionCookie(result.binding))
        .redirect(result.url.href, 303);
    } catch {
      return reply.redirect(appLocation(state, { error: "unavailable" }), 303);
    }
  });
  app.post(
    "/auth/mobile/exchange",
    { bodyLimit: 1024 },
    async (request, reply) => {
      const body = request.body as {
        code?: unknown;
        verifier?: unknown;
      } | null;
      const { code, verifier } = body ?? {};
      if (
        typeof code !== "string" ||
        !token.test(code) ||
        typeof verifier !== "string" ||
        !verifierPattern.test(verifier)
      )
        return unauthorized(reply);
      const key = digest(code);
      const entry = codes.get(key);
      if (
        !entry ||
        entry.expires <= Date.now() ||
        !safeEqual(digest(verifier), entry.challenge)
      )
        return unauthorized(reply);
      codes.delete(key);
      const id = sessions.issueMobile(
        entry.human.issuer,
        entry.human.sub,
        entry.viewer,
      );
      const profile = sessions.mobileProfile(id);
      if (!profile) {
        sessions.revoke(id, "mobile");
        return unauthorized(reply);
      }
      return { token: id, profile };
    },
  );
  app.get("/auth/mobile/session", async (request, reply) => {
    const id = sessionId(request);
    return (id && sessions.mobileProfile(id)) || unauthorized(reply);
  });
  for (const action of ["activity", "logout", "logout-all"] as const) {
    app.post("/auth/mobile/" + action, async (request, reply) => {
      const id = sessionId(request);
      if (!id) return unauthorized(reply);
      if (action === "activity") sessions.touch(id, "mobile");
      else if (action === "logout") sessions.revoke(id, "mobile");
      else sessions.revokeSubject(id, "mobile");
      return reply.code(204).send();
    });
  }
  return {
    async complete(
      callback: URL,
      binding: string,
      reply: FastifyReply,
    ): Promise<boolean> {
      const key = callback.searchParams.get("state") ?? "";
      const entry = browser.get(key);
      if (!entry) return false;
      reply.header("set-cookie", transactionCookie(null));
      const failure = (error: string) =>
        reply.redirect(appLocation(entry.state, { error }), 303);
      if (!safeEqual(binding, entry.binding)) {
        failure("denied");
        return true;
      }
      browser.delete(key);
      if (entry.expires <= Date.now()) {
        failure("expired");
        return true;
      }
      try {
        const { human, viewer } = await google.finish(callback, binding);
        prune(codes);
        if (!viewer || codes.size >= MAX_PENDING) throw new Error();
        const code = randomBytes(32).toString("base64url");
        codes.set(digest(code), {
          challenge: entry.challenge,
          human,
          viewer,
          expires: Date.now() + CODE_MS,
        });
        reply.redirect(appLocation(entry.state, { code }), 303);
      } catch (error) {
        const reason = (error as Partial<GoogleLoginError> | null)?.reason;
        failure(
          reason === "expired" || reason === "unavailable" ? reason : "denied",
        );
      }
      return true;
    },
  };
}
