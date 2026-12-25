import { chmodSync, renameSync } from "node:fs";
import { dirname, join } from "node:path";
import { format } from "node:util";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { fixture, machines, path } from "../../test/dotmail-routes.fixture.js";
import { seedClock } from "../../test/operator-seed.fixture.js";
import { INTERNET_ORIGIN } from "../private-app.js";
import { IssueRepository } from "../storage/issue-repository.js";

let f: ReturnType<typeof fixture>;
beforeEach(() => {
  f = fixture();
});
afterEach(async () => f.close());

it("is available immediately after local provisioning and allows only one valid callback", async () => {
  expect((await f.get()).json()).toEqual({ available: false });
  f.provision();
  const first = (await f.get()).json();
  expect(first).toMatchObject({
    enabled: false,
    connected: false,
    lastSentAt: null,
    sender: f.sender,
    recipient: f.recipient,
  });
  const callback = await f.connect();
  const status = await f.get();
  expect(status.json()).toMatchObject({
    connected: true,
    enabled: false,
    lastSentAt: null,
    bindingVersion: first.bindingVersion + 1,
  });
  expect(status.body).not.toMatch(/fictional|ownerKey|issuer|\bsub\b/);
  const repeated = await callback();
  expect(repeated.headers.location).toBe("/?settings=dot");
  expect(JSON.stringify(repeated.headers) + repeated.body).not.toMatch(
    /fictional/,
  );
  expect(f.provider.exchanges).toBe(1);
  expect(f.provider.sent).toHaveLength(0);
  expect((await f.post("disconnect", f.version())).json()).toMatchObject({
    connected: false,
    enabled: false,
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
  f.advance(601000);
  await expired();
  expect(f.provider.exchanges).toBe(0);
  f.provider.claims = { sub: "another" };
  await f.connect();
  expect((await f.get()).json()).toMatchObject({
    connected: false,
    enabled: false,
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
    expect((await f.assign(f.decision(), machine, f.internal)).statusCode).toBe(
      403,
    );
  }
  expect(
    (await f.assign(f.decision(), headers, f.local)).statusCode,
  ).toBeGreaterThanOrEqual(400);
  const sameEmail = f.sessions.issue(f.issuer, "different", f.viewer);
  const sameSub = f.sessions.issue("untrusted", "owner", f.viewer);
  const otherEmail = f.sessions.issue(f.issuer, "owner", {
    ...f.viewer,
    email: "changed@workspace.invalid",
  });
  for (const id of [sameEmail, sameSub, otherEmail]) {
    const other = { ...f.owner, cookie: "__Host-sentrybox=" + id };
    expect((await f.get(other)).json()).toEqual({ available: false });
    expect((await f.assign(f.decision(), other)).statusCode).toBe(403);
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
      (await f.assign({ ...f.decision(), [field]: "injected" })).statusCode,
    ).toBe(400);
  }
  for (const extra of [
    { origin: "https://other.invalid" },
    { "x-csrf-token": "bad" },
    { "x-session-view": "wrong" },
  ]) {
    expect(
      (await f.assign(f.decision(), f.owner, f.web, extra)).statusCode,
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
    await f.active();
    f.provider.submit = async () => {
      throw new Error("fictional-provider-error");
    };
    const response = await f.assign();
    expect(response.json().outcome).toBe("unknown");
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

it("blocks an assignment after logout during token refresh", async () => {
  f.provision();
  await f.active();
  const refresh = f.provider.refresh;
  f.provider.refresh = async () => {
    f.sessions.revoke(f.id);
    return refresh();
  };
  const response = await f.assign();
  expect(response.statusCode).toBe(403);
  expect(response.body).not.toContain(f.sender);
  expect(f.provider.sent).toHaveLength(0);
});

it("applies delayed Gmail refusal to the same grant across settings changes, never to a replacement", async () => {
  f.provision();
  await f.active();
  f.provider.submit = async () => {
    await f.post("settings", f.settings(false));
    return Response.json({}, { status: 401 });
  };
  await f.assign();
  const lost = await f.get();
  expect(lost.json()).toMatchObject({
    connected: false,
    enabled: false,
  });
  await f.active();
  f.provider.submit = async () => {
    await f.post("disconnect", f.version());
    await f.connect();
    return Response.json({}, { status: 403 });
  };
  await f.assign({
    ...f.decision(),
    id: "00000000-0000-4000-8000-000000000001",
  });
  const replaced = await f.get();
  expect(replaced.json()).toMatchObject({
    connected: true,
    enabled: false,
  });
  expect(replaced.body).not.toMatch(/grantId|fictional-refresh/);
});

it("reports failed grant removal without exposing storage details and retries it on recovery", async () => {
  const key = join(dirname(f.config.sessionPath), "dotmail.key");
  f.provision();
  await f.active();
  f.provider.refresh = async () => {
    chmodSync(key, 0o644);
    return Response.json({ error: "invalid_grant" }, { status: 400 });
  };
  const outage = await f.assign();
  expect(outage.statusCode).toBe(503);
  expect(outage.json().error.code).toBe("grant_store_unavailable");
  expect(outage.body).not.toMatch(/dotmail.key|fictional|invalid_grant/);
  expect(f.provider.sent).toHaveLength(0);
  chmodSync(key, 0o600);
  expect((await f.get()).json()).toMatchObject({
    connected: false,
    enabled: false,
  });
});

it("checks browser Origin and JSON for every mail mutation, including assignment", async () => {
  f.provision();
  const session = await f.get(f.owner, "/auth/session");
  const headers = { ...f.owner, "x-csrf-token": String(session.json().csrf) };
  for (const url of [
    path + "/settings",
    path + "/connect",
    path + "/disconnect",
    f.issue + "/dot",
  ]) {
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

it("removes all old agent, preview, test, mode and delivery routes", async () => {
  for (const url of [
    "/api/operator/agent-queue",
    "/api/operator/agent-queue/1/claim",
    f.issue + "/agent",
    path + "/tasks/1",
    path + "/tasks/1/send",
    path + "/preview",
    path + "/test",
    path + "/mode",
    path + "/notices/1",
  ]) {
    for (const method of ["GET", "POST"])
      expect(f.web.hasRoute({ method, url }), url).toBe(false);
  }
  expect((await f.get()).json()).toEqual({ available: false });
  expect((await f.post(f.issue + "/dot", {})).statusCode).toBe(403);
  expect(f.provider.sent).toEqual([]);
});

it("requires a fresh issue and settings and never sends from stale decisions", async () => {
  f.provisionDot();
  await f.active();
  const original = f.decision();
  expect((await f.post(f.issue + "/dot", original)).statusCode).toBe(428);
  expect(
    (
      await f.assign(original, f.owner, f.web, {
        "if-match": '"' + "x".repeat(43) + '"',
      })
    ).statusCode,
  ).toBe(412);
  expect(
    (await f.post("settings", { ...f.settings(), sender: f.sender }))
      .statusCode,
  ).toBe(400);
  const oldSettings = f.settings();
  expect(
    (await f.post("settings", f.settings(true, "other@dotmail.com"))).json(),
  ).toMatchObject({ lastSentAt: null, enabled: true });
  expect((await f.post("settings", oldSettings)).statusCode).toBe(409);
  expect((await f.assign(original)).statusCode).toBe(409);
  const edited = f.decision();
  await f.post("settings", f.settings(false));
  expect((await f.assign(edited)).statusCode).toBe(409);
  expect((await f.assign()).statusCode).toBe(409);
  await f.post("settings", f.settings());
  const reactivated = f.decision();
  await f.post("disconnect", f.version());
  expect((await f.assign(reactivated)).statusCode).toBe(409);
  await f.connect();
  expect((await f.get()).json()).toMatchObject({
    enabled: false,
    connected: true,
    recipient: f.recipient,
    lastSentAt: null,
  });
  expect(f.provider.sent).toHaveLength(0);
});

it("allows only exact owner routes on Android and shares one decision across devices", async () => {
  f.provision();
  const native = {
    host: f.owner.host,
    authorization:
      "SentryBox-Mobile " + f.sessions.issueMobile(f.issuer, "owner", f.viewer),
  };
  const submit = (url: string, payload: object | string, headers = {}) =>
    f.web.inject({
      method: "POST",
      url,
      payload,
      headers: { ...native, ...headers },
    });
  expect((await f.get(native)).json()).toMatchObject({
    connected: false,
    enabled: false,
  });
  expect((await submit(path + "/connect", f.version())).statusCode).toBe(403);
  expect((await submit(path + "/settings", "{}")).statusCode).toBe(415);
  expect(
    (
      await submit(path + "/settings", f.settings(), {
        origin: INTERNET_ORIGIN,
      })
    ).statusCode,
  ).toBe(401);
  expect(
    (await submit(path + "/settings", f.settings(), { host: "other.invalid" }))
      .statusCode,
  ).toBe(403);
  await f.connect();
  expect((await submit(path + "/settings", f.settings())).json()).toMatchObject(
    { enabled: true, lastSentAt: null },
  );
  const match = { "if-match": f.validator() };
  const data = f.decision();
  expect((await submit(f.issue + "/dot", data)).statusCode).toBe(428);
  expect((await submit(f.issue + "/dot?x=1", data, match)).statusCode).toBe(
    403,
  );
  const result = {
    id: data.id,
    outcome: "accepted",
    sentAt: seedClock.toISOString(),
  };
  expect((await submit(f.issue + "/dot", data, match)).json()).toEqual(result);
  expect((await f.assign()).json()).toEqual(result);
  expect(
    (await f.assign({ ...data, id: "00000000-0000-4000-8000-000000000001" }))
      .statusCode,
  ).toBe(409);
  expect((await f.get()).json().lastSentAt).toBe(result.sentAt);
  expect(
    (await submit(path + "/disconnect", f.version())).json(),
  ).toMatchObject({
    connected: false,
    enabled: false,
    lastSentAt: result.sentAt,
  });
  expect(f.provider.sent).toHaveLength(1);
});

it("scopes summaries and instructions to the enabled owner with no second assignment after an edit", async () => {
  f.provision();
  await f.active();
  const list =
    "/api/operator/issues?scope=all&release=rev-0&environment=staging&issueId=" +
    f.facts.webhookId;
  const detail = f.issue + "?view=operator";
  const dashboard = "/api/operator/dashboard?scope=all";
  f.advance(1000); // receivedAt must precede the exclusive dashboard cutoff.
  const other = {
    ...f.owner,
    cookie:
      "__Host-sentrybox=" + f.sessions.issue(f.issuer, "another", f.viewer),
  };
  const row = async () => (await f.get(f.owner, list)).json().items[0];
  expect(await row()).toMatchObject({ matchingEventId: f.facts.lastMatchId });
  expect(await row()).not.toHaveProperty("dot");
  const { id } = f.decision();
  const summary = { id, status: "assigned" };
  expect((await f.assign()).json().outcome).toBe("accepted");
  expect((await row()).dot).toEqual(summary);
  expect((await f.get(f.owner, detail)).json().dot).toEqual({
    ...summary,
    instructions: "Żółć",
  });
  expect((await f.get(f.owner, dashboard)).json().frequent).toEqual(
    expect.arrayContaining([
      expect.objectContaining({ id: f.facts.webhookId, dot: summary }),
    ]),
  );
  expect((await f.get(f.owner, f.issue)).body).not.toContain(id);
  for (const url of [list, detail, dashboard])
    expect((await f.get(other, url)).body).not.toMatch(/"dot"|Żółć/);
  expect((await f.post("settings", f.settings(false))).json().lastSentAt).toBe(
    new Date(+seedClock + 1000).toISOString(),
  );
  for (const url of [list, detail, dashboard])
    expect((await f.get(f.owner, url)).body).not.toMatch(/"dot"|Żółć/);
  expect(
    (await f.post("settings", f.settings(true, "other@dotmail.com"))).json()
      .lastSentAt,
  ).toBeNull();
  expect((await row()).dot).toEqual(summary);
  expect((await f.get(f.owner, detail)).json().dot).toEqual({
    ...summary,
    instructions: null,
  });
  expect(
    (
      await f.assign({
        ...f.decision(),
        id: "00000000-0000-4000-8000-000000000001",
      })
    ).statusCode,
  ).toBe(409);
  expect(f.provider.sent).toHaveLength(1);
});

it("distinguishes rejection and uncertain submission, and deletes both histories with the issue", async () => {
  f.provision();
  await f.active();
  const detail = f.issue + "?view=operator";
  f.provider.submit = async () => Response.json({}, { status: 400 });
  expect((await f.assign()).json().outcome).toBe("rejected");
  expect((await f.get(f.owner, detail)).json()).not.toHaveProperty("dot");
  f.provider.submit = async () => Response.json({}, { status: 503 });
  const id = "00000000-0000-4000-8000-000000000001";
  expect((await f.assign({ ...f.decision(), id })).json().outcome).toBe(
    "unknown",
  );
  expect((await f.get(f.owner, detail)).json().dot).toMatchObject({
    status: "unknown",
    id,
  });
  expect((await f.get()).json().lastSentAt).toBeNull();
  f.database
    .prepare("INSERT INTO dot_legacy_archive VALUES('task',1,1,?,'{}')")
    .run(f.facts.webhookId);
  expect(new IssueRepository(f.database).delete(f.facts.webhookId)).toBe(true);
  for (const table of ["dot_legacy_archive", "dot_assignments"])
    expect(f.database.prepare("SELECT * FROM " + table).all()).toEqual([]);
});

it.each(["accepted", "unknown"])(
  "reports only unavailable for a restored %s decision under a fresh binding",
  async (outcome) => {
    f.provision();
    await f.active();
    if (outcome === "unknown")
      f.provider.submit = async () => Response.json({}, { status: 503 });
    expect((await f.assign()).json().outcome).toBe(outcome);

    // Retain the event database, but start with no Gmail files, as after restore.
    for (const name of ["dotmail.sqlite", "dotmail.key"]) {
      const file = join(dirname(f.config.sessionPath), name);
      renameSync(file, file + ".old");
    }
    f.provision();
    await f.active();
    f.advance(1000);
    const list = "/api/operator/issues?scope=all&issueId=" + f.facts.webhookId;
    const dashboard = "/api/operator/dashboard?scope=all";
    const detail = f.issue + "?view=operator";
    const unavailable = { status: "unavailable" };
    expect((await f.get(f.owner, list)).json().items[0].dot).toEqual(
      unavailable,
    );
    expect((await f.get(f.owner, dashboard)).json().frequent).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ id: f.facts.webhookId, dot: unavailable }),
      ]),
    );
    expect((await f.get(f.owner, detail)).json().dot).toEqual(unavailable);
    expect((await f.get()).json().lastSentAt).toBeNull();
    expect(
      (
        await f.assign({
          ...f.decision(),
          id: "00000000-0000-4000-8000-000000000001",
        })
      ).statusCode,
    ).toBe(409);
    expect(f.provider.sent).toHaveLength(1);
    await f.post("settings", f.settings(false));
    for (const url of [list, detail, dashboard])
      expect((await f.get(f.owner, url)).body).not.toMatch(/"dot"|Żółć/);
  },
);
