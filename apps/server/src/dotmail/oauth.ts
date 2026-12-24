import * as oidc from "openid-client";
import { INTERNET_ORIGIN } from "../config.js";
import type { Binding, GoogleConfig } from "./grants.js";

const redirect = INTERNET_ORIGIN + "/auth/google/callback";
const issuer = "https://accounts.google.com";
const SEND = "https://www.googleapis.com/auth/gmail.send";
export const TOKEN = "https://oauth2.googleapis.com/token";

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
export function createConsent(config: GoogleConfig, request: typeof fetch) {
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
      b: Binding,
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
