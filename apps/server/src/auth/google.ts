import * as oidc from "openid-client";
import type { AuthConfig } from "./config.js";
import type { Human, Viewer } from "./sessions.js";

export interface GoogleLogin {
  begin(next: string): Promise<{ url: URL; binding: string }>;
  finish(
    callback: URL,
    binding: string,
  ): Promise<{ human: Human; viewer?: Viewer; next: string }>;
}

export class GoogleLoginError extends Error {
  // Retain the retry destination without serializing the operator's query.
  readonly #next: string;
  get next(): string {
    return this.#next;
  }

  constructor(
    readonly reason: "denied" | "expired" | "unavailable",
    next = "/",
  ) {
    super("Google login failed");
    this.#next = next;
  }
}

const ISSUER = "https://accounts.google.com";
const GOOGLE_PICTURE =
  /^https:\/\/lh3\.googleusercontent\.com\/[^\s\\\p{Cc}\p{Bidi_Control}]+$/u;
const MAX_PENDING = 256;
const LIFETIME_SECONDS = 600;
export const GOOGLE_TRANSACTION_COOKIE = "__Host-sentrybox-login";

export function googleTransactionCookie(binding: string | null): string {
  const age = binding === null ? 0 : LIFETIME_SECONDS;
  return `${GOOGLE_TRANSACTION_COOKIE}=${binding ?? ""}; Path=/; Secure; HttpOnly; SameSite=Lax; Max-Age=${age}`;
}

interface Transaction {
  binding: string;
  nonce: string;
  verifier: string;
  next: string;
  expires: number;
  timer: NodeJS.Timeout;
}

export function createGoogle(
  config: Extract<AuthConfig, { mode: "google" }>,
  origin: URL,
): GoogleLogin {
  const redirect = new URL("/auth/google/callback", origin);
  const pending = new Map<string, Transaction>();
  let discovery: Promise<oidc.Configuration> | undefined;

  function provider() {
    discovery ??= oidc
      .discovery(
        new URL(ISSUER),
        config.clientId,
        { client_secret: config.clientSecret, [oidc.clockTolerance]: 0 },
        undefined,
        // Require a signature check against Google's JWKS even on the TLS back channel.
        { execute: [oidc.enableNonRepudiationChecks] },
      )
      .catch(() => {
        discovery = undefined;
        throw new GoogleLoginError("unavailable");
      });
    return discovery;
  }

  return {
    async begin(destination) {
      const next = consoleDestination(destination);
      const verifier = oidc.randomPKCECodeVerifier();
      const challenge = await oidc.calculatePKCECodeChallenge(verifier);
      const nonce = oidc.randomNonce();
      const state = oidc.randomState();
      const binding = oidc.randomState();
      let url: URL;
      try {
        url = oidc.buildAuthorizationUrl(await provider(), {
          redirect_uri: redirect.href,
          response_type: "code",
          scope: "openid email profile",
          prompt: "select_account",
          code_challenge_method: "S256",
          code_challenge: challenge,
          nonce,
          state,
        });
      } catch {
        throw new GoogleLoginError("unavailable", next);
      }
      if (pending.size >= MAX_PENDING)
        throw new GoogleLoginError("unavailable", next);
      const lifetime = LIFETIME_SECONDS * 1000;
      pending.set(state, {
        binding,
        nonce,
        verifier,
        next,
        expires: Date.now() + lifetime,
        timer: setTimeout(() => pending.delete(state), lifetime).unref(),
      });
      return { url, binding };
    },

    async finish(callback, binding) {
      const state = callback.searchParams.get("state");
      if (
        !state ||
        callback.origin !== redirect.origin ||
        callback.pathname !== redirect.pathname
      ) {
        throw new GoogleLoginError("denied");
      }
      const transaction = pending.get(state);
      if (!transaction) throw new GoogleLoginError("expired");
      if (transaction.binding !== binding) throw new GoogleLoginError("denied");
      // Consume before the first await, including cancellation and exchange failures.
      pending.delete(state);
      clearTimeout(transaction.timer);
      const { next, verifier, nonce, expires } = transaction;
      if (Date.now() >= expires) throw new GoogleLoginError("expired", next);
      const tokens = await oidc
        .authorizationCodeGrant(await provider(), callback, {
          expectedState: state,
          expectedNonce: nonce,
          pkceCodeVerifier: verifier,
          idTokenExpected: true,
        })
        .catch((error: unknown) => {
          throw new GoogleLoginError(
            isOutage(error) ? "unavailable" : "denied",
            next,
          );
        });
      const claims = tokens.claims();
      if (
        !claims ||
        // OIDC checks membership. Only our web client is a trusted audience.
        (Array.isArray(claims.aud) && claims.aud.length !== 1) ||
        (claims.azp !== undefined && claims.azp !== config.clientId) ||
        typeof claims.sub !== "string" ||
        !claims.sub.trim() ||
        typeof claims.email !== "string" ||
        !claims.email.trim() ||
        claims.email_verified !== true ||
        claims.hd !== config.domain
      ) {
        throw new GoogleLoginError("denied", next);
      }
      const name = typeof claims.name === "string" ? claims.name.trim() : "";
      const picture = claims.picture;
      return {
        human: { kind: "human", issuer: claims.iss, sub: claims.sub },
        viewer: {
          email: claims.email.trim(),
          name:
            name &&
            name.length <= 256 &&
            !/[\p{Cc}\p{Bidi_Control}]/u.test(name)
              ? name
              : null,
          picture:
            typeof picture === "string" &&
            picture.length <= 2048 &&
            GOOGLE_PICTURE.test(picture)
              ? picture
              : null,
        },
        next,
      };
    },
  };
}

function isOutage(error: unknown): boolean {
  if (
    error instanceof oidc.ResponseBodyError &&
    (error.status === 429 || error.status >= 500)
  )
    return true;
  if (
    error instanceof oidc.AuthorizationResponseError ||
    error instanceof oidc.ResponseBodyError
  ) {
    return (
      error.error === "temporarily_unavailable" ||
      error.error === "server_error"
    );
  }
  if (error instanceof oidc.ClientError) {
    return (
      error.code === "OAUTH_TIMEOUT" ||
      error.code === "OAUTH_ABORT" ||
      (error.cause instanceof Response &&
        (error.cause.status >= 500 || error.cause.status === 429))
    );
  }
  return error instanceof TypeError; // fetch network failure
}

// Only the HTML entry points served by static-ui can be login destinations.
const CONSOLE =
  /^\/(?:organizations\/[a-z0-9][a-z0-9_-]*\/issues\/[1-9]\d*\/(?:events\/[\w-]+\/)?)?(?:\?[^#]*)?$/u;
export function consoleDestination(value: string): string {
  if (
    value.length > 4096 ||
    /[^!-~]|\\|%(?:25)*(?:2f|5c|0a|0d)/iu.test(value) ||
    !CONSOLE.test(value)
  ) {
    return "/";
  }
  return value;
}
