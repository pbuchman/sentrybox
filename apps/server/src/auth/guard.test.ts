import { randomBytes } from "node:crypto";
import {
  mkdirSync,
  mkdtempSync,
  realpathSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { gunzipSync } from "node:zlib";
import { afterAll, expect, it, vi } from "vitest";
import {
  seedClock,
  seedOperatorDatabase,
} from "../../test/operator-seed.fixture.js";
import { createOperationsContext } from "../operations.js";
import { createPrivateApp } from "../private-app.js";
import { registerStaticUi } from "../static-ui.js";
import { openDatabase } from "../storage/database.js";
import { GoogleLoginError, type GoogleLogin } from "./google.js";
import { digestMachineToken, openRegistry } from "./machines.js";
import { openSessions } from "./sessions.js";

const origin = "https://operator.test:8443";
const validHost = { host: "operator.test:8443" };
const root = mkdtempSync(join(realpathSync(tmpdir()), "guard-"));
mkdirSync(join(root, "assets"));
writeFileSync(join(root, "index.html"), "Private shell");
writeFileSync(join(root, "assets", "console.js"), "private");
const registryPath = join(root, "registry.json");
const clients = [
  "skill",
  "worker",
  "monitor",
  "dev",
  "probe-operator",
  "probe-worker",
  "worker-selector",
];
const tokens = new Map(
  clients.map((id) => [id, randomBytes(32).toString("base64url")]),
);
writeFileSync(
  registryPath,
  JSON.stringify(
    Array.from(tokens, ([id, token]) => ({
      id,
      client:
        id.startsWith("probe-") || id === "worker-selector" ? "probe" : id,
      digest: digestMachineToken(token),
    })),
  ),
  { mode: 0o600 },
);
const binding = randomBytes(32).toString("base64url");
const next = "/organizations/demo/issues/1/?event=42";
const google: GoogleLogin = {
  async begin(destination) {
    if (destination !== next) throw new GoogleLoginError("unavailable");
    return { binding, url: new URL("https://accounts.example.test/") };
  },
  async finish(callback, cookie) {
    if (cookie !== binding) throw new GoogleLoginError("denied");
    if (callback.searchParams.has("expired"))
      throw new GoogleLoginError("expired", next);
    if (callback.searchParams.has("outage"))
      throw new GoogleLoginError("unavailable", next);
    return {
      human: { kind: "human", issuer: "issuer", sub: "subject" },
      viewer: { email: "alex@example.test", name: "Alex Doe", picture: null },
      next,
    };
  },
};
let now = 0;
const sessions = openSessions(":memory:", () => now);
const database = openDatabase(":memory:");
const seed = seedOperatorDatabase(database, seedClock, "queue");
const options = {
  auth: {
    mode: "google" as const,
    google,
    sessions,
    registry: openRegistry(registryPath),
  },
  database,
  operations: createOperationsContext(),
  privateOrigin: new URL(origin),
  organizationSlug: "demo",
  allowedHosts: [validHost.host],
  allowedOrigins: [origin, "https://other.test"],
  publicIngestHosts: ["ingest.test"],
  now: () => seedClock,
};
const app = createPrivateApp(options);
app.get("/api/new-resource", async () => ({ private: true }));
app.head("/api/issues", async () => {});
registerStaticUi(app, { root, organizationSlug: "demo" });
const worker = createPrivateApp({
  ...options,
  workerScope: { projectSlug: "shop-api" },
});
afterAll(async () => {
  await Promise.all([app.close(), worker.close()]);
  sessions.close();
  database.close();
  rmSync(root, { recursive: true });
});

it("denies unauthorized issue reads", async () => {
  expect(
    (await app.inject({ url: "/api/operator/issues", headers: validHost }))
      .statusCode,
  ).toBe(401);
});

const browser = (id = sessions.issue("issuer", "subject")) => ({
  ...validHost,
  cookie: "__Host-sentrybox=" + id,
});
const machine = (id: string) => ({
  ...validHost,
  authorization: "Bearer " + tokens.get(id)!,
});
const get = (
  url: string,
  headers: Record<string, string> = validHost,
  server = app,
) => server.inject({ url, headers });
const json = { origin, "content-type": "application/json" };
const post = (url: string, headers: Record<string, string>) =>
  app.inject({ url, method: "POST", headers, payload: "{}" });
async function login(headers = browser()) {
  const response = await get("/auth/session", headers);
  expect(response.statusCode).toBe(200);
  const { mode, csrf } = response.json<{ mode: string; csrf: string }>();
  expect(mode).toBe("google");
  expect(csrf).toMatch(/^[a-zA-Z0-9_-]{43}$/u);
  return { ...headers, ...json, "x-csrf-token": csrf };
}

it("protects the entire private surface including unknown routes, static assets and downloads", async () => {
  for (const path of [
    "/",
    "/assets/console.js",
    "/api/events/1/download",
    "/api/issues/1/download?archive=gzip",
    "/api/export",
    "/metrics",
    "/health/live",
    "/api/0/projects/demo/shop-api/",
    "/auth/session",
    "/unknown",
  ]) {
    const denied = await get(path);
    expect(denied.statusCode, path).toBe(401);
    expect(denied.json().error.code).toBe("unauthorized");
    expect(denied.headers["cache-control"]).toBe("no-store");
  }
  expect((await post("/api/issues/1/resolve", validHost)).statusCode).toBe(401);
  for (const path of ["/", next]) {
    const shell = await get(path, browser());
    expect(shell.body).toBe("Private shell");
    expect(shell.headers["referrer-policy"]).toBe("same-origin");
  }
  const asset = await get("/assets/console.js", browser());
  expect(asset.body).toBe("private");
  expect(asset.headers["referrer-policy"]).toBe("no-referrer");
  for (const path of [
    "/api/events/1/download",
    "/api/issues/1/download?archive=gzip",
    "/api/export",
  ]) {
    const response = await get(path, browser());
    expect(response.statusCode, path).toBe(200);
    expect(response.headers["cache-control"]).toBe("no-store");
  }
  const rejected = await get("/login", { host: "ingest.test" });
  expect(rejected.statusCode).toBe(403);
  expect(rejected.headers["cache-control"]).toBe("no-store");
});
it("keeps the document policy for local mutations without relaxing Origin checks", async () => {
  const local = createPrivateApp({ ...options, auth: { mode: "local" } });
  registerStaticUi(local, { root, organizationSlug: "demo" });
  try {
    expect((await get("/", validHost, local)).headers["referrer-policy"]).toBe(
      "same-origin",
    );
    const response = await get("/auth/session", validHost, local);
    expect(response.headers["referrer-policy"]).toBe("no-referrer");
    expect(response.json()).toEqual({ mode: "local" });
    for (const url of ["/auth/preferences", "/auth/session/ready"]) {
      expect(
        (
          await local.inject({
            method: "POST",
            url,
            headers: { ...validHost, ...json },
            payload: {},
          })
        ).statusCode,
      ).toBe(404);
    }
    const denied = await local.inject({
      url: "/api/issues/1/resolve",
      method: "POST",
      headers: { ...validHost, ...json, origin: "null" },
      payload: "{}",
    });
    expect(denied.statusCode).toBe(403);
  } finally {
    await local.close();
  }
});

it("denies ambiguous and invalid authentication without falling back to cookies", async () => {
  const customer = browser();
  for (const headers of [
    { ...customer, ...machine("skill") },
    { ...customer, authorization: "Basic test" },
    { ...customer, cookie: customer.cookie + "; " + customer.cookie },
    browser("invalid"),
    { ...validHost, authorization: "Bearer bogus" },
    { ...validHost, authorization: "Bearer " + "a".repeat(43) },
  ])
    expect((await get("/api/projects", headers)).statusCode).toBe(401);
  expect(
    (
      await get("/api/projects", {
        ...machine("skill"),
        cookie: "__Host-sentrybox-login=other",
      })
    ).statusCode,
  ).toBe(401);
});
it("restores the original assignment after sign-in", async () => {
  const redirect = await get("/?agentTask=42&code=discard", {
    ...validHost,
    accept: "text/html",
  });
  expect(redirect.statusCode).toBe(303);
  const login = new URL(String(redirect.headers.location), origin);
  const next = login.searchParams.get("next");
  expect(next).toBe("/?agentTask=42");
  expect((await get(login.pathname + login.search)).body).toContain(
    'href="/auth/google/start?next=%2F%3FagentTask%3D42"',
  );
  const finish = vi.spyOn(google, "finish").mockResolvedValueOnce({
    human: { kind: "human", issuer: "issuer", sub: "subject" },
    next: "/?agentTask=42",
  });
  try {
    expect((await get("/auth/google/callback?code=ok")).headers.location).toBe(
      "/?agentTask=42",
    );
  } finally {
    finish.mockRestore();
  }
});

it("redirects HTML navigation only and retains a validated deep link", async () => {
  const html = { ...validHost, accept: "text/html" };
  const redirect = await get(next, html);
  expect(redirect.statusCode).toBe(303);
  const target = new URL(String(redirect.headers.location), origin);
  expect(target.pathname).toBe("/login");
  expect(target.searchParams.get("next")).toBe(next);
  const login = await get(target.pathname + target.search);
  expect(login.headers["referrer-policy"]).toBe("no-referrer");
  expect(login.body).toContain("Sign in with Google");
  expect(login.body).toContain(encodeURIComponent(next));
  expect(login.body).not.toContain("Private shell");
  expect((await get("/api/issues", html)).statusCode).toBe(401);
  expect((await get("/assets/console.js", html)).statusCode).toBe(401);
  expect((await get("/login?next=https://other.test/")).body).not.toContain(
    "other.test",
  );
  expect((await get("/login", validHost, worker)).statusCode).toBe(401);
  expect((await post("/login", validHost)).statusCode).toBe(401);
});

it.each([
  "/?scope=set&project=shop&project=shop-api&status=unresolved&level=error&level=fatal",
  "/?project=shop&issue=41",
  "/?project=shop&issue=41&event=e1",
  "/?project=shop&issue=41&event=e1&query=/checkout",
  "/?%70roject=shop&%69ssue=41&ev%65nt=e1",
  "/organizations/demo/issues/41/events/e1/?project=shop&window=1h&asOf=2026-07-30T12%3A00%3A00.000Z",
])(
  "T02 · Powrót po wygaśnięciu — keeps only console parameters on HTML entry and retry at %s",
  async (destination) => {
    const mixed =
      destination +
      "&code=unused%2Fvalue&state=unused&draft=unused&next=unused&%63ode=unused&st%61te=unused";
    const redirect = await get(mixed, { ...validHost, accept: "text/html" });
    expect(redirect.statusCode).toBe(303);
    expect(redirect.headers["cache-control"]).toBe("no-store");
    const target = new URL(String(redirect.headers.location), origin);
    expect(target.searchParams.get("next")).toBe(destination);
    const retry = await get(
      "/login?state=expired&next=" + encodeURIComponent(mixed),
    );
    expect(retry.body).toContain("Sign-in expired");
    expect(retry.body).toContain(
      'href="/auth/google/start?next=' + encodeURIComponent(destination) + '"',
    );
    expect(retry.body).not.toContain("unused");
  },
);

it("T02 · Powrót po wygaśnięciu — filters direct login starts and rejects unsupported return paths", async () => {
  const start = await get(
    "/auth/google/start?next=" +
      encodeURIComponent(next + "&code=unused&state=unused"),
  );
  expect(start.headers.location).toBe("https://accounts.example.test/");
  for (const invalid of [
    "//other.test/",
    "/api/projects",
    "/auth/google/callback",
    "/?project=shop#fragment",
    "/?query=%252f",
    "/?query=" + "a".repeat(4096),
  ]) {
    const page = await get(
      "/login?state=expired&next=" + encodeURIComponent(invalid),
    );
    expect(page.body).toContain('href="/auth/google/start?next=%2F"');
  }
});
it("T02 · Powrót po wygaśnięciu — a failed provider start retains the validated destination for retry", async () => {
  const destination = "/?project=shop&issue=41&event=e1";
  const response = await get(
    "/auth/google/start?next=" + encodeURIComponent(destination),
  );
  expect(response.statusCode).toBe(303);
  expect(response.headers.location).toBe(
    "/login?" +
      new URLSearchParams({ state: "unavailable", next: destination }),
  );
});

it("T03 · Dane konta i granica sesji — issues a fresh cookie, expires the transaction and isolates profile data", async () => {
  const start = await get(
    "/auth/google/start?next=" + encodeURIComponent(next),
  );
  expect(start.statusCode).toBe(303);
  expect(start.headers["referrer-policy"]).toBe("no-referrer");
  expect(start.headers.location).toBe("https://accounts.example.test/");
  expect(start.cookies[0]).toMatchObject({
    name: "__Host-sentrybox-login",
    value: binding,
    secure: true,
    httpOnly: true,
    maxAge: 600,
  });
  const old = browser();
  const callback = await get("/auth/google/callback?code=private&state=state", {
    ...old,
    cookie: old.cookie + "; __Host-sentrybox-login=" + binding,
  });
  expect(callback.statusCode).toBe(303);
  expect(callback.headers.location).toBe(next);
  expect(callback.headers["referrer-policy"]).toBe("no-referrer");
  expect(callback.cookies).toContainEqual(
    expect.objectContaining({ name: "__Host-sentrybox-login", maxAge: 0 }),
  );
  const session = callback.cookies.find((c) => c.name === "__Host-sentrybox");
  expect(session).toMatchObject({
    path: "/",
    secure: true,
    httpOnly: true,
    sameSite: "Lax",
    maxAge: 2592000,
  });
  expect("__Host-sentrybox=" + session!.value).not.toBe(old.cookie);
  expect(
    callback.cookies.some(({ name }) => name === "__Host-sentrybox-switch"),
  ).toBe(false);
  expect(sessions.read(session!.value)).toEqual({
    kind: "human",
    issuer: "issuer",
    sub: "subject",
  });
  const one = browser(session!.value);
  const other = { email: "another@example.test", name: null, picture: null };
  const two = browser(sessions.issue("issuer", "another", other));
  const response = await get("/auth/session", one);
  expect(response.headers["cache-control"]).toBe("no-store");
  const body = response.json();
  expect(body.viewer).toEqual({
    email: "alex@example.test",
    name: "Alex Doe",
    picture: null,
  });
  expect((await get("/auth/session", two)).json().viewer).toEqual(other);
  expect((await get("/auth/session", old)).json().viewer).toBeNull();
  expect((await get("/api/projects", one)).body).not.toContain(
    body.viewer.email,
  );
  expect(database.serialize().includes(Buffer.from(body.viewer.email))).toBe(
    false,
  );
  expect((await get("/auth/session", machine("skill"))).statusCode).toBe(403);
});
it("T03 · Dane konta i granica sesji — a profile read failure degrades only the display of an authenticated session", async () => {
  const readViewer = vi.spyOn(sessions, "viewer").mockImplementation(() => {
    throw new Error("Display details unavailable");
  });
  try {
    expect((await get("/auth/session")).statusCode).toBe(401);
    expect(readViewer).not.toHaveBeenCalled();
    const headers = browser();
    const response = await get("/auth/session", headers);
    expect(response.statusCode).toBe(200);
    expect(response.json().viewer).toBeNull();
    expect(
      (await get("/api/operator/issues?project=shop-api", headers)).statusCode,
    ).toBe(200);
    expect(readViewer).toHaveBeenCalledOnce();
  } finally {
    readViewer.mockRestore();
  }
});
it("T02.1 identifies only a live same-subject predecessor while still denying its reads and writes", async () => {
  const old = sessions.issue("issuer", "subject");
  expect(sessions.confirmBrowserReady(old)).toBe(true);
  const first = browser(old);
  const session = await get("/auth/session", first);
  const previous = {
    "x-session-view": String(session.headers["x-session-view"]),
  };
  const callback = await get("/auth/google/callback", {
    ...first,
    cookie: first.cookie + "; __Host-sentrybox-login=" + binding,
  });
  const id = callback.cookies.find(
    (item) => item.name === "__Host-sentrybox",
  )!.value;
  expect(id === old).toBe(false);
  const current = browser(id);
  const fresh = await get("/auth/session", current);
  expect(fresh.headers["x-session-view"] === previous["x-session-view"]).toBe(
    false,
  );
  expect(fresh.headers["x-session-changed"]).toBeUndefined();
  const headers = { ...current, ...previous };
  for (const response of [
    await get("/api/projects", headers),
    await get("/auth/session", headers),
    await post("/auth/preferences", {
      ...headers,
      ...json,
      "x-csrf-token": fresh.json().csrf,
    }),
  ]) {
    expect(response.statusCode).toBe(403);
    expect(response.headers["x-session-changed"]).toBe("1");
    expect(response.headers["x-session-renewed"]).toBe("1");
    expect(response.headers["x-session-view"]).toBeUndefined();
    expect(response.cookies).toHaveLength(0);
    expect(response.json().error.code).toBe("forbidden");
  }
  const other = sessions.issue("issuer", "subject");
  sessions.confirmBrowserReady(other);
  const unrelated = await get("/api/projects", {
    ...browser(other),
    ...previous,
  });
  expect(unrelated.statusCode).toBe(403);
  expect(unrelated.headers["x-session-renewed"]).toBeUndefined();
  sessions.revoke(old);
  const revoked = await get("/api/projects", headers);
  expect(revoked.statusCode).toBe(403);
  expect(revoked.headers["x-session-renewed"]).toBeUndefined();
  expect((await get("/api/projects", current)).statusCode).toBe(200);
});

it("T03 · an active document cannot silently follow a shared cookie to a different account", async () => {
  const first = browser(sessions.issue("issuer", "first"));
  const session = await get("/auth/session", first);
  const view = session.headers["x-session-view"];
  expect(typeof view).toBe("string");
  const previous = { "x-session-view": String(view) };
  expect(
    (await get("/api/projects", { ...first, ...previous })).statusCode,
  ).toBe(200);
  const login = await get("/auth/google/callback", {
    ...first,
    cookie: first.cookie + "; __Host-sentrybox-login=" + binding,
  });
  const id = login.cookies.find(
    (item) => item.name === "__Host-sentrybox",
  )!.value;
  const next = browser(id);
  for (const path of ["/api/projects", "/auth/session"]) {
    const response = await get(path, { ...next, ...previous });
    expect(response.statusCode).toBe(403);
    expect(response.headers["x-session-changed"]).toBe("1");
    expect(response.headers["x-session-renewed"]).toBeUndefined();
    expect(response.cookies).toHaveLength(0);
  }
  const current = await get("/auth/session", next);
  expect(current.headers["x-session-changed"]).toBe("1");
  // Headers may reach a browser that closes before it receives the body.
  expect((await get("/auth/session", next)).headers["x-session-changed"]).toBe(
    "1",
  );
  const confirmation = {
    ...next,
    ...json,
    "x-session-view": String(current.headers["x-session-view"]),
    "x-csrf-token": current.json().csrf,
  };
  expect(
    (await post("/auth/session/ready", { ...confirmation, ...previous }))
      .statusCode,
  ).toBe(403);
  expect((await get("/auth/session", next)).headers["x-session-changed"]).toBe(
    "1",
  );
  for (let i = 0; i < 2; i++) {
    const ready = await post("/auth/session/ready", confirmation);
    expect(ready.statusCode).toBe(204);
    expect(ready.headers["cache-control"]).toBe("no-store");
    expect(
      (await get("/auth/session", next)).headers["x-session-changed"],
    ).toBeUndefined();
  }
  expect(current.headers["x-session-view"] === view).toBe(false);
  const denied = await post("/auth/logout", {
    ...next,
    ...json,
    ...previous,
    "x-csrf-token": current.json().csrf,
  });
  expect(denied.statusCode).toBe(403);
  expect(denied.headers["x-session-changed"]).toBe("1");
  expect((await get("/auth/session", browser(id))).statusCode).toBe(200);
});
it.each([
  ["expired", "expired"],
  ["outage", "unavailable"],
  ["missing", "denied"],
])("uses a clean recovery URL for %s", async (query, state) => {
  const response = await get(
    "/auth/google/callback?code=sensitive&" + query,
    query === "missing"
      ? validHost
      : { ...validHost, cookie: "__Host-sentrybox-login=" + binding },
  );
  expect(response.statusCode).toBe(303);
  expect(response.headers.location).not.toContain("sensitive");
  const target = new URL(String(response.headers.location), origin);
  expect(target.pathname).toBe("/login");
  expect(target.searchParams.get("state")).toBe(state);
  if (query !== "missing") expect(target.searchParams.get("next")).toBe(next);
  expect(response.cookies).toHaveLength(1);
  expect(response.cookies[0]).toMatchObject({
    name: "__Host-sentrybox-login",
    maxAge: 0,
  });
  expect(response.headers["referrer-policy"]).toBe("no-referrer");
});

it("shares CSRF per session, denies wrong Origin and missing JSON", async () => {
  const one = await login();
  const two = await login();
  expect((await get("/auth/session", one)).json().csrf).toBe(
    one["x-csrf-token"],
  );
  expect(two["x-csrf-token"]).not.toBe(one["x-csrf-token"]);
  for (const url of [
    "/auth/activity",
    "/auth/preferences",
    "/auth/session/ready",
    "/auth/logout",
    "/auth/logout-all",
    "/api/issues/1/resolve",
  ]) {
    expect((await post(url, { ...one, origin: "null" })).statusCode).toBe(403);
    expect(
      (await post(url, { ...one, origin: "https://other.test" })).statusCode,
    ).toBe(403);
    expect(
      (await post(url, { ...one, "x-csrf-token": two["x-csrf-token"] }))
        .statusCode,
    ).toBe(403);
    expect(
      (await post(url, { ...one, "content-type": "text/plain" })).statusCode,
    ).toBe(415);
    expect((await post(url, { ...browser(), ...json })).statusCode).toBe(403);
  }
});

it.each(["/auth/logout", "/auth/logout-all"])(
  "T05 · Rozdzielenie dwóch wylogowań — %s respects A1, A2 and B1",
  async (path) => {
    const a1 = await login();
    const a2 = await login();
    const b1 = browser(sessions.issue("issuer", "another"));
    const response = await post(path, a1);
    expect(response.statusCode).toBe(204);
    expect(response.cookies[0]).toMatchObject({
      name: "__Host-sentrybox",
      maxAge: 0,
    });
    for (const resource of ["/api/projects", "/auth/session"]) {
      expect((await get(resource, a1)).statusCode).toBe(401);
      expect((await get(resource, a2)).statusCode).toBe(
        path === "/auth/logout-all" ? 401 : 200,
      );
      expect((await get(resource, b1)).statusCode).toBe(200);
    }
    expect((await post(path, a1)).statusCode).toBe(401);
  },
);

it("keeps polling idle and extends only a valid activity request", async () => {
  const idle = await login();
  const active = await login();
  now += 6 * 86400000;
  expect(
    (await get("/api/operator/issues?project=shop-api", idle)).statusCode,
  ).toBe(200);
  expect((await post("/auth/activity", active)).statusCode).toBe(204);
  now += 86400000;
  expect((await get("/auth/session", idle)).statusCode).toBe(401);
  expect((await get("/auth/session", active)).statusCode).toBe(200);
});

it("limits skill access by registered route and method, strips catalogue data and preserves validators", async () => {
  const skill = machine("skill");
  const projects = await get("/api/projects", skill);
  expect(Object.keys(projects.json())).toEqual(["items"]);
  expect(projects.json().items).toContainEqual({
    slug: "shop-api",
    enabled: true,
  });
  const exported = await get("/api/export?project=shop-api", skill);
  expect(exported.statusCode).toBe(200);
  expect(exported.headers["content-type"]).toContain("application/x-ndjson");
  expect(exported.headers["content-encoding"]).toBe("gzip");
  const lines = gunzipSync(exported.rawPayload)
    .toString("utf8")
    .trimEnd()
    .split("\n");
  expect(JSON.parse(lines[0]!)).toHaveProperty("id");
  for (const path of ["/api/operator/issues?project=shop-api", "/api/issues/1"])
    expect((await get(path, skill)).statusCode, path).toBe(200);
  for (const path of [
    "/api/issues",
    "/api/issues/1/download",
    "/api/issues/1/events",
    "/api/0/projects/demo/shop-api/",
    "/api/operator/project-counts",
    "/api/projects/unknown",
    "/metrics",
    "/auth/session",
    "/login",
    "/auth/google/start",
    "/auth/google/callback",
    "/",
    "/assets/console.js",
  ])
    expect((await get(path, skill)).statusCode, path).toBe(403);
  for (const path of [
    "/api/projects",
    "/api/webhook-deliveries/1/retry",
    "/api/issues/1/reopen",
    "/auth/logout",
  ])
    expect((await post(path, { ...skill, ...json })).statusCode).toBe(403);
  expect(
    (
      await app.inject({
        method: "DELETE",
        url: "/api/issues/1",
        headers: { ...skill, ...json },
        payload: "{}",
      })
    ).statusCode,
  ).toBe(403);
  const headers = { ...skill, ...json };
  const validator = (await get("/api/issues/1?view=operator", skill)).json()
    .groupValidator;
  expect(
    (
      await post("/api/issues/1/resolve", {
        ...headers,
        "if-match": '"' + "x".repeat(43) + '"',
      })
    ).statusCode,
  ).toBe(412);
  expect(
    (await post("/api/issues/1/resolve", { ...headers, "if-match": validator }))
      .statusCode,
  ).toBe(200);
});
it("reserves private notice GETs for the skill even on an unconfigured operator", async () => {
  const url =
    "/api/operator/dotmail/notices/9824a6bc-a8dc-4d06-b0a2-bc7695d5303f?taskId=42&revision=1";
  expect((await get(url)).statusCode).toBe(401);
  expect((await get(url, browser())).statusCode).toBe(403);
  for (const id of clients) {
    const response = await get(url, machine(id));
    expect(response.statusCode, id).toBe(id === "skill" ? 404 : 403);
    expect((await get(url, machine(id), worker)).statusCode, id).toBe(403);
  }
  for (const method of ["HEAD", "POST"] as const)
    expect(
      (await app.inject({ method, url, headers: machine("skill") })).statusCode,
    ).toBe(403);
});

it("isolates worker, probe, monitoring and development credentials", async () => {
  const project = "/api/0/projects/demo/shop-api/";
  const scoped = machine("worker");
  expect((await get(project, scoped, worker)).statusCode).toBe(200);
  expect(
    (await get("/api/0/projects/demo/billing/", scoped, worker)).statusCode,
  ).toBe(404);
  expect((await get(project, scoped)).statusCode).toBe(403);
  expect((await get(project, browser(), worker)).statusCode).toBe(403);
  expect((await get("/api/0/unknown", scoped, worker)).statusCode).toBe(403);
  for (const [listener, server] of [
    ["operator", app],
    ["worker", worker],
  ] as const) {
    for (const id of ["operator", "worker"]) {
      for (const path of ["/health/live", "/health/ready"]) {
        const response = await get(path, machine("probe-" + id), server);
        if (id === listener) expect([200, 503]).toContain(response.statusCode);
        else expect(response.statusCode).toBe(403);
      }
    }
  }
  expect((await get("/metrics", machine("monitor"))).statusCode).toBe(200);
  expect((await get("/health/live", machine("monitor"))).statusCode).toBe(403);
  expect(
    (await get("/health/ready", machine("monitor"), worker)).statusCode,
  ).toBe(403);
  expect((await get("/metrics", machine("probe-operator"))).statusCode).toBe(
    403,
  );
  expect((await get("/api/issues/1", machine("dev"))).statusCode).toBe(200);
  expect(
    (await post("/api/issues/1/resolve", { ...machine("dev"), ...json }))
      .statusCode,
  ).toBe(403);
  for (const path of [
    "/metrics",
    "/auth/session",
    "/api/does-not-exist",
    "/api/0/not-registered",
  ])
    expect((await get(path, machine("dev"))).statusCode).toBe(403);
});

it("selects the latest retained issue only from the configured worker project", async () => {
  const response = await get(
    "/health/probe-issue?project=billing",
    machine("worker-selector"),
    worker,
  );
  expect(response.statusCode).toBe(200);
  expect(response.json()).toEqual({
    project: "shop-api",
    issueId: seed.groups[1]!.id,
  });
  expect(response.headers["cache-control"]).toBe("no-store");
});

it("returns a null issue when the assigned project has no retained events", async () => {
  const isolated = openDatabase(":memory:");
  const { groups } = seedOperatorDatabase(isolated, seedClock, "queue");
  const billing = groups.find(({ slug }) => slug === "billing")!;
  isolated.prepare("DELETE FROM events WHERE issue_id = ?").run(billing.id);
  const server = createPrivateApp({
    ...options,
    database: isolated,
    workerScope: { projectSlug: "billing" },
  });
  try {
    const response = await get(
      "/health/probe-issue",
      machine("worker-selector"),
      server,
    );
    expect(response.statusCode).toBe(200);
    expect(response.json()).toEqual({ project: "billing", issueId: null });
  } finally {
    await server.close();
    isolated.close();
  }
});

it("denies the selector on a worker without an assigned project", async () => {
  const unassigned = createPrivateApp({
    ...options,
    workerScope: { projectSlug: null },
  });
  try {
    const response = await get(
      "/health/probe-issue",
      machine("worker-selector"),
      unassigned,
    );
    expect(response.statusCode).toBe(403);
  } finally {
    await unassigned.close();
  }
});

it("authorizes only the selector probe on the exact Google worker GET route", async () => {
  const path = "/health/probe-issue";
  const selector = machine("worker-selector");
  expect((await get(path, validHost, worker)).statusCode).toBe(401);
  expect((await get(path, browser(), worker)).statusCode).toBe(403);
  for (const id of clients.filter((id) => id !== "worker-selector"))
    expect((await get(path, machine(id), worker)).statusCode, id).toBe(403);
  expect((await get(path, selector)).statusCode).toBe(403);
  for (const url of [
    "/health/live",
    "/health/ready",
    "/api/0/projects/demo/shop-api/",
    "/api/0/organizations/demo/issues/1/",
  ])
    expect((await get(url, selector, worker)).statusCode, url).toBe(403);
  for (const method of ["HEAD", "POST"] as const)
    expect(
      (await worker.inject({ url: path, method, headers: selector }))
        .statusCode,
    ).toBe(403);

  const local = createPrivateApp({
    ...options,
    auth: { mode: "local" },
    workerScope: { projectSlug: "shop-api" },
  });
  try {
    expect((await get(path, selector, local)).statusCode).toBe(404);
  } finally {
    await local.close();
  }
});

it("denies future API routes by default while retaining registered development HEAD requests", async () => {
  expect((await get("/api/new-resource", machine("dev"))).statusCode).toBe(403);
  expect(
    (
      await app.inject({
        method: "HEAD",
        url: "/api/issues",
        headers: machine("dev"),
      })
    ).statusCode,
  ).toBe(200);
});
it("signals stale CSRF distinctly so a tab can refresh its token", async () => {
  const customer = await login();
  const response = await post("/auth/activity", {
    ...customer,
    "x-csrf-token": "a".repeat(43),
  });
  expect(response.statusCode).toBe(403);
  expect(response.headers["x-csrf-refresh"]).toBe("required");
});

function saveSettings(headers: Record<string, string>, patch: unknown) {
  return app.inject({
    method: "POST",
    url: "/auth/preferences",
    headers,
    payload: JSON.stringify(patch),
  });
}

it("T07 · Preferences follow the issuer and subject across sessions and both logout actions", async () => {
  const account = () => browser(sessions.issue("issuer", "operator-a"));
  const one = await login(account());
  const two = await login(account());
  const preferences = async (headers: Record<string, string>) =>
    (await get("/auth/session", headers)).json().preferences;
  expect(await preferences(one)).toBeNull();
  const changes = await Promise.all([
    saveSettings(one, { theme: "dark" }),
    saveSettings(two, { lastScope: "project=shop" }),
  ]);
  for (const response of changes) {
    expect(response.statusCode).toBe(204);
    expect(response.headers["cache-control"]).toBe("no-store");
    expect(response.body).toBe("");
  }
  expect((await saveSettings(one, { expanded: false })).statusCode).toBe(204);
  expect((await post("/auth/logout", one)).statusCode).toBe(204);
  expect((await saveSettings(one, { theme: "light" })).statusCode).toBe(401);
  for (const other of [
    browser(sessions.issue("issuer", "operator-b")),
    browser(sessions.issue("another", "operator-a")),
  ])
    expect(await preferences(other)).toBeNull();
  expect((await post("/auth/logout-all", two)).statusCode).toBe(204);
  const a = await login(account());
  expect(await preferences(a)).toEqual({
    theme: "dark",
    expanded: false,
    lastScope: "project=shop",
  });
  for (const lastScope of [
    "scope=all",
    "scope=set&project=shop&project=shop-api",
    null,
  ]) {
    expect((await saveSettings(a, { lastScope })).statusCode).toBe(204);
    expect(await preferences(a)).toEqual({
      theme: "dark",
      expanded: false,
      lastScope,
    });
  }
  expect(
    database.serialize().includes(Buffer.from("operator_preferences")),
  ).toBe(false);
});

it("T07 · rejects extra data and noncanonical scopes atomically, on the Google operator listener only", async () => {
  const customer = await login(browser(sessions.issue("issuer", "strict")));
  for (const patch of [
    null,
    [],
    {},
    { theme: "blue" },
    { expanded: 1 },
    { theme: "dark", issuer: "other" },
    { sub: "other" },
    { archive: [] },
    { views: [] },
    { query: "synthetic" },
    { form: {} },
    ...[
      "project=shop&query=synthetic",
      "scope=all&project=shop",
      "project=shop&status=open",
      "project=shop&project=shop-api",
      "project=shop&scope=set&project=shop-api",
      "scope=set&project=shop",
      "scope=set&project=shop&project=shop",
      "scope=set" +
        Array.from({ length: 21 }, (_, i) => "&project=p" + i).join(""),
      "project=%73hop",
      "project=shop&",
      "project=shop/other",
      "project=",
      "project=" + "x".repeat(129),
      true,
    ].map((lastScope) => ({ theme: "light", lastScope })),
  ])
    expect((await saveSettings(customer, patch)).statusCode).toBe(400);
  expect((await get("/auth/session", customer)).json().preferences).toBeNull();
  expect((await saveSettings(validHost, { theme: "dark" })).statusCode).toBe(
    401,
  );
  for (const client of clients)
    expect(
      (await saveSettings({ ...machine(client), ...json }, { theme: "dark" }))
        .statusCode,
    ).toBe(403);
  expect(
    (
      await worker.inject({
        method: "POST",
        url: "/auth/preferences",
        headers: customer,
        payload: { theme: "dark" },
      })
    ).statusCode,
  ).toBe(403);
  const stale = (await get("/auth/session", browser())).headers[
    "x-session-view"
  ];
  const denied = await saveSettings(
    { ...customer, "x-session-view": String(stale) },
    { theme: "dark" },
  );
  expect(denied.statusCode).toBe(403);
  expect(denied.headers["x-session-changed"]).toBe("1");
  expect((await get("/auth/session", customer)).json().preferences).toBeNull();
});

it("T07 · preference writes require a live session and the protected store survives reopening", () => {
  const path = join(root, "preferences.sqlite");
  let time = 0;
  const store = openSessions(path, () => time);
  try {
    const id = store.issue("issuer", "operator");
    expect(store.savePreferences(id, { lastScope: "project=shop" })).toBe(true);
    time += 7 * 86400000;
    expect(store.savePreferences(id, { theme: "dark" })).toBe(false);
    expect(store.preferences(id)).toBeNull();
    store.clear();
  } finally {
    store.close();
  }
  const reopened = openSessions(path, () => time);
  try {
    const id = reopened.issue("issuer", "operator");
    expect(reopened.preferences(id)).toEqual({
      theme: "system",
      expanded: true,
      lastScope: "project=shop",
    });
    reopened.revoke(id);
    expect(reopened.savePreferences(id, { theme: "dark" })).toBe(false);
  } finally {
    reopened.close();
  }
});

it("T07 · only a live operator document can acknowledge local cleanup, without extending idle time", async () => {
  const customer = await login(browser(sessions.issue("issuer", "cleanup")));
  const path = "/auth/session/ready";
  const session = await get("/auth/session", customer);
  const headers = {
    ...customer,
    "x-session-view": String(session.headers["x-session-view"]),
  };
  expect((await post(path, customer)).statusCode).toBe(403);
  expect((await post(path, validHost)).statusCode).toBe(401);
  for (const client of clients)
    expect((await post(path, { ...machine(client), ...json })).statusCode).toBe(
      403,
    );
  expect(
    (await worker.inject({ method: "POST", url: path, headers, payload: "{}" }))
      .statusCode,
  ).toBe(403);
  now += 6 * 86400000;
  expect((await post(path, headers)).statusCode).toBe(204);
  now += 86400000;
  expect((await get("/auth/session", headers)).statusCode).toBe(401);
  expect((await post(path, headers)).statusCode).toBe(401);
});

it("T07 · pending and confirmed browser cleanup survive reopening and follow their session only", () => {
  const path = join(root, "browser-ready.sqlite");
  const store = openSessions(path, () => 0);
  const a = store.issue("issuer", "operator");
  const b = store.issue("issuer", "operator");
  try {
    expect(store.browserReady(a)).toBe(false);
    expect(store.confirmBrowserReady(a)).toBe(true);
  } finally {
    store.close();
  }
  const reopened = openSessions(path, () => 0);
  try {
    expect(reopened.browserReady(a)).toBe(true);
    expect(reopened.browserReady(b)).toBe(false);
    reopened.revoke(a);
    expect(reopened.browserReady(a)).toBe(false);
    expect(reopened.confirmBrowserReady(a)).toBe(false);
  } finally {
    reopened.close();
  }
});

it("shares an explicit request across browser, Android and the scoped skill without mixing roles", async () => {
  const isolated = openDatabase(":memory:");
  const { webhookId, lastMatchId, groups } = seedOperatorDatabase(
    isolated,
    seedClock,
    "queue",
  );
  const sessions = openSessions(":memory:", () => +seedClock);
  const api = createPrivateApp({
    ...options,
    database: isolated,
    auth: { ...options.auth, sessions },
    now: () => new Date(+seedClock + 5000),
  });
  const viewer = {
    email: "operator@example.test",
    name: "Alex",
    picture: null,
  };
  const web = browser(sessions.issue("issuer", "subject", viewer));
  const phone = {
    ...validHost,
    authorization:
      "SentryBox-Mobile " + sessions.issueMobile("issuer", "subject", viewer),
  };
  const skill = machine("skill");
  const queue = "/api/operator/agent-queue";
  const issue = "/api/issues/" + String(webhookId);
  const agent = issue + "/agent";
  const detail = issue + "?view=operator";
  const scope = "?project=shop-api";
  const read = (url: string, headers: Record<string, string>) =>
    get(url, headers, api);
  const send = (
    url: string,
    headers: Record<string, string>,
    payload: Record<string, unknown>,
  ) => api.inject({ method: "POST", url, headers, payload });
  try {
    const csrf = (await read("/auth/session", web)).json().csrf;
    const human = { ...web, ...json, "x-csrf-token": csrf };
    const before = (await read(detail, web)).json();
    const match = { "if-match": before.groupValidator };
    const instructions = "Investigate the selected occurrence.";
    const enqueue = { action: "enqueue", eventId: lastMatchId, instructions };
    for (const id of ["dev", "worker", "probe-operator", "monitor"]) {
      expect((await read(queue + scope, machine(id))).statusCode).toBe(403);
      expect(
        (await send(queue + "/1/claim", { ...machine(id), ...json }, {}))
          .statusCode,
      ).toBe(403);
    }
    expect((await read(queue + scope, validHost)).statusCode).toBe(401);
    expect((await read(queue + "?scope=all", skill)).statusCode).toBe(403);
    expect(
      (await send(agent, { ...skill, ...json, ...match }, enqueue)).statusCode,
    ).toBe(403);
    expect(
      (await send(agent, { ...web, ...json, ...match }, enqueue)).statusCode,
    ).toBe(403);
    expect((await send(agent, phone, enqueue)).statusCode).toBe(428);
    const sent = await send(agent, { ...phone, ...match }, enqueue);
    expect(sent.statusCode).toBe(200);
    const task = sent.json().task;
    expect(task).toMatchObject({
      requestedBy: "Alex",
      status: "queued",
      eventId: lastMatchId,
      instructions,
    });
    expect((await read(detail, web)).json()).toMatchObject({
      agentTask: task,
      issue: before.issue,
      groupValidator: before.groupValidator,
    });
    expect((await read(detail, machine("dev"))).json()).not.toHaveProperty(
      "agentTask",
    );
    const linked = queue + "/" + String(task.id);
    expect((await read(linked, web)).json()).toEqual({ v: 1, task });
    for (const headers of [phone, skill, machine("dev")]) {
      expect((await read(linked, headers)).statusCode).toBe(403);
    }
    const revoked = sessions.issue("issuer", "subject", viewer);
    sessions.revoke(revoked);
    expect((await read(linked, browser(revoked))).statusCode).toBe(401);
    expect((await read(queue + scope, phone)).json().items).toHaveLength(1);
    const pending = await read(queue + scope + "&status=queued", skill);
    expect(pending.json().items).toMatchObject([task]);
    expect(pending.body).not.toContain(viewer.email);
    const evidence =
      issue + "/events/by-id?taskId=" + String(task.id) + "&eventId=";
    expect((await read(evidence + lastMatchId, skill)).json().eventId).toBe(
      lastMatchId,
    );
    expect(
      (await read(evidence + groups[0]!.events[0]!.id, skill)).statusCode,
    ).toBe(404);
    expect(
      (await read(issue + "/events/by-id?eventId=" + lastMatchId, skill))
        .statusCode,
    ).toBe(400);
    for (const operator of [phone, web]) {
      expect(
        (await read(evidence + lastMatchId, operator)).json().eventId,
      ).toBe(lastMatchId);
      expect(
        (await read(evidence + groups[0]!.events[0]!.id, operator)).statusCode,
      ).toBe(404);
    }
    const rows = (
      await read(
        "/api/operator/issues" + scope + "&issueId=" + String(webhookId),
        web,
      )
    ).json().items;
    expect(rows).toMatchObject([{ agentStatus: "queued", id: webhookId }]);
    const dashboard = (
      await read("/api/operator/dashboard" + scope, phone)
    ).json();
    expect(dashboard.frequent).toContainEqual(
      expect.objectContaining({ id: webhookId, agentStatus: "queued" }),
    );
    const claim = queue + "/" + String(task.id) + "/claim";
    const body = {
      project: task.project,
      environment: task.environment,
      revision: task.revision,
    };
    for (const headers of [human, phone, skill])
      expect((await send(claim, headers, body)).statusCode).toBe(403);
    const claimed = await send(claim, { ...skill, ...json }, body);
    expect(claimed.statusCode).toBe(200);
    const current = (await read(detail, phone)).json().agentTask;
    expect(current.status).toBe("in_progress");
    expect(JSON.stringify(current)).not.toContain(claimed.json().claimId);
    const cancel = await send(
      agent,
      { ...human, ...match },
      { action: "cancel", taskId: task.id, revision: current.revision },
    );
    expect(cancel.json().task.status).toBe("cancelled");
    expect(
      (await read(queue + scope + "&status=queued", skill)).json().items,
    ).toEqual([]);
    // Simulate expiration followed by reuse of the SDK id in the same issue.
    isolated
      .prepare("UPDATE events SET id=id+10000 WHERE issue_id=? AND event_id=?")
      .run(webhookId, lastMatchId);
    for (const headers of [phone, web, skill])
      expect((await read(evidence + lastMatchId, headers)).statusCode).toBe(
        404,
      );
    expect(
      (await read(issue + "/events/by-id?eventId=" + lastMatchId, phone))
        .statusCode,
    ).toBe(200);
  } finally {
    await api.close();
    sessions.close();
    isolated.close();
  }
});

it("retains only the supported Django settings selector on login", async () => {
  for (const [query, target] of [
    ["settings=django&code=secret", "/?settings=django"],
    ["settings=other", "/"],
  ] as const) {
    const redirect = await get("/?" + query, {
      ...validHost,
      accept: "text/html",
    });
    expect(redirect.statusCode).toBe(303);
    expect(
      new URL(String(redirect.headers.location), origin).searchParams.get(
        "next",
      ) ?? "/",
    ).toBe(target);
  }
});

it("never delivers a mail authorization to the login handler even when mail is unavailable", async () => {
  const finish = vi.spyOn(google, "finish");
  try {
    for (const state of ["dotmail.fake", "ordinary&state=dotmail.fake"]) {
      const response = await get(
        "/auth/google/callback?code=secret&state=" + state,
        { ...validHost, cookie: "__Host-sentrybox-login=" + binding },
      );
      expect(response.headers.location).toBe("/?settings=django");
      expect(response.cookies.some((c) => c.name === "__Host-sentrybox")).toBe(
        false,
      );
    }
    expect(finish).not.toHaveBeenCalled();
  } finally {
    finish.mockRestore();
  }
});

it("returns to the fixed Django settings destination after interactive sign-in", async () => {
  const target = "/?settings=django";
  const redirect = await get(target, { ...validHost, accept: "text/html" });
  expect(redirect.statusCode).toBe(303);
  const login = await get(String(redirect.headers.location));
  expect(login.body).toContain(
    'href="/auth/google/start?next=%2F%3Fsettings%3Ddjango"',
  );
  const begin = vi.spyOn(google, "begin").mockResolvedValueOnce({
    binding,
    url: new URL("https://accounts.example.test/"),
  });
  const finish = vi.spyOn(google, "finish").mockResolvedValueOnce({
    human: { kind: "human", issuer: "test", sub: "settings" },
    viewer: { name: null, picture: null, email: "settings@example.test" },
    next: target,
  });
  try {
    const start = await get(
      "/auth/google/start?next=" + encodeURIComponent(target),
    );
    expect(begin).toHaveBeenCalledWith(target);
    const callback = await get("/auth/google/callback?code=fake", {
      ...validHost,
      cookie: "__Host-sentrybox-login=" + start.cookies[0]!.value,
    });
    expect(callback.headers.location).toBe(target);
  } finally {
    begin.mockRestore();
    finish.mockRestore();
  }
});
