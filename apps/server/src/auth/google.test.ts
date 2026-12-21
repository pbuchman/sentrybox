import { createHash, generateKeyPairSync, sign } from "node:crypto";
import { afterEach, expect, it, vi } from "vitest";
import { createGoogle, googleTransactionCookie } from "./google.js";

const origin = new URL("https://console.invalid:8443");
const redirect = "https://console.invalid:8443/auth/google/callback";
const issuer = "https://accounts.google.com";
const config = {
  mode: "google",
  domain: "workspace.invalid",
  clientId: "test.apps.googleusercontent.com",
  clientSecret: "fictional",
  registryPath: "/unused/registry",
  sessionPath: "/unused/sessions",
} as const;
const { privateKey, publicKey } = generateKeyPairSync("rsa", {
  modulusLength: 2048,
});

function signedToken(claims: object) {
  const encode = (value: object) =>
    Buffer.from(JSON.stringify(value)).toString("base64url");
  const input = encode({ alg: "RS256", kid: "test" }) + "." + encode(claims);
  return (
    input +
    "." +
    sign("sha256", Buffer.from(input), privateKey).toString("base64url")
  );
}

afterEach(() => {
  vi.unstubAllGlobals();
  vi.useRealTimers();
});

function fixture(overrides: object = {}, invalidSignature = false) {
  const metadata = {
    issuer,
    authorization_endpoint: issuer + "/authorize",
    token_endpoint: "https://provider.invalid/token",
    jwks_uri: "https://provider.invalid/keys",
    id_token_signing_alg_values_supported: ["RS256"],
  };
  const requests: string[] = [];
  let authorization: URLSearchParams;
  vi.stubGlobal("fetch", async (input: string | URL, init: RequestInit) => {
    const url = String(input);
    requests.push(url);
    if (url === issuer + "/.well-known/openid-configuration")
      return Response.json(metadata);
    if (url === metadata.jwks_uri) {
      return Response.json({
        keys: [
          { ...publicKey.export({ format: "jwk" }), kid: "test", alg: "RS256" },
        ],
      });
    }
    if (url !== metadata.token_endpoint) throw new Error("Unexpected request");
    const body = new URLSearchParams(String(init.body));
    const challenge = createHash("sha256")
      .update(body.get("code_verifier") ?? "")
      .digest("base64url");
    if (
      challenge !== authorization.get("code_challenge") ||
      body.get("redirect_uri") !== redirect ||
      body.get("code") !== "fixture"
    ) {
      return Response.json({ error: "invalid_grant" }, { status: 400 });
    }
    const now = Math.floor(Date.now() / 1000);
    let id_token = signedToken({
      iss: issuer,
      aud: config.clientId,
      sub: "operator",
      exp: now + 60,
      iat: now,
      nonce: authorization.get("nonce"),
      email: "member@workspace.invalid",
      email_verified: true,
      hd: config.domain,
      ...overrides,
    });
    if (invalidSignature) {
      id_token =
        id_token.slice(0, id_token.lastIndexOf(".") + 1) +
        Buffer.alloc(256).toString("base64url");
    }
    return Response.json({
      access_token: "unused",
      token_type: "Bearer",
      id_token,
    });
  });
  const google = createGoogle(config, origin);
  return {
    google,
    requests,
    async begin(next = "/") {
      const { url, binding } = await google.begin(next);
      authorization = url.searchParams;
      const callback = new URL(redirect);
      callback.searchParams.set("state", authorization.get("state") ?? "");
      callback.searchParams.set("code", "fixture");
      return { callback, binding, url };
    },
  };
}

it("allows only one callback per transaction", async () => {
  const { google, begin, requests } = fixture();
  const { callback, binding } = await begin("/?issue=42");
  const results = await Promise.allSettled([
    google.finish(callback, binding),
    google.finish(callback, binding),
  ]);
  expect(results.filter((r) => r.status === "fulfilled")).toHaveLength(1);
  expect(results).toContainEqual({
    status: "fulfilled",
    value: {
      human: { kind: "human", issuer, sub: "operator" },
      viewer: { email: "member@workspace.invalid", name: null, picture: null },
      next: "/?issue=42",
    },
  });
  expect(requests.filter((url) => url.endsWith("/token"))).toHaveLength(1);
});

it("T03 · Dane konta i granica sesji — requests the approved profile with code and PKCE", async () => {
  const { begin, requests } = fixture();
  expect(requests).toEqual([]);
  const first = await begin();
  const second = await begin();
  expect(requests).toHaveLength(1);
  expect(first.url.origin).toBe(issuer);
  expect(Object.fromEntries(first.url.searchParams)).toMatchObject({
    client_id: config.clientId,
    redirect_uri: redirect,
    response_type: "code",
    scope: "openid email profile",
    prompt: "select_account",
    code_challenge_method: "S256",
  });
  for (const key of ["nonce", "state", "code_challenge"]) {
    const value = first.url.searchParams.get(key);
    expect(value).toMatch(/^[a-zA-Z0-9_-]{43,}$/u);
    expect(second.url.searchParams.get(key)).not.toBe(value);
  }
  expect(first.binding).toMatch(/^[a-zA-Z0-9_-]{43,}$/u);
  expect(first.binding).not.toBe(second.binding);
  expect(first.url.href).not.toContain(first.binding);
  expect(first.url.href).not.toContain(config.clientSecret);
  expect(googleTransactionCookie(first.binding)).toBe(
    `__Host-sentrybox-login=${first.binding}; Path=/; Secure; HttpOnly; SameSite=Lax; Max-Age=600`,
  );
  expect(googleTransactionCookie(null)).toBe(
    "__Host-sentrybox-login=; Path=/; Secure; HttpOnly; SameSite=Lax; Max-Age=0",
  );
});

it("T03 · Dane konta i granica sesji — returns only the verified display fields alongside the unchanged identity", async () => {
  const picture = "https://lh3.googleusercontent.com/a/fixture=s96-c";
  const { google, begin, requests } = fixture({
    email: "alex@example.test",
    name: " Alex Doe ",
    picture,
    locale: "en",
  });
  const { callback, binding } = await begin();
  callback.searchParams.set("name", "Ignored");
  const result = await google.finish(callback, binding);
  expect(result).toEqual({
    human: { kind: "human", issuer, sub: "operator" },
    viewer: { email: "alex@example.test", name: "Alex Doe", picture },
    next: "/",
  });
  expect(requests).toHaveLength(3);
});

it.each([
  [42, {}],
  ["   ", "http://lh3.googleusercontent.com/a/fixture"],
  ["Alex\nDoe", "https://lh3.googleusercontent.com.example.test/a/fixture"],
  ["Alex\u202eDoe", "https://user@lh3.googleusercontent.com/a/fixture"],
  ["A".repeat(257), "https://lh3.googleusercontent.com:8443/a/fixture"],
] as const)(
  "T03 · Dane konta i granica sesji — discards invalid optional claims without changing access (#%#)",
  async (name, picture) => {
    const { google, begin } = fixture({ name, picture });
    const { callback, binding } = await begin();
    await expect(google.finish(callback, binding)).resolves.toMatchObject({
      viewer: { email: "member@workspace.invalid", name: null, picture: null },
    });
  },
);

it.each([
  ["issuer", { iss: "https://other.invalid" }],
  ["audience", { aud: "different" }],
  ["authorized party", { azp: "different" }],
  [
    "multiple audiences without authorized party",
    { aud: [config.clientId, "other"] },
  ],
  [
    "untrusted additional audience",
    { aud: [config.clientId, "other"], azp: config.clientId },
  ],
  ["expiry", { exp: Math.floor(Date.now() / 1000) }],
  ["nonce", { nonce: "different" }],
  ["blank subject", { sub: " " }],
  ["missing email", { email: undefined }],
  ["unverified email", { email_verified: false }],
  ["non-boolean verified email", { email_verified: "true" }],
  ["absent domain", { hd: undefined }],
  ["other domain", { hd: "other.invalid" }],
  ["domain suffix", { hd: "sub.workspace.invalid" }],
  ["domain case mismatch", { hd: "WORKSPACE.invalid" }],
] as const)("rejects an invalid %s in a signed response", async (_, claims) => {
  const { google, begin } = fixture(claims);
  const { callback, binding } = await begin();
  await expect(google.finish(callback, binding)).rejects.toMatchObject({
    reason: "denied",
  });
});

it("checks the signature even for a token returned by the HTTPS endpoint", async () => {
  const { google, begin } = fixture({}, true);
  const { callback, binding } = await begin();
  await expect(google.finish(callback, binding)).rejects.toMatchObject({
    reason: "denied",
  });
});

it("rejects a swapped cookie, state and callback origin before exchange", async () => {
  const { google, begin, requests } = fixture();
  const first = await begin();
  const second = await begin();
  const wrongOrigin = new URL(first.callback);
  wrongOrigin.hostname = "other.invalid";
  await expect(google.finish(wrongOrigin, first.binding)).rejects.toThrow();
  await expect(google.finish(first.callback, second.binding)).rejects.toThrow();
  await expect(google.finish(second.callback, first.binding)).rejects.toThrow();
  expect(requests).toHaveLength(1);
  await expect(
    google.finish(second.callback, second.binding),
  ).resolves.toMatchObject({ next: "/" });
});

it("consumes cancelled attempts and never returns provider details", async () => {
  const { google, begin, requests } = fixture();
  const { callback, binding } = await begin("/?issue=42");
  const cancelled = new URL(callback);
  cancelled.searchParams.delete("code");
  cancelled.searchParams.set("error", "access_denied");
  cancelled.searchParams.set("error_description", "sensitive");
  const error = await google.finish(cancelled, binding).catch((error) => error);
  expect(error).toMatchObject({ reason: "denied", next: "/?issue=42" });
  expect(error.cause).toBeUndefined();
  expect(JSON.stringify(error)).not.toContain("issue=42");
  expect(String(error)).not.toContain("sensitive");
  await expect(google.finish(callback, binding)).rejects.toThrow();
  expect(requests).toHaveLength(1);
});

it("expires after ten minutes even before cleanup has run", async () => {
  vi.useFakeTimers({ toFake: ["Date"] });
  const { google, begin, requests } = fixture();
  const { callback, binding } = await begin();
  vi.setSystemTime(Date.now() + 600_000);
  await expect(google.finish(callback, binding)).rejects.toMatchObject({
    reason: "expired",
  });
  expect(requests).toHaveLength(1);
});

it("recovers after discovery fails and reports provider outage during exchange", async () => {
  const { google, begin } = fixture();
  const fetchProvider = fetch;
  vi.stubGlobal("fetch", async () => new Response(null, { status: 503 }));
  await expect(begin()).rejects.toMatchObject({ reason: "unavailable" });
  vi.stubGlobal("fetch", fetchProvider);
  const { callback, binding } = await begin();
  vi.stubGlobal("fetch", async () => new Response(null, { status: 503 }));
  await expect(google.finish(callback, binding)).rejects.toMatchObject({
    reason: "unavailable",
  });
  vi.stubGlobal("fetch", fetchProvider);
  await expect(google.finish(callback, binding)).rejects.toThrow();
});

it.each([
  "https://other.invalid/",
  "//other.invalid/",
  "/\\other.invalid/",
  "/%2fother.invalid/",
  "/organizations/demo/issues/2/events/test%5Cother/",
  "/organizations/demo/issues/2/events/%252F/",
  "/organizations/demo/issues/2/events/../",
  "/login",
  "/auth/google/start",
  "/api/export",
  "/?issue=42&query=🚚",
  "/?issue=1\r\nLocation: https://other.invalid",
])("falls back to the list for invalid destination %j", async (destination) => {
  const { google, begin } = fixture();
  const { callback, binding } = await begin(destination);
  await expect(google.finish(callback, binding)).resolves.toMatchObject({
    next: "/",
  });
});

it.each([
  "/organizations/demo/issues/42/",
  "/organizations/demo/issues/42/events/event-1/?project=test",
])("preserves console link %s only on the server", async (next) => {
  const { google, begin } = fixture({ azp: config.clientId });
  const { callback, binding, url } = await begin(next);
  expect(decodeURIComponent(url.href)).not.toContain(next);
  callback.searchParams.set("next", "//ignored.invalid");
  await expect(google.finish(callback, binding)).resolves.toMatchObject({
    next,
  });
});

it("releases capacity after abandoned attempts expire", async () => {
  vi.useFakeTimers();
  const { begin } = fixture();
  for (let i = 0; i < 256; i++) await begin();
  await expect(begin()).rejects.toMatchObject({ reason: "unavailable" });
  vi.advanceTimersByTime(600_000);
  await expect(begin()).resolves.toHaveProperty("binding");
});

it("reports a temporary provider failure for HTTP 429 even with an OAuth error body", async () => {
  const { google, begin } = fixture();
  const { callback, binding } = await begin();
  vi.stubGlobal("fetch", async () =>
    Response.json({ error: "rate_limit_exceeded" }, { status: 429 }),
  );
  await expect(google.finish(callback, binding)).rejects.toMatchObject({
    reason: "unavailable",
  });
});
