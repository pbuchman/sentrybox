import { randomBytes } from "node:crypto";
import { format } from "node:util";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { mailFixture } from "../../test/dotmail.fixture.js";
import {
  seedClock,
  seedOperatorDatabase,
} from "../../test/operator-seed.fixture.js";
import { issueValidator, withIssueMatch } from "../api/issue-validator.js";
import { taskById } from "../api/agent-queue-read.js";
import { createOperationsContext } from "../operations.js";
import { createPrivateApp, INTERNET_ORIGIN } from "../private-app.js";
import { openDatabase } from "../storage/database.js";
import { createDotmail } from "./routes.js";

const path = "/api/operator/dotmail";
const machines = {
  dev: randomBytes(32).toString("base64url"),
  skill: randomBytes(32).toString("base64url"),
};
function fixture() {
  const f = mailFixture();
  const database = openDatabase(":memory:");
  const facts = seedOperatorDatabase(database, seedClock, "queue");
  const now = () => new Date(seedClock.getTime() + time);
  const dotmail = createDotmail(database, f.config, {
    request: f.request,
    now,
  });
  const auth = {
    mode: "google" as const,
    sessions: f.sessions,
    google: {
      begin: async () => {
        throw new Error();
      },
      finish: async () => {
        throw new Error();
      },
    },
    registry: {
      reload() {},
      verify(token: string) {
        const client = (["dev", "skill"] as const).find(
          (k) => machines[k] === token,
        );
        return client ? { kind: "machine" as const, id: client, client } : null;
      },
    },
  };
  const host = new URL(INTERNET_ORIGIN).host;
  const options = {
    auth,
    database,
    dotmail,
    now,
    organizationSlug: "demo",
    operations: createOperationsContext(),
    privateOrigin: new URL("https://private.invalid"),
    allowedHosts: ["private.invalid"],
    allowedOrigins: ["https://private.invalid"],
    publicIngestHosts: ["ingest.invalid"],
  };
  const web = createPrivateApp({
    ...options,
    privateOrigin: new URL(INTERNET_ORIGIN),
    internetOperator: true,
  });
  const internal = createPrivateApp(options);
  const local = createPrivateApp({ ...options, auth: { mode: "local" } });
  const owner = { host, cookie: "__Host-sentrybox=" + f.id };
  const get = (headers: Record<string, string> = owner, url = path) =>
    web.inject({ url, headers });
  const post = async (
    command: string,
    payload: object,
    headers: Record<string, string> = owner,
    server = web,
    extra: Record<string, string> = {},
  ) => {
    const session = await server.inject({ url: "/auth/session", headers });
    const origin = server === web ? INTERNET_ORIGIN : "https://private.invalid";
    return server.inject({
      url: path + "/" + command,
      method: "POST",
      headers: {
        ...headers,
        origin,
        "x-csrf-token": String(session.json().csrf),
        ...extra,
      },
      payload,
    });
  };
  const version = () => ({ bindingVersion: f.store.current()!.bindingVersion });
  const consent = async () => {
    const response = await post("connect", version());
    expect(response.statusCode).toBe(200);
    expect(response.body).not.toContain(f.config.clientSecret);
    const auth = new URL(response.json().url);
    f.provider.authorization = auth.searchParams;
    const transaction = response.cookies.find(
      (c) => c.name === "__Host-sentrybox-dotmail",
    )!;
    expect(transaction).toMatchObject({
      httpOnly: true,
      secure: true,
      sameSite: "Lax",
    });
    const url =
      "/auth/google/callback?state=" +
      auth.searchParams.get("state") +
      "&code=fictional-code";
    return (id = f.id, otherUrl = url) =>
      get(
        {
          host,
          cookie:
            "__Host-sentrybox=" +
            id +
            "; " +
            transaction.name +
            "=" +
            transaction.value,
        },
        otherUrl,
      );
  };
  const connect = async () => {
    const callback = await consent();
    const response = await callback();
    expect(response.headers.location).toBe("/?settings=django");
    return callback;
  };
  const active = async () => {
    await connect();
    expect(
      (
        await post("mode", {
          ...version(),
          mode: "active",
          notifyByDefault: true,
        })
      ).statusCode,
    ).toBe(200);
  };
  const validator = () => issueValidator(database, facts.webhookId)!;
  const preview = (
    data: object = {
      issueId: facts.webhookId,
      eventId: facts.lastMatchId,
      instructions: "Żółć",
    },
  ) =>
    post("preview", { ...version(), ...data }, owner, web, {
      "if-match": validator(),
    });
  return {
    ...f,
    database,
    dotmail,
    web,
    internal,
    local,
    get,
    post,
    owner,
    consent,
    connect,
    active,
    version,
    facts,
    preview,
    validator,
    async close() {
      await Promise.all([web.close(), internal.close(), local.close()]);
      database.close();
      f.close();
    },
  };
}
let f: ReturnType<typeof fixture>,
  time = 0;
beforeEach(() => {
  time = 0;
  f = fixture();
});
afterEach(async () => f.close());

it("is available immediately after local provisioning and allows only one valid callback", async () => {
  expect((await f.get()).json()).toEqual({ v: 1, available: false });
  f.provision();
  const first = (await f.get()).json();
  expect(first).toMatchObject({
    available: true,
    mode: "off",
    connected: false,
    canConnect: true,
    notifyByDefault: false,
    sender: f.sender,
    recipient: f.recipient,
    setupUrl: INTERNET_ORIGIN + "/?settings=django",
  });
  const callback = await f.connect();
  const status = await f.get();
  expect(status.json()).toMatchObject({
    connected: true,
    mode: "test",
    notifyByDefault: false,
    bindingVersion: first.bindingVersion + 1,
  });
  expect(status.body).not.toMatch(/fictional|ownerKey|issuer|\bsub\b/);
  const repeated = await callback();
  expect(repeated.headers.location).toBe("/?settings=django");
  expect(JSON.stringify(repeated.headers) + repeated.body).not.toMatch(
    /fictional/,
  );
  expect(f.provider.exchanges).toBe(1);
  expect(f.provider.sent).toHaveLength(0);
  expect((await f.post("disconnect", f.version())).json()).toMatchObject({
    connected: false,
    mode: "off",
  });
  expect(f.store.current()!.grant).toBeNull();
  expect((await f.get(f.owner, "/auth/session")).statusCode).toBe(200);
});

it("consumes consent only in its original live session and rejects expired or wrong identities", async () => {
  f.provision();
  const second = f.sessions.issue(f.issuer, "owner", f.viewer);
  const callback = await f.consent();
  await callback(second);
  expect(f.provider.exchanges).toBe(0);
  expect(f.store.current()!.grant).toBeNull();
  const expired = await f.consent();
  time += 601000;
  await expired();
  expect(f.provider.exchanges).toBe(0);
  f.provider.claims = { sub: "another" };
  await f.connect();
  expect((await f.get()).json()).toMatchObject({
    connected: false,
    mode: "off",
    reason: "authorization_denied",
  });
  const refresh = await f.consent();
  f.sessions.revoke(f.id);
  await refresh();
  expect(f.store.current()!.grant).toBeNull();
});

it("only the bound owner can send", async () => {
  f.provision();
  await f.active();
  const send = vi.spyOn(f.provider, "submit");
  const headers = { host: "private.invalid" };
  for (const client of ["skill", "dev"] as const) {
    const machine = { ...headers, authorization: "Bearer " + machines[client] };
    expect(
      (await f.internal.inject({ url: path, headers: machine })).statusCode,
    ).toBe(403);
    expect(
      (await f.post("test", f.version(), machine, f.internal)).statusCode,
    ).toBe(403);
  }
  expect(
    (await f.post("test", f.version(), headers, f.local)).statusCode,
  ).toBeGreaterThanOrEqual(400);
  const sameEmail = f.sessions.issue(f.issuer, "different", f.viewer);
  const sameSub = f.sessions.issue("untrusted", "owner", f.viewer);
  const otherEmail = f.sessions.issue(f.issuer, "owner", {
    ...f.viewer,
    email: "changed@workspace.invalid",
  });
  for (const id of [sameEmail, sameSub, otherEmail]) {
    const other = { ...f.owner, cookie: "__Host-sentrybox=" + id };
    expect((await f.get(other)).json()).toEqual({ v: 1, available: false });
    expect((await f.post("test", f.version(), other)).statusCode).toBe(403);
  }
  for (const field of [
    "to",
    "cc",
    "bcc",
    "message",
    "code",
    "subject",
    "headers",
  ]) {
    expect(
      (await f.post("test", { ...f.version(), [field]: "injected" }))
        .statusCode,
    ).toBe(400);
  }
  for (const extra of [
    { origin: "https://other.invalid" },
    { "x-csrf-token": "bad" },
    { "x-session-view": "wrong" },
  ]) {
    expect(
      (await f.post("test", f.version(), f.owner, f.web, extra)).statusCode,
    ).toBe(403);
  }
  expect(
    (
      await f.post(
        "connect",
        f.version(),
        { ...f.owner, ...headers },
        f.internal,
      )
    ).statusCode,
  ).toBe(403);
  expect(send).toHaveBeenCalledTimes(0);
});

it("test mail is synthetic, rate limited and recoverable without a second send", async () => {
  f.provision();
  await f.connect();
  const count = () =>
    f.database.prepare("SELECT COUNT(*) FROM agent_tasks").pluck().get();
  const taskCountBefore = count();
  const first = await f.post("test", f.version());
  expect(first.json().lastTest).toMatchObject({
    status: "accepted",
    at: seedClock.toISOString(),
  });
  const code = first.json().lastTest.code;
  expect(code).toMatch(/^SB-TEST-[A-Z0-9]{8}$/);
  expect(first.body).not.toMatch(/fictional/);
  expect(first.json().lastTest.gmailId).toBe("test1234");
  expect(f.store.current()!.lastTest?.gmailId).toBe("test1234");
  const other = f.sessions.issue(f.issuer, "other", f.viewer);
  const hidden = await f.get({
    ...f.owner,
    cookie: "__Host-sentrybox=" + other,
  });
  expect(hidden.json()).toEqual({ v: 1, available: false });
  const raw = f.provider.sent[0]!;
  const text = Buffer.from(
    raw
      .split("Content-Transfer-Encoding: base64\r\n\r\n")[1]!
      .split("\r\n--")[0]!,
    "base64",
  ).toString("utf8");
  expect(text).toContain(code);
  expect(text).toContain(INTERNET_ORIGIN + "/");
  expect(text).not.toMatch(/agentTask|shop-api/);
  const taskCountAfter = count();
  expect(taskCountAfter).toBe(taskCountBefore);
  expect((await f.post("test", f.version())).statusCode).toBe(429);
  expect((await f.get()).json().lastTest.code).toBe(code);
  expect(f.provider.sent).toHaveLength(1);
  time += 61000;
  f.provider.submit = async () => {
    throw new Error("fictional private detail");
  };
  const lost = await f.post("test", f.version());
  expect(lost.json().lastTest.status).toBe("unknown");
  expect(lost.json().lastTest).not.toHaveProperty("gmailId");
  expect(lost.body).not.toContain("fictional");
  expect((await f.post("test", f.version())).statusCode).toBe(429);
});

it("keeps the OAuth callback, credentials and provider errors out of logs", async () => {
  f.provision();
  const output: string[] = [];
  const capture = (...args: unknown[]) => {
    output.push(format(...args));
  };
  const spies = [
    ...(["debug", "info", "warn", "error", "log"] as const).map((level) =>
      vi.spyOn(console, level).mockImplementation(capture),
    ),
    ...(["trace", "debug", "info", "warn", "error", "fatal"] as const).map(
      (level) => vi.spyOn(f.web.log, level).mockImplementation(capture),
    ),
    ...[process.stdout, process.stderr].map((stream) =>
      vi.spyOn(stream, "write").mockImplementation((chunk) => {
        output.push(String(chunk));
        return true;
      }),
    ),
  ];
  try {
    await f.connect();
    f.provider.submit = async () => {
      throw new Error("fictional-provider-error");
    };
    const response = await f.post("test", f.version());
    expect(response.json().lastTest.status).toBe("unknown");
    expect(f.provider.sent).toHaveLength(1);
    expect(response.body).not.toContain("fictional");
    const logs = output.join("");
    expect(logs).not.toContain("fictional");
    expect(logs).not.toContain(f.config.clientId);
    expect(logs).not.toContain(f.config.clientSecret);
    expect(logs).not.toContain(f.provider.refreshToken);
    expect(logs).not.toContain(f.provider.authorization.get("state")!);
    expect(logs).not.toContain(f.id);
  } finally {
    for (const spy of spies) spy.mockRestore();
  }
});

it("blocks a synthetic send after logout during token refresh", async () => {
  f.provision();
  await f.connect();
  const refresh = f.provider.refresh;
  f.provider.refresh = async () => {
    f.sessions.revoke(f.id);
    return refresh();
  };
  const response = await f.post("test", f.version());
  expect(response.statusCode).toBe(403);
  expect(response.body).not.toContain(f.sender);
  expect(f.provider.sent).toHaveLength(0);
});

it("permits queue-only work disconnected and validates the original task behind each preview", async () => {
  f.provision();
  const { webhookId: issueId, lastMatchId: eventId } = f.facts;
  const headers = { "if-match": f.validator() };
  const csrf = (await f.get(f.owner, "/auth/session")).json().csrf;
  const response = await f.web.inject({
    method: "POST",
    url: "/api/issues/" + issueId + "/agent",
    headers: {
      ...f.owner,
      ...headers,
      origin: INTERNET_ORIGIN,
      "x-csrf-token": csrf,
    },
    payload: { action: "enqueue", eventId, instructions: "Stored" },
  });
  expect(response.statusCode).toBe(200);
  const target = { taskId: response.json().task.id, revision: 1 };
  expect((await f.preview(target)).statusCode).toBe(409);
  await f.active();
  expect(
    (await f.post("preview", { ...f.version(), ...target })).statusCode,
  ).toBe(428);
  expect(
    (await f.preview({ ...target, instructions: "Override" })).statusCode,
  ).toBe(400);
  const preview = await f.preview(target);
  expect(preview.json()).toMatchObject({
    v: 1,
    notice: { ...target, instructions: "Stored", eventId, issueId },
  });
  expect(preview.body).not.toMatch(/eventRowId|ownerKey|<html|grant/);
  expect(f.provider.sent).toHaveLength(0);
});

it("binds a one-time approval to the exact session, task, validator, content, lifetime and active mode", async () => {
  f.provision();
  const { webhookId: issueId, lastMatchId: eventId } = f.facts;
  const db = f.database;
  const validator = f.validator();
  const session = f.sessions.issue(f.issuer, "owner", f.viewer);
  f.web.post("/verify", async (request) =>
    withIssueMatch(db, issueId, request.headers["if-match"], () => {
      const { previewId, bindingVersion, note } = request.body as {
        previewId: string;
        bindingVersion: number;
        note: string;
      };
      db.prepare(
        `INSERT INTO agent_tasks(id,project_id,environment,issue_id,generation,event_row_id,event_id,
      requested_by,requested_at,updated_at,instructions)
      SELECT 42,project_id,environment,issue_id,1,id,event_id,'Synthetic',received_at,received_at,?
      FROM events WHERE issue_id=? AND event_id=?`,
      ).run(note, issueId, eventId);
      return f.dotmail.verifyPreview(
        request,
        taskById(db, 42, seedClock),
        { previewId, bindingVersion },
        "enqueue",
      ).notice.instructions;
    }),
  );
  await f.active();
  async function check(id = f.id, note = "Żółć", before?: () => Promise<void>) {
    const payload = {
      ...f.version(),
      previewId: (await f.preview()).json().previewId,
      note,
    };
    expect(payload.previewId).toMatch(/^[a-zA-Z0-9_-]{43}$/);
    await before?.();
    const browser = { ...f.owner, cookie: "__Host-sentrybox=" + id };
    const csrf = (await f.get(browser, "/auth/session")).json().csrf;
    return f.web.inject({
      url: "/verify",
      method: "POST",
      headers: {
        ...browser,
        origin: INTERNET_ORIGIN,
        "x-csrf-token": csrf,
        "if-match": validator,
      },
      payload,
    });
  }
  expect((await check(session)).statusCode).toBe(409);
  expect((await check(f.id, "Changed")).statusCode).toBe(409);
  expect(
    (
      await check(f.id, "Żółć", async () => {
        time += 601000;
      })
    ).statusCode,
  ).toBe(409);
  expect(
    (
      await check(f.id, "Żółć", async () => {
        for (const mode of ["off", "active"])
          expect(
            (
              await f.post("mode", {
                ...f.version(),
                mode,
                notifyByDefault: false,
              })
            ).statusCode,
          ).toBe(200);
      })
    ).statusCode,
  ).toBe(409);
  expect((await check()).body).toBe("Żółć");
});

it("applies delayed Gmail refusal to the same grant across mode switches, never to a replacement", async () => {
  f.provision();
  await f.active();
  f.provider.submit = async () => {
    await f.post("mode", {
      ...f.version(),
      mode: "test",
      notifyByDefault: false,
    });
    return Response.json({}, { status: 401 });
  };
  const lost = await f.post("test", f.version());
  expect(lost.json()).toMatchObject({
    connected: false,
    mode: "off",
    reason: "grant_lost",
  });
  await f.connect();
  time += 61000;
  f.provider.submit = async () => {
    await f.post("disconnect", f.version());
    await f.connect();
    return Response.json({}, { status: 403 });
  };
  const replaced = await f.post("test", f.version());
  expect(replaced.json()).toMatchObject({
    connected: true,
    mode: "test",
    reason: null,
  });
  expect(replaced.body).not.toMatch(/grantId|fictional-refresh/);
});

it("reports failed grant removal without exposing storage details and retries it on recovery", async () => {
  const { chmodSync } = await import("node:fs");
  const { join, dirname } = await import("node:path");
  const key = join(dirname(f.config.sessionPath), "dotmail.key");
  f.provision();
  await f.connect();
  f.provider.refresh = async () => {
    chmodSync(key, 0o644);
    return Response.json({ error: "invalid_grant" }, { status: 400 });
  };
  const outage = await f.post("test", f.version());
  expect(outage.statusCode).toBe(503);
  expect(outage.json().error.code).toBe("grant_store_unavailable");
  expect(outage.body).not.toMatch(/dotmail.key|fictional|invalid_grant/);
  expect(f.provider.sent).toHaveLength(0);
  chmodSync(key, 0o600);
  expect((await f.get()).json()).toMatchObject({
    connected: false,
    mode: "off",
    reason: "grant_lost",
  });
});

it("allows only exact owner routes on Android and keeps consent browser-only", async () => {
  f.provision();
  const native = {
    host: f.owner.host,
    authorization:
      "SentryBox-Mobile " + f.sessions.issueMobile(f.issuer, "owner", f.viewer),
  };
  const submit = (route: string, payload: object | string, headers = {}) =>
    f.web.inject({
      method: "POST",
      url: path + "/" + route,
      payload,
      headers: { ...native, ...headers },
    });
  expect((await f.get(native)).json()).toMatchObject({
    available: true,
    canConnect: false,
  });
  expect((await submit("connect", f.version())).statusCode).toBe(403);
  expect((await submit("test", "{}")).statusCode).toBe(415);
  expect(
    (await submit("test", f.version(), { origin: INTERNET_ORIGIN })).statusCode,
  ).toBe(401);
  expect(
    (await submit("test", f.version(), { host: "other.invalid" })).statusCode,
  ).toBe(403);
  await f.connect();
  expect((await submit("test", f.version())).json().lastTest.status).toBe(
    "accepted",
  );
  expect(
    (
      await submit("mode", {
        ...f.version(),
        mode: "active",
        notifyByDefault: false,
      })
    ).statusCode,
  ).toBe(200);
  const target = {
    ...f.version(),
    issueId: f.facts.webhookId,
    eventId: f.facts.lastMatchId,
  };
  expect((await submit("preview", target)).statusCode).toBe(428);
  expect(
    (await submit("preview", target, { "if-match": f.validator() })).statusCode,
  ).toBe(200);
  expect((await f.get(native, path + "/tasks/1")).statusCode).toBe(404);
  expect((await submit("tasks/1/send", {})).statusCode).toBe(428);
  expect(
    (await submit("tasks/1/send", {}, { "if-match": f.validator() }))
      .statusCode,
  ).toBe(400);
  expect((await submit("disconnect", f.version())).json().connected).toBe(
    false,
  );
  expect(f.provider.sent).toHaveLength(1);
});

it("checks browser Origin and JSON for every mail mutation, including existing tasks", async () => {
  f.provision();
  const session = await f.get(f.owner, "/auth/session");
  const headers = { ...f.owner, "x-csrf-token": String(session.json().csrf) };
  for (const name of [
    "mode",
    "connect",
    "test",
    "preview",
    "disconnect",
    "tasks/1/send",
  ]) {
    const url = path + "/" + name;
    expect(
      (await f.web.inject({ method: "POST", url, headers, payload: {} }))
        .statusCode,
    ).toBe(403);
    expect(
      (
        await f.web.inject({
          method: "POST",
          url,
          headers: {
            ...headers,
            origin: INTERNET_ORIGIN,
            "content-type": "text/plain",
          },
          payload: "{}",
        })
      ).statusCode,
    ).toBe(415);
  }
  expect(f.provider.sent).toHaveLength(0);
});

const skill = {
  host: "private.invalid",
  authorization: "Bearer " + machines.skill,
};
const readNotice = (url: string) => f.internal.inject({ url, headers: skill });
async function acceptedNotice() {
  f.provision();
  f.store.change(f.store.current()!, (b) => {
    b.mode = "active";
    b.grant = f.provider.refreshToken;
    b.bindingVersion++;
  });
  const { webhookId: issueId, lastMatchId: eventId } = f.facts;
  const change = async (payload: object, browser = f.owner) =>
    f.web.inject({
      method: "POST",
      url: "/api/issues/" + issueId + "/agent",
      headers: {
        ...browser,
        origin: INTERNET_ORIGIN,
        "x-csrf-token": (await f.get(browser, "/auth/session")).json().csrf,
        "if-match": f.validator(),
      },
      payload,
    });
  const preview = await f.preview();
  const response = await change({
    action: "enqueue",
    eventId,
    instructions: "Żółć",
    notifyDjango: { ...f.version(), previewId: preview.json().previewId },
  });
  expect(response.statusCode).toBe(200);
  const taskId = response.json().task.id as number;
  // Seed acceptance without starting the sender or invoking the transport.
  const deliveryId = f.database
    .prepare(
      "UPDATE agent_mail_deliveries SET status='accepted',gmail_id='private',sent_at=?,next_attempt_at=NULL WHERE task_id=? RETURNING delivery_id",
    )
    .pluck()
    .get(seedClock.toISOString(), taskId) as string;
  const base = path + "/notices/" + deliveryId;
  return {
    change,
    taskId,
    issueId,
    eventId,
    deliveryId,
    base,
    url: base + "?taskId=" + taskId + "&revision=1",
  };
}

it("returns only a live queued assignment on repeated private skill reads", async () => {
  const { taskId, issueId, eventId, deliveryId, url } = await acceptedNotice();
  f.database.pragma("query_only = ON");
  for (let i = 0; i < 2; i++) {
    const response = await readNotice(url);
    expect(response.statusCode).toBe(200);
    expect(response.headers["cache-control"]).toBe("no-store");
    expect(response.json()).toEqual({
      v: 1,
      deliveryId,
      projectId: 1,
      task: {
        id: taskId,
        revision: 1,
        issueId,
        generation: 1,
        project: "shop-api",
        environment: "staging",
        eventId,
        status: "queued",
        evidenceAvailable: true,
        issueAvailable: true,
        instructions: "Żółć",
      },
    });
  }
  expect(f.provider.sent).toHaveLength(0);
  expect((await f.get(f.owner, url)).statusCode).toBe(403);
  expect((await f.get({ ...skill, host: f.owner.host }, url)).statusCode).toBe(
    401,
  );
  for (const headers of [
    { cookie: f.owner.cookie },
    { authorization: "Bearer " + machines.dev },
    {
      authorization:
        "SentryBox-Mobile " +
        f.sessions.issueMobile(f.issuer, "owner", f.viewer),
    },
  ])
    expect(
      (
        await f.internal.inject({
          url,
          headers: { host: skill.host, ...headers },
        })
      ).statusCode,
    ).toBe(403);
  expect(
    (await f.local.inject({ url, headers: { host: skill.host } })).statusCode,
  ).toBe(403);
});

it("requires a canonical delivery UUID and two exact positive safe integers", async () => {
  const { base, url, deliveryId } = await acceptedNotice();
  for (const invalid of [
    base,
    base + "?taskId=1",
    base + "?revision=1",
    url + "&extra=1",
    url + "&taskId=1",
    url + "&revision=1",
    url.replace(deliveryId, "SB-TEST-00000001"),
    url.replace(deliveryId, "9824A6BC-A8DC-4D06-B0A2-BC7695D5303F"),
    base + "?taskId=0&revision=1",
    base + "?taskId=01&revision=1",
    base + "?taskId=1&revision=1.5",
    base + "?taskId=9007199254740992&revision=1",
    base + "?taskId=1&revision=9007199254740992",
  ])
    expect((await readNotice(invalid)).statusCode, invalid).toBe(400);
});

it("never releases another operator's edits under a prior delivery or follows reassignment", async () => {
  const { change, taskId, eventId, base, url } = await acceptedNotice();
  const editorId = f.sessions.issue(f.issuer, "other-operator", {
    ...f.viewer,
    email: "editor@workspace.invalid",
  });
  const editor = { host: f.owner.host, cookie: "__Host-sentrybox=" + editorId };
  expect((await f.get(editor)).json()).toEqual({ v: 1, available: false });
  const edit = await change(
    { action: "edit", taskId, revision: 1, instructions: "Different" },
    editor,
  );
  expect(edit.statusCode).toBe(200);
  expect(edit.json().task).toMatchObject({
    id: taskId,
    revision: 2,
    instructions: "Different",
  });
  const altered = await readNotice(base + "?taskId=" + taskId + "&revision=2");
  expect(altered.statusCode).toBe(404);
  expect(altered.body).not.toContain("Different");
  const stale = await readNotice(url);
  expect(stale.statusCode).toBe(409);
  expect(stale.json().error.code).toBe("task_changed");
  expect(stale.body).not.toContain("Different");
  expect(
    (await change({ action: "cancel", taskId, revision: 2 })).statusCode,
  ).toBe(200);
  const fresh = await change({
    action: "enqueue",
    previousTaskId: taskId,
    eventId,
    instructions: "Replacement",
  });
  expect(fresh.statusCode).toBe(200);
  const replacement = await readNotice(
    base + "?taskId=" + fresh.json().task.id + "&revision=1",
  );
  expect(replacement.statusCode).toBe(404);
  expect(replacement.body).not.toContain("Replacement");
  expect((await readNotice(url)).statusCode).toBe(409);
});

it("allows only a newly approved revision after lease expiry and rejects it on reclaim", async () => {
  const { taskId, url } = await acceptedNotice();
  const claim = (revision: number) =>
    f.internal.inject({
      method: "POST",
      headers: { ...skill, origin: "https://private.invalid" },
      url: "/api/operator/agent-queue/" + taskId + "/claim",
      payload: { project: "shop-api", environment: "staging", revision },
    });
  expect((await claim(1)).statusCode).toBe(200);
  const response = await readNotice(url);
  expect(response.statusCode).toBe(409);
  expect(response.json().error.code).toBe("task_claimed");
  expect(response.body).not.toMatch(/claimId|Żółć/);
  time += 31 * 60000;
  expect((await readNotice(url)).json().error.code).toBe("task_changed");
  const preview = await f.preview({ taskId, revision: 2 });
  expect(preview.json().notice).toMatchObject({ taskId, revision: 2 });
  expect(f.provider.sent).toHaveLength(0);
  const decision = await f.post(
    "tasks/" + taskId + "/send",
    { ...f.version(), revision: 2, previewId: preview.json().previewId },
    f.owner,
    f.web,
    { "if-match": f.validator() },
  );
  expect(decision.statusCode).toBe(200);
  const { deliveryId } = decision.json().delivery;
  f.dotmail.start();
  try {
    await vi.waitFor(async () => {
      const current = await f.get(f.owner, path + "/tasks/" + taskId);
      expect(current.json().delivery).toMatchObject({
        deliveryId,
        status: "accepted",
      });
    });
  } finally {
    await f.dotmail.stop();
  }
  expect(f.provider.sent).toHaveLength(1);
  expect((await readNotice(url)).json().error.code).toBe("task_changed");
  const fresh =
    path + "/notices/" + deliveryId + "?taskId=" + taskId + "&revision=2";
  const accepted = await readNotice(fresh);
  expect(accepted.statusCode).toBe(200);
  expect(accepted.json().task).toMatchObject({
    id: taskId,
    revision: 2,
    status: "queued",
    instructions: "Żółć",
  });
  expect((await claim(2)).statusCode).toBe(200);
  const reclaimed = await readNotice(fresh);
  expect(reclaimed.statusCode).toBe(409);
  expect(reclaimed.json().error.code).toBe("task_claimed");
  expect(reclaimed.body).not.toMatch(/claimId|Żółć/);
});

it.each([
  "UPDATE agent_mail_deliveries SET status='unknown',gmail_id=NULL,sent_at=NULL",
  "UPDATE agent_mail_deliveries SET owner_key=replace(hex(zeroblob(43)),'00','A')",
  "UPDATE agent_mail_deliveries SET binding_version=binding_version+1",
  "UPDATE projects SET enabled=0 WHERE id=1",
  "UPDATE issues SET generation=generation+1",
  "DELETE FROM agent_tasks",
])(
  "withholds instructions when the assignment becomes unavailable: %s",
  async (sql) => {
    const { url } = await acceptedNotice();
    f.database.exec(sql);
    const response = await readNotice(url);
    expect(response.statusCode).toBe(404);
    expect(response.json().error.code).toBe("notice_unavailable");
    expect(response.body).not.toMatch(/Żółć|gmail|owner|binding/i);
  },
);

it("requires an active binding and the retained physical occurrence, even when the SDK ID is reused", async () => {
  const { url, eventId } = await acceptedNotice();
  f.database
    .prepare("UPDATE events SET id=id+10000 WHERE event_id=?")
    .run(eventId);
  const missing = await readNotice(url);
  expect(missing.statusCode).toBe(410);
  expect(missing.json().error.code).toBe("evidence_missing");
  expect(missing.body).not.toContain("Żółć");
  f.store.change(f.store.current()!, (b) => {
    b.mode = "off";
  });
  expect((await readNotice(url)).statusCode).toBe(404);
});
