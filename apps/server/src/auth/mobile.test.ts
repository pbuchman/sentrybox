import { createHash, randomBytes, randomUUID } from "node:crypto";
import { mkdtempSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { PREVIEW_ASSETS, PREVIEW_INDEX } from "../preview/routes.js";
import { afterEach, expect, it, vi } from "vitest";
import { createPrivateApp, INTERNET_ORIGIN } from "../private-app.js";
import { openDatabase } from "../storage/database.js";
import { migrateDatabase } from "../storage/migrate.js";
import { createOperationsContext } from "../operations.js";
import { GoogleLoginError, type GoogleLogin } from "./google.js";
import { IssueRepository } from "../storage/issue-repository.js";
import { seedOperatorDatabase } from "../../test/operator-seed.fixture.js";
import { openSessions } from "./sessions.js";

const origin = "https://operator.test:8443";
const host = "operator.test:8443";
const viewer = { email: "mobile@example.test", name: null, picture: null };
const subject = {
  kind: "human" as const,
  issuer: "test-issuer",
  sub: "user-a",
};
const b64 = () => randomBytes(32).toString("base64url");
const headers = { host };
const callbacks: (() => void | Promise<void>)[] = [];
afterEach(async () => {
  for (const close of callbacks.splice(0).reverse()) await close();
  vi.restoreAllMocks();
});
function setup(previewDirectory?: string) {
  let now = Date.parse("2026-12-22T12:00:00Z");
  vi.spyOn(Date, "now").mockImplementation(() => now);
  const sessions = openSessions(":memory:", () => now);
  callbacks.push(() => sessions.close());
  const db = openDatabase(":memory:");
  migrateDatabase(db);
  callbacks.push(() => {
    db.close();
  });
  const pending = new Map<string, string>();
  const google: GoogleLogin = {
    async begin() {
      const state = b64();
      const binding = b64();
      pending.set(state, binding);
      return {
        url: new URL("https://accounts.example.test/?state=" + state),
        binding,
      };
    },
    async finish(callback, binding) {
      if (
        pending.get(callback.searchParams.get("state") ?? "") !== binding ||
        callback.searchParams.has("unapproved-domain")
      ) {
        throw new GoogleLoginError("denied");
      }
      return { human: subject, viewer, next: "/" };
    },
  };
  const options = {
    auth: {
      mode: "google" as const,
      google,
      sessions,
      registry: { verify: () => null, reload() {} },
    },
    database: db,
    privateOrigin: new URL(origin),
    operations: createOperationsContext(),
    organizationSlug: "demo",
    allowedHosts: [host],
    allowedOrigins: [origin],
    publicIngestHosts: [],
  };
  const app = createPrivateApp({
    ...options,
    ...(previewDirectory === undefined ? {} : { previewDirectory }),
  });
  const worker = createPrivateApp({
    ...options,
    workerScope: { projectSlug: "a" },
  });
  callbacks.push(() => worker.close());
  callbacks.push(() => app.close());
  async function begin({ denied = false, foreign = false } = {}) {
    const verifier = b64(),
      state = b64();
    const challenge = createHash("sha256").update(verifier).digest("base64url");
    const start = await app.inject({
      url: "/auth/mobile/start?" + new URLSearchParams({ challenge, state }),
      headers,
    });
    expect(start.statusCode).toBe(303);
    const login = new URL(String(start.headers.location));
    const cookie = String(start.headers["set-cookie"]).split(";")[0] ?? "";
    const callback = await app.inject({
      url:
        "/auth/google/callback?" +
        new URLSearchParams({
          state: login.searchParams.get("state")!,
          ...(foreign ? { "unapproved-domain": "1" } : {}),
        }),
      headers: { ...headers, cookie: denied ? cookie + "x" : cookie },
    });
    expect(callback.statusCode).toBe(303);
    const target = new URL(String(callback.headers.location), origin);
    expect(target.searchParams.get("state")).toBe(state);
    return { verifier, code: target.searchParams.get("code"), callback };
  }
  function exchange(
    code: string | null,
    verifier: string,
    extra?: Record<string, string>,
  ) {
    return app.inject({
      url: "/auth/mobile/exchange",
      method: "POST",
      headers: { ...headers, ...extra },
      payload: { code, verifier },
    });
  }
  return {
    options,
    app,
    worker,
    sessions,
    db,
    begin,
    exchange,
    advance: (ms: number) => {
      now += ms;
    },
  };
}
const mobile = (token: string) => ({
  ...headers,
  authorization: "SentryBox-Mobile " + token,
});
const day = 86_400_000;

it("mobile_session_is_human_and_revocable", async () => {
  const { app, worker, sessions, begin, exchange } = setup();
  const { code, verifier, callback } = await begin();
  expect(code).toMatch(/^[a-zA-Z0-9_-]{43}$/u);
  expect(callback.headers["set-cookie"]).not.toMatch(/^__Host-sentrybox=/u);
  expect(callback.headers.location).toMatch(
    /^com\.sentrybox\.mobile:\/oauth\/callback\?/u,
  );
  const result = await exchange(code, verifier);
  expect(result.statusCode).toBe(200);
  const { token, profile } = result.json<{
    token: string;
    profile: { accountKey: string; expiresAt: string; email: string };
  }>();
  expect(profile.email).toBe(viewer.email);
  expect(new Date(profile.expiresAt).toISOString()).toBe(
    "2026-12-29T12:00:00.000Z",
  );
  expect((await exchange(code, verifier)).statusCode).toBe(401);
  expect(
    (await app.inject({ url: "/api/projects", headers: mobile(token) }))
      .statusCode,
  ).toBe(200);
  expect(
    (
      await app.inject({
        url: "/api/projects",
        headers: { ...mobile(token), cookie: "__Host-sentrybox=" + token },
      })
    ).statusCode,
  ).toBe(401);
  expect(
    (
      await app.inject({
        url: "/api/projects",
        headers: { ...headers, cookie: "__Host-sentrybox=" + token },
      })
    ).statusCode,
  ).toBe(401);
  expect(
    (
      await app.inject({
        url: "/api/projects",
        headers: { ...mobile(token), origin },
      })
    ).statusCode,
  ).toBe(401);
  expect(
    (
      await app.inject({
        url: "/api/projects",
        headers: { ...headers, authorization: "Bearer " + token },
      })
    ).statusCode,
  ).toBe(401);
  expect(
    (
      await worker.inject({
        url: "/api/0/projects/demo/a/",
        headers: mobile(token),
      })
    ).statusCode,
  ).toBe(403);
  expect(
    (
      await app.inject({
        url: "/api/issues/1",
        method: "DELETE",
        headers: mobile(token),
        payload: {},
      })
    ).statusCode,
  ).toBe(403);
  expect(
    (
      await app.inject({
        url: "/api/projects",
        method: "POST",
        headers: mobile(token),
        payload: {},
      })
    ).statusCode,
  ).toBe(403);
  expect(
    (
      await app.inject({
        url: "/api/webhook-deliveries/1/retry",
        method: "POST",
        headers: mobile(token),
        payload: {},
      })
    ).statusCode,
  ).toBe(403);
  expect(
    (
      await app.inject({
        url: "/api/issues/1/resolve",
        method: "POST",
        headers: mobile(token),
        payload: {},
      })
    ).statusCode,
  ).toBe(428);
  const web = sessions.issue(subject.issuer, subject.sub, viewer);
  const cookie = "__Host-sentrybox=" + web;
  expect(
    (
      await app.inject({
        url: "/auth/mobile/session",
        headers: { ...headers, cookie },
      })
    ).statusCode,
  ).toBe(401);
  const webSession = await app.inject({
    url: "/auth/session",
    headers: { ...headers, cookie },
  });
  expect(webSession.json().accountKey).toBe(profile.accountKey);
  const logout = await app.inject({
    url: "/auth/logout-all",
    method: "POST",
    headers: {
      ...headers,
      cookie,
      origin,
      "x-csrf-token": webSession.json().csrf,
    },
    payload: {},
  });
  expect(logout.statusCode).toBe(204);
  expect(
    (await app.inject({ url: "/api/projects", headers: mobile(token) }))
      .statusCode,
  ).toBe(401);
});

it("rejects wrong binding or verifier, expired exchanges, foreign accounts and mixed exchange methods", async () => {
  const { app, begin, exchange, advance } = setup();
  expect((await begin({ denied: true })).code).toBeNull();
  expect((await begin({ foreign: true })).code).toBeNull();
  const wrong = await begin();
  expect((await exchange(wrong.code, b64())).statusCode).toBe(401);
  const mixed = await begin();
  expect(
    (await exchange(mixed.code, mixed.verifier, { origin })).statusCode,
  ).toBe(401);
  expect(
    (
      await exchange(mixed.code, mixed.verifier, {
        cookie: "irrelevant=browser",
      })
    ).statusCode,
  ).toBe(401);
  const expired = await begin();
  advance(60_000);
  expect((await exchange(expired.code, expired.verifier)).statusCode).toBe(401);
  expect(
    (
      await app.inject({
        url: "/auth/mobile/start?challenge=invalid&state=invalid",
        headers,
      })
    ).statusCode,
  ).toBe(400);
});

it("does not extend idle time on reads and caps qualified activity at 30 days", async () => {
  const { app, begin, exchange, advance } = setup();
  const mint = async () => {
    const { code, verifier } = await begin();
    return mobile((await exchange(code, verifier)).json().token);
  };
  const idle = await mint();
  const active = await mint();
  for (let days = 1; days <= 30; days++) {
    advance(day);
    const read = await app.inject({
      url: "/auth/mobile/session",
      headers: idle,
    });
    expect(read.statusCode).toBe(days < 7 ? 200 : 401);
    const touch = await app.inject({
      url: "/auth/mobile/activity",
      method: "POST",
      headers: active,
      payload: {},
    });
    expect(touch.statusCode).toBe(days < 30 ? 204 : 401);
  }
});

it("returns 412 after a concurrent occurrence and Web confirms only fresh Resolve/Reopen", async () => {
  const { app, db, sessions } = setup();
  const clock = new Date("2026-12-22T11:00:00.000Z");
  const seeded = seedOperatorDatabase(db, clock, "queue");
  const group = seeded.groups[0]!;
  const native = mobile(
    sessions.issueMobile(subject.issuer, subject.sub, viewer),
  );
  const web = {
    ...headers,
    cookie:
      "__Host-sentrybox=" + sessions.issue(subject.issuer, subject.sub, viewer),
  };
  const issue = "/api/issues/" + group.id;
  const current = async (auth: Record<string, string>) =>
    (
      await app.inject({ url: issue + "?view=operator", headers: auth })
    ).json() as { groupValidator: string; issue: { status: string } };
  const get = (validator: string, action: string) =>
    app.inject({
      url: issue + "/" + action,
      method: "POST",
      headers: { ...native, "if-match": validator },
      payload: {},
    });
  const before = await current(native);
  const event = {
    ...group.events[0]!,
    id: randomBytes(16).toString("hex"),
    receivedAt: "2026-12-22T11:01:00.000Z",
  };
  new IssueRepository(db).recordOccurrence({
    projectId: 1,
    event,
    fingerprint: group.fingerprint,
    buildOutbox: () => ({
      deliveryId: randomUUID(),
      mode: "disabled",
      targetUrl: null,
      secretRef: null,
      signature: null,
      body: Buffer.from("{}"),
    }),
  });
  expect((await get(before.groupValidator, "resolve")).statusCode).toBe(412);
  const stale = await current(web);
  expect(stale.issue.status).toBe("unresolved");
  expect((await get(stale.groupValidator, "resolve")).statusCode).toBe(200);
  const resolved = await current(web);
  expect(resolved.issue.status).toBe("resolved");
  expect((await get(resolved.groupValidator, "reopen")).statusCode).toBe(200);
  expect((await current(web)).issue.status).toBe("unresolved");
});

it("serves only the current private Preview offer and asset to a live native operator", async () => {
  const directory = mkdtempSync(join(tmpdir(), "sb-preview-"));
  callbacks.push(() => rmSync(directory, { recursive: true, force: true }));
  const { app, worker, sessions } = setup(directory);
  const bytes = Buffer.from("synthetic signed-APK stand-in");
  const name = "SentryBox-0.1.1-android.apk";
  const asset = PREVIEW_ASSETS + name;
  const android = {
    version: "0.1.1",
    versionCode: 2,
    size: bytes.length,
    sha256: createHash("sha256").update(bytes).digest("hex"),
    url: origin + asset,
  };
  const publish = (url = android.url) =>
    writeFileSync(
      join(directory, "index.json"),
      JSON.stringify({
        schemaVersion: 1,
        channel: "preview",
        android: { ...android, url },
      }),
      { mode: 0o600 },
    );
  const jar = join(directory, name);
  publish();
  writeFileSync(jar, bytes, { mode: 0o600 });
  const token = sessions.issueMobile(subject.issuer, subject.sub, viewer);
  const signedIn = mobile(token);
  expect((await app.inject({ url: PREVIEW_INDEX, headers })).statusCode).toBe(
    401,
  );
  expect(
    (
      await app.inject({
        url: PREVIEW_INDEX,
        headers: {
          ...headers,
          cookie:
            "__Host-sentrybox=" +
            sessions.issue(subject.issuer, subject.sub, viewer),
        },
      })
    ).statusCode,
  ).toBe(403);
  const index = await app.inject({ url: PREVIEW_INDEX, headers: signedIn });
  expect(index.statusCode).toBe(200);
  expect(index.headers["cache-control"]).toBe("private, no-store");
  expect(index.json().android).toEqual(android);
  const file = await app.inject({ url: asset, headers: signedIn });
  expect(file.statusCode).toBe(200);
  expect(file.rawPayload).toEqual(bytes);
  expect(file.headers["content-type"]).toBe(
    "application/vnd.android.package-archive",
  );
  expect((await app.inject({ url: asset, headers })).statusCode).toBe(401);
  expect(
    (await worker.inject({ url: asset, headers: signedIn })).statusCode,
  ).toBe(403);
  for (const url of [
    asset + "?ref=x",
    PREVIEW_ASSETS + "SentryBox-0.1.0-android.apk",
    PREVIEW_ASSETS + "%53entryBox-0.1.1-android.apk",
  ]) {
    expect((await app.inject({ url, headers: signedIn })).statusCode).toBe(404);
  }
  publish("https://example.invalid/elsewhere.apk");
  expect(
    (await app.inject({ url: PREVIEW_INDEX, headers: signedIn })).statusCode,
  ).toBe(404);
  publish();
  writeFileSync(jar, "wrong size");
  expect((await app.inject({ url: asset, headers: signedIn })).statusCode).toBe(
    404,
  );
  rmSync(jar);
  writeFileSync(join(directory, "different.apk"), bytes, { mode: 0o600 });
  symlinkSync(join(directory, "different.apk"), jar);
  expect((await app.inject({ url: asset, headers: signedIn })).statusCode).toBe(
    404,
  );
});

it("does not offer an update when the private Preview channel is disabled", async () => {
  const { app, sessions } = setup();
  const token = sessions.issueMobile(subject.issuer, subject.sub, viewer);
  expect(
    (await app.inject({ url: PREVIEW_INDEX, headers: mobile(token) }))
      .statusCode,
  ).toBe(404);
});

it("isolates internet operators from machine and operational routes", async () => {
  const { options, sessions } = setup();
  const verify = vi.fn(() => ({
    kind: "machine" as const,
    id: "agent",
    client: "skill" as const,
  }));
  const gateway = {
    ...options,
    auth: { ...options.auth, registry: { verify, reload() {} } },
    internetOperator: true,
    privateOrigin: new URL(INTERNET_ORIGIN),
  };
  expect(() =>
    createPrivateApp({ ...gateway, auth: { mode: "local" } }),
  ).toThrow(/Google/);
  expect(() =>
    createPrivateApp({ ...gateway, privateOrigin: new URL(origin) }),
  ).toThrow(/origin/);
  const app = createPrivateApp(gateway);
  callbacks.push(() => app.close());
  const internetHost = gateway.privateOrigin.host;
  const probe = await app.inject({
    url: "/auth/mobile/session",
    headers: { host: internetHost },
  });
  expect(probe.statusCode).toBe(401);
  expect(probe.json()).toMatchObject({ error: { code: "unauthorized" } });
  const get = async (url: string, extra: Record<string, string> = {}) =>
    (await app.inject({ url, headers: { host: internetHost, ...extra } }))
      .statusCode;
  expect(await get("/login")).toBe(200);
  expect(await get("/login", { host })).toBe(403);
  expect(await get("/login", { origin })).toBe(403);
  expect(await get("/api/projects")).toBe(401);
  expect(await get(PREVIEW_INDEX)).toBe(401);
  expect(await get("/api/projects", { authorization: "Bearer " + b64() })).toBe(
    401,
  );
  expect(verify).not.toHaveBeenCalled();
  const browser = {
    cookie:
      "__Host-sentrybox=" + sessions.issue(subject.issuer, subject.sub, viewer),
  };
  const native = {
    authorization:
      "SentryBox-Mobile " +
      sessions.issueMobile(subject.issuer, subject.sub, viewer),
  };
  expect(await get("/api/projects", browser)).toBe(200);
  expect(await get("/api/projects", native)).toBe(200);
  for (const path of [
    "/metrics",
    "/health/live",
    "/health/ready",
    "/api/0/projects/demo/a/",
  ]) {
    expect(await get(path, browser)).toBe(404);
  }
});

it("bounds public sign-in per client without blocking session checks", async () => {
  const { options } = setup();
  const app = createPrivateApp({
    ...options,
    internetOperator: true,
    privateOrigin: new URL(INTERNET_ORIGIN),
  });
  callbacks.push(() => app.close());
  const get = (url: string, ip = "192.0.2.1") =>
    app.inject({
      url,
      headers: { host: new URL(INTERNET_ORIGIN).host, "cf-connecting-ip": ip },
    });
  for (let n = 0; n < 20; n++)
    expect((await get("/auth/mobile/start")).statusCode).not.toBe(429);
  const limited = await get("/auth/google/start?next=/");
  expect(limited.statusCode).toBe(429);
  expect(Number(limited.headers["retry-after"])).toBeGreaterThan(0);
  expect((await get("/auth/mobile/session")).statusCode).toBe(401);
  expect((await get("/auth/mobile/start", "192.0.2.2")).statusCode).not.toBe(
    429,
  );
});
