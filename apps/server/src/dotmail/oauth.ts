import * as oidc from "openid-client";
import { INTERNET_ORIGIN } from "../config.js";
import type { DotBinding, GoogleConfig } from "./grants.js";

type Sender = Pick<DotBinding, "issuer" | "sub" | "sender">;

const redirect = INTERNET_ORIGIN + "/auth/google/callback";
const issuer = "https://accounts.google.com";
const SEND = "https://www.googleapis.com/auth/gmail.send";
const TOKEN = "https://oauth2.googleapis.com/token";

export function validScopes(scope: unknown): boolean {
  if (typeof scope !== "string") return false;
  const scopes = new Set(
    scope
      .trim()
      .split(/\s+/u)
      .map((s) => {
        if (s === "https://www.googleapis.com/auth/userinfo.email")
          return "email";
        if (s === "https://www.googleapis.com/auth/userinfo.profile")
          return "profile";
        return s;
      }),
  );
  return (
    scopes.has(SEND) &&
    scopes.has("openid") &&
    scopes.has("email") &&
    [...scopes].every((s) => [SEND, "openid", "email", "profile"].includes(s))
  );
}

export interface Consent {
  state: string;
  nonce: string;
  verifier: string;
}
function configuration(config: GoogleConfig, request: typeof fetch) {
  const provider = new oidc.Configuration(
    {
      issuer,
      authorization_endpoint: issuer + "/o/oauth2/v2/auth",
      token_endpoint: TOKEN,
      jwks_uri: "https://www.googleapis.com/oauth2/v3/certs",
      id_token_signing_alg_values_supported: ["RS256"],
    },
    config.clientId,
    { client_secret: config.clientSecret, [oidc.clockTolerance]: 0 },
  );
  provider.timeout = 10;
  provider[oidc.customFetch] = (url, { body, ...init }) =>
    request(url, { ...init, ...(body === undefined ? {} : { body }) });
  oidc.enableNonRepudiationChecks(provider);
  return provider;
}

export function createConsent(config: GoogleConfig, request: typeof fetch) {
  const provider = configuration(config, request);
  return {
    async begin() {
      const transaction = {
        state: "dotmail." + oidc.randomState(),
        nonce: oidc.randomNonce(),
        verifier: oidc.randomPKCECodeVerifier(),
      };
      const url = oidc.buildAuthorizationUrl(provider, {
        redirect_uri: redirect,
        response_type: "code",
        scope: "openid email " + SEND,
        access_type: "offline",
        prompt: "consent",
        code_challenge_method: "S256",
        code_challenge: await oidc.calculatePKCECodeChallenge(
          transaction.verifier,
        ),
        nonce: transaction.nonce,
        state: transaction.state,
      });
      return { url: url.href, transaction };
    },
    async exchange(
      callback: URL,
      transaction: Consent,
      b: Sender,
    ): Promise<string | null> {
      if (
        callback.origin + callback.pathname !== redirect ||
        callback.searchParams.getAll("state").length !== 1 ||
        callback.searchParams.has("error") ||
        callback.searchParams.getAll("code").length !== 1
      )
        return null;
      try {
        const tokens = await oidc.authorizationCodeGrant(provider, callback, {
          expectedState: transaction.state,
          expectedNonce: transaction.nonce,
          pkceCodeVerifier: transaction.verifier,
          idTokenExpected: true,
        });
        const claims = tokens.claims();
        if (
          !claims ||
          claims.iss !== issuer ||
          claims.iss !== b.issuer ||
          claims.sub !== b.sub ||
          claims.hd !== config.domain ||
          claims.email_verified !== true ||
          claims.email !== b.sender ||
          (Array.isArray(claims.aud) && claims.aud.length !== 1) ||
          (claims.azp !== undefined && claims.azp !== config.clientId) ||
          !validScopes(tokens.scope) ||
          !tokens.refresh_token?.trim()
        )
          return null;
        return tokens.refresh_token;
      } catch {
        return null;
      }
    },
  };
}

type RefreshResult =
  | { kind: "verified"; token: string }
  | { kind: "limited"; response: Response }
  | { kind: "unavailable" | "grant_lost" };

const USERINFO = "https://openidconnect.googleapis.com/v1/userinfo";

// An offline grant can outlive a Workspace mailbox rename. Check the
// bearer itself against UserInfo on every send, even when Google returns
// a signed ID token too. A refresh need not repeat nonce or profile fields.
export async function refreshSender(
  config: GoogleConfig,
  request: typeof fetch,
  b: Sender & Pick<DotBinding, "grant">,
  signal: AbortSignal,
): Promise<RefreshResult> {
  const lost = { kind: "grant_lost" } as const;
  const unavailable = { kind: "unavailable" } as const;
  if (!b.grant) return lost;
  try {
    const provider = configuration(config, (url, init) =>
      request(url, {
        ...init,
        redirect: "error",
        signal: init?.signal ? AbortSignal.any([signal, init.signal]) : signal,
      }),
    );
    const result = await oidc.refreshTokenGrant(provider, b.grant);
    if (
      result.token_type !== "bearer" ||
      (result.scope !== undefined && !validScopes(result.scope))
    )
      return lost;
    const claims = result.claims();
    if (
      claims &&
      (claims.iss !== b.issuer ||
        claims.sub !== b.sub ||
        (Array.isArray(claims.aud) && claims.aud.length !== 1) ||
        (claims.azp !== undefined && claims.azp !== config.clientId) ||
        (claims.hd !== undefined && claims.hd !== config.domain) ||
        (claims.email !== undefined && claims.email !== b.sender) ||
        (claims.email_verified !== undefined && claims.email_verified !== true))
    )
      return lost;

    const response = await request(USERINFO, {
      method: "GET",
      redirect: "error",
      signal,
      headers: { authorization: "Bearer " + result.access_token },
    });
    if (!response.ok) {
      void response.body?.cancel();
      if (response.status === 429) return { kind: "limited", response };
      return response.status === 401 || response.status === 403
        ? lost
        : unavailable;
    }
    const identity = (await response.json()) as Record<string, unknown> | null;
    if (
      !identity ||
      identity.sub !== b.sub ||
      identity.email !== b.sender ||
      identity.email_verified !== true ||
      (identity.hd !== undefined && identity.hd !== config.domain)
    )
      return lost;
    return { kind: "verified", token: result.access_token };
  } catch (error) {
    if (
      error instanceof oidc.ResponseBodyError &&
      error.error === "invalid_grant"
    )
      return lost;
    const response =
      error instanceof oidc.ResponseBodyError ||
      error instanceof oidc.WWWAuthenticateChallengeError
        ? error.response
        : error instanceof oidc.ClientError && error.cause instanceof Response
          ? error.cause
          : null;
    if (response?.status === 429) return { kind: "limited", response };
    if (response?.status === 401 || response?.status === 403) return lost;
    return unavailable;
  }
}
