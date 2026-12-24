import { createHash, generateKeyPairSync, sign } from "node:crypto";
import { mkdtempSync, realpathSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { openSessions } from "../src/auth/sessions.js";
import { INTERNET_ORIGIN } from "../src/config.js";
import { configureDotmail } from "../src/dotmail/configure.js";
import { createDotStore, createGrantStore } from "../src/dotmail/grants.js";

const { privateKey, publicKey } = generateKeyPairSync("rsa", {
  modulusLength: 2048,
});
const encode = (value: object) =>
  Buffer.from(JSON.stringify(value)).toString("base64url");
export const SEND_SCOPE = "https://www.googleapis.com/auth/gmail.send";
export const SEND_URL =
  "https://gmail.googleapis.com/gmail/v1/users/me/messages/send";

export function mailFixture() {
  const root = mkdtempSync(join(realpathSync(tmpdir()), "dotmail-"));
  const config = {
    mode: "google" as const,
    domain: "workspace.invalid",
    clientId: "test.apps.googleusercontent.com",
    clientSecret: "fictional-client",
    sessionPath: join(root, "sessions.sqlite"),
    registryPath: join(root, "registry"),
  };
  const sender = "synthetic@workspace.invalid",
    recipient = "synthetic@dotmail.com";
  const viewer = { email: sender, name: "Synthetic", picture: null },
    issuer = "https://accounts.google.com";
  const sessions = openSessions(config.sessionPath, Date.now);
  const id = sessions.issue(issuer, "owner", viewer);
  const store = createGrantStore(config);
  const provision = () =>
    configureDotmail(config, JSON.stringify({ sender, recipient }), Date.now());
  const provider = {
    scope:
      "openid https://www.googleapis.com/auth/userinfo.email " + SEND_SCOPE,
    claims: {} as object,
    authorization: new URLSearchParams(),
    invalidSignature: false,
    refreshToken: "fictional-refresh",
    refresh: async (): Promise<Response> =>
      Response.json({
        token_type: "Bearer",
        access_token: "fictional-access",
        scope: provider.scope,
      }),
    userinfo: async (): Promise<Response> =>
      Response.json({ sub: "owner", email: sender, email_verified: true }),
    signed,
    submit: async (): Promise<Response> => Response.json({ id: "test1234" }),
    exchanges: 0,
    sent: [] as string[],
  };
  function signed(override: object) {
    const now = Math.floor(Date.now() / 1000);
    const claims = {
      iss: issuer,
      aud: config.clientId,
      iat: now,
      exp: now + 60,
      sub: "owner",
      email: sender,
      email_verified: true,
      hd: config.domain,
      ...override,
    };
    const payload =
      encode({ alg: "RS256", kid: "fixture" }) + "." + encode(claims);
    const signature = provider.invalidSignature
      ? Buffer.alloc(256)
      : sign("sha256", Buffer.from(payload), privateKey);
    return payload + "." + signature.toString("base64url");
  }
  // Exercise the real signature, nonce, redirect, PKCE and scope checks without network.
  const request: typeof fetch = async (input, init = {}) => {
    if (!["error", "manual"].includes(init.redirect ?? "") || !init.signal)
      throw new Error("Missing redirect guard or deadline");
    if (String(input) === "https://www.googleapis.com/oauth2/v3/certs")
      return Response.json({
        keys: [
          {
            ...publicKey.export({ format: "jwk" }),
            kid: "fixture",
            alg: "RS256",
          },
        ],
      });
    if (String(input) === "https://openidconnect.googleapis.com/v1/userinfo") {
      if (
        init.method !== "GET" ||
        new Headers(init.headers).get("authorization") !==
          "Bearer fictional-access" ||
        init.redirect !== "error"
      )
        throw new Error("Missing identity checks");
      return provider.userinfo();
    }
    if (init.method !== "POST") throw new Error("Expected POST");
    if (String(input) === SEND_URL) {
      if (
        new Headers(init.headers).get("authorization") !==
        "Bearer fictional-access"
      )
        throw new Error("Wrong token");
      provider.sent.push(
        Buffer.from(
          (JSON.parse(String(init.body)) as { raw: string }).raw,
          "base64url",
        ).toString("utf8"),
      );
      return provider.submit();
    }
    if (String(input) !== "https://oauth2.googleapis.com/token")
      throw new Error("Unexpected destination");
    const params = new URLSearchParams(String(init.body));
    if (
      params.get("client_id") !== config.clientId ||
      params.get("client_secret") !== config.clientSecret
    )
      throw new Error("Wrong client");
    if (params.get("grant_type") === "refresh_token") {
      if (params.get("refresh_token") !== provider.refreshToken)
        throw new Error("Wrong refresh");
      return provider.refresh();
    }
    provider.exchanges++;
    const challenge = createHash("sha256")
      .update(params.get("code_verifier") ?? "")
      .digest("base64url");
    if (
      challenge !== provider.authorization.get("code_challenge") ||
      params.get("code") !== "fictional-code" ||
      params.get("redirect_uri") !== INTERNET_ORIGIN + "/auth/google/callback"
    )
      throw new Error("Wrong code exchange");
    return Response.json({
      access_token: "fictional-first-token",
      token_type: "Bearer",
      scope: provider.scope,
      refresh_token: provider.refreshToken,
      id_token: signed({
        nonce: provider.authorization.get("nonce"),
        ...provider.claims,
      }),
    });
  };
  return {
    config,
    id,
    issuer,
    sessions,
    viewer,
    store,
    provision,
    provisionDot() {
      configureDotmail(config, JSON.stringify({ sender }), Date.now());
      return createDotStore(config);
    },
    provider,
    request,
    sender,
    recipient,
    close() {
      sessions.close();
      rmSync(root, { recursive: true });
    },
  };
}
