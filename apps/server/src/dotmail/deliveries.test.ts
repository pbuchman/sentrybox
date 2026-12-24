import { randomUUID } from "node:crypto";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { mailFixture } from "../../test/dotmail.fixture.js";
import {
  seedClock,
  seedOperatorDatabase,
} from "../../test/operator-seed.fixture.js";
import { issueValidator } from "../api/issue-validator.js";
import { createOperationsContext } from "../operations.js";
import { createPrivateApp, INTERNET_ORIGIN } from "../private-app.js";
import { openDatabase } from "../storage/database.js";
import { IssueRepository } from "../storage/issue-repository.js";
import { createDotmail } from "./routes.js";

const path = "/api/operator/dotmail";
function fixture() {
  const f = mailFixture();
  f.provision();
  f.store.change(f.store.current()!, (b) => {
    b.mode = "active";
    b.grant = f.provider.refreshToken;
    b.bindingVersion++;
  });
  const database = openDatabase(":memory:");
  const { webhookId: issueId, lastMatchId: eventId } = seedOperatorDatabase(
    database,
    seedClock,
    "queue",
  );
  const task = { eventId, instructions: "Choose the older occurrence" };
  const version = () => ({ bindingVersion: f.store.current()!.bindingVersion });
  const now = () => seedClock;
  const host = new URL(INTERNET_ORIGIN).host;
  const validator = () => issueValidator(database, issueId)!;
  function server() {
    const dotmail = createDotmail(database, f.config, {
      request: f.request,
      now,
    });
    const web = createPrivateApp({
      dotmail,
      database,
      now,
      internetOperator: true,
      privateOrigin: new URL(INTERNET_ORIGIN),
      organizationSlug: "demo",
      operations: createOperationsContext(),
      allowedHosts: [host],
      allowedOrigins: [INTERNET_ORIGIN],
      publicIngestHosts: ["ingest.invalid"],
      auth: {
        mode: "google",
        sessions: f.sessions,
        google: {
          async begin() {
            throw new Error();
          },
          async finish() {
            throw new Error();
          },
        },
        registry: {
          reload() {},
          verify() {
            return null;
          },
        },
      },
    });
    const headers = (id: string) => ({
      host,
      cookie: "__Host-sentrybox=" + id,
    });
    const get = (taskId: number, id = f.id) =>
      web.inject({ url: path + "/tasks/" + taskId, headers: headers(id) });
    const post = async (
      url: string,
      payload: object,
      match: string | null = validator(),
      id = f.id,
    ) => {
      const session = await web.inject({
        url: "/auth/session",
        headers: headers(id),
      });
      return web.inject({
        url,
        method: "POST",
        payload,
        headers: {
          ...headers(id),
          origin: INTERNET_ORIGIN,
          "x-csrf-token": String(session.json().csrf),
          ...(match === null ? {} : { "if-match": match }),
        },
      });
    };
    const change = (payload: object, match = validator(), id = f.id) =>
      post("/api/issues/" + issueId + "/agent", payload, match, id);
    const enqueue = async (notifyDjango?: object) => {
      const response = await change({
        action: "enqueue",
        ...task,
        notifyDjango,
      });
      expect(response.statusCode).toBe(200);
      expect(Object.keys(response.json())).toEqual(["v", "task"]);
      return response.json().task.id as number;
    };
    const preview = async (taskId?: number, revision = 1) => {
      const response = await post(path + "/preview", {
        ...version(),
        ...(taskId ? { taskId, revision } : { issueId, ...task }),
      });
      expect(response.statusCode).toBe(200);
      return { ...version(), previewId: response.json().previewId as string };
    };
    const send = (
      taskId: number,
      approval: object,
      match: string | null = validator(),
      id = f.id,
    ) =>
      post(
        path + "/tasks/" + taskId + "/send",
        { revision: 1, ...approval },
        match,
        id,
      );
    return { get, post, change, enqueue, preview, send, dotmail, web };
  }
  const app = server();
  return {
    ...f,
    ...app,
    database,
    task,
    issueId,
    version,
    server,
    validator,
    async close() {
      await app.web.close();
      database.close();
      f.close();
    },
  };
}

let f: ReturnType<typeof fixture>;
beforeEach(() => {
  f = fixture();
});
afterEach(async () => f.close());

it("writes both records or neither", async () => {
  const db = f.database;
  const count = (table: "agent_tasks" | "agent_mail_deliveries") =>
    Number(
      db
        .prepare("SELECT count(*) FROM " + table)
        .pluck()
        .get(),
    );
  const before = count("agent_tasks");
  const approve = async () => ({
    action: "enqueue",
    ...f.task,
    notifyDjango: await f.preview(),
  });
  const first = await approve();
  expect(
    (await f.change({ ...first, instructions: "Changed" })).statusCode,
  ).toBe(409);
  expect((await f.change(first, '"' + "x".repeat(43) + '"')).statusCode).toBe(
    412,
  );
  db.exec(
    "CREATE TRIGGER fail_mail BEFORE INSERT ON agent_mail_deliveries BEGIN SELECT RAISE(ABORT,'forced failure'); END",
  );
  expect((await f.change(first)).statusCode).toBe(500);
  expect(count("agent_tasks")).toBe(before);
  expect(count("agent_mail_deliveries")).toBe(0);
  db.exec("DROP TRIGGER fail_mail");
  const next = await approve();
  const result = await Promise.all([f.change(next), f.change(next)]);
  expect(result.map((r) => r.statusCode).sort()).toEqual([200, 409]);
  expect(count("agent_tasks")).toBe(before + 1);
  const task = result.find((r) => r.statusCode === 200)!.json().task;
  const rows = db
    .prepare("SELECT * FROM agent_mail_deliveries WHERE task_id=?")
    .all(task.id);
  expect(rows).toHaveLength(1);
  expect(rows[0]).toMatchObject({
    task_revision: 1,
    status: "pending",
    attempt: 1,
    occurrence_count: 143,
    previewed_at: seedClock.toISOString(),
  });
  for (const field of [
    f.task.instructions,
    f.sender,
    f.recipient,
    f.provider.refreshToken,
    next.notifyDjango.previewId,
  ])
    expect(JSON.stringify(rows)).not.toContain(field);
  expect(f.provider.sent).toHaveLength(0);
  expect(new IssueRepository(db).delete(f.issueId)).toBe(true);
  expect(count("agent_mail_deliveries")).toBe(0);
  expect((await f.get(task.id)).statusCode).toBe(404);
});

it("requires a fresh owner decision for existing work, with validator, session, version and revision", async () => {
  const other = f.sessions.issue(f.issuer, "other", f.viewer);
  const newSession = f.sessions.issue(f.issuer, "owner", f.viewer);
  const approval = await f.preview();
  const payload = { action: "enqueue", ...f.task, notifyDjango: approval };
  expect((await f.change(payload, f.validator(), other)).statusCode).toBe(403);
  expect((await f.change(payload, f.validator(), newSession)).statusCode).toBe(
    409,
  );
  const id = await f.enqueue();
  f.database.exec("UPDATE agent_tasks SET requested_by='An earlier operator'");
  expect((await f.get(id)).json()).toEqual({ v: 1, delivery: null });
  expect((await f.get(id, other)).statusCode).toBe(403);
  expect((await f.send(id, approval)).statusCode).toBe(409);
  const target = await f.preview(id);
  expect((await f.send(id, target, null)).statusCode).toBe(428);
  expect(
    (await f.send(id, target, '"' + "x".repeat(43) + '"')).statusCode,
  ).toBe(412);
  expect((await f.send(id, target, f.validator(), other)).statusCode).toBe(403);
  expect((await f.send(id, target, f.validator(), newSession)).statusCode).toBe(
    409,
  );
  expect(
    (await f.send(id, { ...target, bindingVersion: target.bindingVersion + 1 }))
      .statusCode,
  ).toBe(409);
  expect((await f.send(id, { ...target, revision: 2 })).statusCode).toBe(409);
  expect((await f.send(id, { ...target, ownerKey: "forged" })).statusCode).toBe(
    400,
  );
  const restarted = f.server();
  try {
    expect((await restarted.send(id, target)).statusCode).toBe(409);
  } finally {
    await restarted.web.close();
  }
  expect((await f.get(id)).json().delivery).toBeNull();
  const queued = await f.send(id, target);
  expect(queued.statusCode).toBe(200);
  expect(queued.json()).toEqual({
    v: 1,
    delivery: {
      taskId: id,
      revision: 1,
      ...f.version(),
      deliveryId: expect.any(String),
      status: "pending",
      attempt: 1,
      reason: null,
      gmailId: null,
      sentAt: null,
      nextAttemptAt: seedClock.toISOString(),
    },
  });
  expect((await f.get(id)).json()).toEqual(queued.json());
  expect((await f.send(id, target)).statusCode).toBe(409);
  expect((await f.send(id, await f.preview(id))).statusCode).toBe(409);
  expect(f.provider.sent).toHaveLength(0);
});

it.each(["held", "unknown", "rejected"])(
  "requires an updated preview and attempt before retrying %s",
  async (status) => {
    const id = await f.enqueue(await f.preview());
    const db = f.database;
    const before = (await f.get(id)).json().delivery;
    const attempt = { deliveryId: before.deliveryId, expectedAttempt: 1 };
    const old = await f.preview(id);
    db.prepare(
      "UPDATE agent_mail_deliveries SET status=?,reason='changed',next_attempt_at=NULL",
    ).run(status);
    db.prepare(
      "UPDATE events SET message='Current approved description' WHERE event_id=?",
    ).run(f.task.eventId);
    const digest = () =>
      db.prepare("SELECT digest FROM agent_mail_deliveries").pluck().get();
    const original = digest();
    expect((await f.send(id, { ...old, ...attempt })).statusCode).toBe(409);
    for (const invalid of [
      {},
      { ...attempt, expectedAttempt: 2 },
      { ...attempt, deliveryId: randomUUID() },
    ]) {
      expect(
        (await f.send(id, { ...(await f.preview(id)), ...invalid })).statusCode,
      ).toBe(409);
    }
    const preview = await f.preview(id);
    const raced = await f.preview(id);
    const retry = await f.send(id, { ...preview, ...attempt });
    expect(retry.statusCode).toBe(200);
    expect(retry.json().delivery).toMatchObject({
      deliveryId: before.deliveryId,
      attempt: 2,
      status: "pending",
      reason: null,
    });
    expect(digest()).not.toBe(original);
    db.prepare(
      "UPDATE agent_mail_deliveries SET status=?,next_attempt_at=NULL",
    ).run(status);
    expect(
      (await f.send(id, { ...raced, ...attempt, expectedAttempt: 2 }))
        .statusCode,
    ).toBe(409);
    expect(
      (await f.send(id, { ...(await f.preview(id)), ...attempt })).statusCode,
    ).toBe(409);
    db.exec(
      "UPDATE agent_mail_deliveries SET status='accepted',gmail_id='gmail',sent_at='2026-12-24T11:00:00.000Z'",
    );
    expect(
      (
        await f.send(id, {
          ...(await f.preview(id)),
          ...attempt,
          expectedAttempt: 2,
        })
      ).statusCode,
    ).toBe(409);
  },
);

it("withdraws pending mail on edit or cancellation, distinguishes a fresh revision and protects historical results", async () => {
  const id = await f.enqueue(await f.preview());
  const before = (await f.get(id)).json().delivery;
  expect(
    (
      await f.change({
        action: "edit",
        taskId: id,
        revision: 1,
        instructions: "Changed",
      })
    ).statusCode,
  ).toBe(200);
  expect((await f.get(id)).json().delivery).toMatchObject({
    revision: 1,
    status: "held",
  });
  const decision = await f.preview(id, 2);
  expect((await f.send(id, { ...decision, revision: 2 })).statusCode).toBe(200);
  const current = (await f.get(id)).json().delivery;
  expect(current).toMatchObject({ revision: 2, status: "pending" });
  expect(current.deliveryId).not.toBe(before.deliveryId);
  expect(
    (await f.change({ action: "cancel", taskId: id, revision: 2 })).statusCode,
  ).toBe(200);
  expect((await f.get(id)).json().delivery).toMatchObject({
    revision: 2,
    status: "held",
  });
  f.database
    .prepare("UPDATE agent_mail_deliveries SET owner_key=?")
    .run("z".repeat(43));
  expect((await f.get(id)).json()).toEqual({ v: 1, delivery: null });
});

it("keeps historical status after disconnect, requires fresh acceptance on a new binding", async () => {
  const id = await f.enqueue(await f.preview());
  const before = (await f.get(id)).json().delivery;
  for (const mode of ["off", "active"]) {
    expect(
      (
        await f.post(path + "/mode", {
          ...f.version(),
          mode,
          notifyByDefault: false,
        })
      ).statusCode,
    ).toBe(200);
  }
  expect((await f.get(id)).json().delivery).toMatchObject({
    deliveryId: before.deliveryId,
    status: "held",
    bindingVersion: before.bindingVersion,
  });
  const fresh = await f.send(id, await f.preview(id));
  expect(fresh.json().delivery).toMatchObject({
    status: "pending",
    attempt: 1,
    ...f.version(),
  });
  expect(fresh.json().delivery.deliveryId).not.toBe(before.deliveryId);
  expect((await f.post(path + "/disconnect", f.version())).statusCode).toBe(
    200,
  );
  expect((await f.get(id)).json().delivery.status).toBe("held");
});

it("schedules immediately after commit while preserving the task on provider failure", async () => {
  f.dotmail.start();
  try {
    f.provider.submit = async () => Response.json({}, { status: 500 });
    const id = await f.enqueue(await f.preview());
    await vi.waitFor(async () =>
      expect((await f.get(id)).json().delivery.status).toBe("unknown"),
    );
    expect(f.provider.sent).toHaveLength(1);
    expect(
      f.database
        .prepare("SELECT status FROM agent_tasks WHERE id=?")
        .pluck()
        .get(id),
    ).toBe("queued");
    const { deliveryId, attempt } = (await f.get(id)).json().delivery;
    f.provider.submit = async () => Response.json({ id: "confirmed" });
    const retry = await f.send(id, {
      ...(await f.preview(id)),
      deliveryId,
      expectedAttempt: attempt,
    });
    expect(retry.statusCode).toBe(200);
    await vi.waitFor(async () =>
      expect((await f.get(id)).json().delivery).toMatchObject({
        status: "accepted",
        deliveryId,
        attempt: 2,
        gmailId: "confirmed",
      }),
    );
    expect(f.provider.sent).toHaveLength(2);
  } finally {
    await f.dotmail.stop();
  }
});

it("waits for the first provider response before accepting another revision", async () => {
  const completion = Promise.withResolvers<Response>();
  f.provider.submit = () => completion.promise;
  f.dotmail.start();
  try {
    const id = await f.enqueue(await f.preview());
    await vi.waitFor(() => expect(f.provider.sent).toHaveLength(1));
    expect(
      (
        await f.change({
          action: "edit",
          taskId: id,
          revision: 1,
          instructions: "New",
        })
      ).statusCode,
    ).toBe(200);
    const fresh = await f.preview(id, 2);
    expect((await f.send(id, { ...fresh, revision: 2 })).statusCode).toBe(409);
  } finally {
    completion.resolve(Response.json({ id: "first" }));
    await f.dotmail.stop();
  }
});
