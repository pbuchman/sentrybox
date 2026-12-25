import { createDotStore } from "./grants.js";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { mailFixture, SEND_SCOPE } from "../../test/dotmail.fixture.js";
import { INTERNET_ORIGIN } from "../config.js";
import { createGmail } from "./gmail.js";

let f: ReturnType<typeof mailFixture>;
beforeEach(() => {
  f = mailFixture();
  f.provision();
});
afterEach(() => f.close());

const mail = {
  subject: "[SentryBox][ZLECENIE] #42",
  text: "Żółć\n" + "test ".repeat(100),
  html: "<p>Łódź</p>",
};
function active() {
  const connected = f.store.setConsent(
    f.store.current()!,
    f.provider.refreshToken,
  )!;
  const b = f.store.savePreferences(connected, f.recipient, true)!;
  const gmail = createGmail(f.config, f.request);
  return {
    b,
    gmail,
    send: (preflight = () => true) => gmail.sendDirect(mail, b, preflight),
  };
}
async function authorize() {
  const gmail = createGmail(f.config, f.request);
  const auth = await gmail.begin();
  const url = new URL(auth.url);
  f.provider.authorization = url.searchParams;
  const callback = new URL(INTERNET_ORIGIN + "/auth/google/callback");
  callback.searchParams.set("state", url.searchParams.get("state")!);
  callback.searchParams.set("code", "fictional-code");
  return {
    auth,
    url,
    grant: () => gmail.exchange(callback, auth.transaction, f.store.current()!),
  };
}

it("authorizes sending separately with a signed, verified Workspace identity", async () => {
  const { url, grant } = await authorize();
  expect(url.origin).toBe("https://accounts.google.com");
  expect(Object.fromEntries(url.searchParams)).toMatchObject({
    scope: "openid email " + SEND_SCOPE,
    access_type: "offline",
    prompt: "consent",
    code_challenge_method: "S256",
    redirect_uri: INTERNET_ORIGIN + "/auth/google/callback",
  });
  expect(url.searchParams.get("include_granted_scopes")).not.toBe("true");
  expect(url.searchParams.get("state")).toMatch(/^dotmail\.[\w-]{43,}$/);
  expect(await grant()).toBe(f.provider.refreshToken);
  f.provider.scope += " https://www.googleapis.com/auth/userinfo.profile";
  expect(await (await authorize()).grant()).toBe(f.provider.refreshToken);
  for (const claims of [
    { iss: "https://other.invalid" },
    { sub: "other" },
    { email: "other@workspace.invalid" },
    { email_verified: false },
    { hd: "other.invalid" },
    { aud: [f.config.clientId, "other"] },
    { azp: "other" },
    { nonce: "other" },
    { exp: 1 },
  ]) {
    f.provider.claims = claims;
    expect(await (await authorize()).grant()).toBeNull();
  }
  f.provider.claims = {};
  f.provider.invalidSignature = true;
  expect(await (await authorize()).grant()).toBeNull();
  f.provider.invalidSignature = false;
  for (const scope of [
    "openid email",
    "openid email " +
      SEND_SCOPE +
      " https://www.googleapis.com/auth/gmail.readonly",
    "",
  ]) {
    f.provider.scope = scope;
    expect(await (await authorize()).grant()).toBeNull();
  }
  f.provider.scope = "openid email " + SEND_SCOPE;
  f.provider.refreshToken = "";
  expect(await (await authorize()).grant()).toBeNull();
});

it("sends one multipart message to the protected address", async () => {
  const { send } = active();
  expect(await send()).toEqual({ kind: "accepted", id: "test1234" });
  expect(f.provider.sent).toHaveLength(1);
  const raw = f.provider.sent[0]!;
  expect(raw).toContain(
    "From: " + f.sender + "\r\nTo: " + f.recipient + "\r\n",
  );
  expect(raw).not.toMatch(/^(?:cc|bcc):/im);
  expect(raw).toContain("multipart/alternative");
  const parts = [
    ...raw.matchAll(
      /Content-Transfer-Encoding: base64\r\n\r\n([a-zA-Z0-9+/=\r\n]+)\r\n--/g,
    ),
  ];
  expect(
    parts.map((m) => Buffer.from(m[1]!, "base64").toString("utf8")),
  ).toEqual([mail.text, mail.html]);
  for (const m of parts)
    expect(m[1]!.split("\r\n").every((s) => s.length <= 76)).toBe(true);
});

it.each([
  [401, {}, { kind: "rejected", reason: "grant_lost" }],
  [
    403,
    { error: { details: [{ reason: "SERVICE_DISABLED" }] } },
    { kind: "rejected", reason: "api_disabled" },
  ],
  [403, {}, { kind: "rejected", reason: "access_denied" }],
  [429, {}, { kind: "rejected", reason: "refused" }],
  [400, {}, { kind: "rejected", reason: "refused" }],
  [200, {}, { kind: "unknown" }],
  [200, { id: "raw token or error" }, { kind: "unknown" }],
  [503, {}, { kind: "unknown" }],
] as const)(
  "classifies Gmail %i without replaying the POST",
  async (status, body, outcome) => {
    const { send } = active();
    f.provider.submit = async () =>
      Response.json(body, { status, headers: { "retry-after": "9" } });
    expect(await send()).toMatchObject(outcome);
    expect(f.provider.sent).toHaveLength(1);
    if (status === 401 || status === 403)
      expect(f.store.current()).toMatchObject({ grant: null, enabled: false });
  },
);

it("treats a lost response as ambiguous and rejects a revoked grant before sending", async () => {
  const { send, b, gmail } = active();
  f.provider.submit = async () => {
    throw new Error("sensitive provider failure");
  };
  expect(await send()).toEqual({ kind: "unknown", reason: "uncertain" });
  f.provider.refresh = async () =>
    Response.json({ error: "invalid_grant" }, { status: 400 });
  expect(await gmail.sendDirect(mail, b, () => true)).toMatchObject({
    kind: "rejected",
    reason: "grant_lost",
  });
  expect(f.store.current()).toMatchObject({
    enabled: false,
    grant: null,
    bindingVersion: b.bindingVersion + 1,
  });
  expect(f.provider.sent).toHaveLength(1);
});

it("reconnect never replays old approvals and preflight follows token refresh", async () => {
  const { send, b, gmail } = active();
  let refreshed = false;
  const refresh = f.provider.refresh;
  f.provider.refresh = async () => {
    refreshed = true;
    return refresh();
  };
  const check = vi.fn(() => !refreshed);
  const submit = vi.spyOn(f.provider, "submit");
  expect(await send(check)).toMatchObject({ kind: "rejected" });
  expect(check).toHaveBeenCalled();
  f.provider.refresh = async () => {
    const off = f.store.savePreferences(b, f.recipient, false)!;
    f.store.savePreferences(off, f.recipient, true);
    return refresh();
  };
  expect(await gmail.sendDirect(mail, b, () => true)).toMatchObject({
    kind: "rejected",
  });
  const restarted = createGmail(f.config, f.request);
  expect(await restarted.sendDirect(mail, b, () => true)).toMatchObject({
    kind: "rejected",
  });
  expect(submit).not.toHaveBeenCalled();
});

it("stops a send when preflight cannot verify its evidence", async () => {
  const { send } = active();
  await expect(
    send(() => {
      throw new Error("fictional private detail");
    }),
  ).resolves.toMatchObject({ kind: "rejected" });
  expect(f.provider.sent).toHaveLength(0);
});

it("invalidates the same grant even if preferences change during refresh", async () => {
  const { send, b } = active();
  f.provider.refresh = async () => {
    f.store.savePreferences(b, f.recipient, false);
    return Response.json({ error: "invalid_grant" }, { status: 400 });
  };
  expect(await send()).toEqual({ kind: "rejected", reason: "grant_lost" });
  expect(f.store.current()).toMatchObject({
    bindingVersion: b.bindingVersion + 2,
    grant: null,
    enabled: false,
  });
  expect(f.provider.sent).toHaveLength(0);
});

it.each([
  { email: "renamed@workspace.invalid" },
  { sub: "other" },
  { email_verified: false },
  { hd: "other.invalid" },
])("checks fresh sender evidence before Gmail for %o", async (changes) => {
  const { send } = active();
  f.provider.userinfo = async () =>
    Response.json({
      sub: "owner",
      email: f.sender,
      email_verified: true,
      ...changes,
    });
  expect(await send()).toEqual({ kind: "rejected", reason: "grant_lost" });
  expect(f.store.current()).toMatchObject({ grant: null, enabled: false });
  expect(f.provider.sent).toHaveLength(0);
});

it("fails closed on unavailable sender evidence and rechecks the decision after the last await", async () => {
  const { send, b, gmail } = active();
  f.provider.userinfo = async () =>
    Response.json({ message: "fictional sensitive error" }, { status: 503 });
  expect(await send()).toEqual({ kind: "rejected", reason: "unavailable" });
  let changed = false;
  f.provider.userinfo = async () => {
    changed = true;
    return Response.json({
      sub: "owner",
      email: f.sender,
      email_verified: true,
      hd: f.config.domain,
    });
  };
  expect(await gmail.sendDirect(mail, b, () => !changed)).toMatchObject({
    kind: "rejected",
  });
  expect(f.provider.sent).toHaveLength(0);
});

it.each([
  [429, {}, "rejected"],
  [401, {}, "rejected"],
  [
    403,
    { error: { errors: [{ reason: "userRateLimitExceeded" }] } },
    "rejected",
  ],
  [200, {}, "unknown"],
  [503, {}, "unknown"],
  [200, { id: "ok" }, "accepted"],
] as const)(
  "sends direct mail exactly once for Gmail %i %o",
  async (status, data, kind) => {
    const store = createDotStore(f.config);
    const connected = store.setConsent(
      store.current()!,
      f.provider.refreshToken,
    )!;
    const b = store.savePreferences(connected, "new@dotmail.com", true)!;
    f.provider.submit = async () => Response.json(data, { status });
    expect(
      await createGmail(f.config, f.request).sendDirect(mail, b, () => true),
    ).toMatchObject({ kind });
    expect(f.provider.sent).toHaveLength(1);
    expect(f.provider.sent[0]).toContain("To: new@dotmail.com\r\n");
    expect(store.current()!.enabled).toBe(status !== 401);
  },
);
