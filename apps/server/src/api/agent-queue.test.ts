import { randomBytes, randomUUID } from "node:crypto";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, afterEach, beforeEach, expect, it } from "vitest";
import {
  seedClock,
  seedOperatorDatabase,
  type SeedGroup,
} from "../../test/operator-seed.fixture.js";
import { openSessions } from "../auth/sessions.js";
import { createOperationsContext } from "../operations.js";
import { createPrivateApp } from "../private-app.js";
import { RetentionSweeper } from "../retention/sweeper.js";
import { openDatabase } from "../storage/database.js";
import { IssueRepository } from "../storage/issue-repository.js";
import { issueValidator } from "./issue-validator.js";
import {
  readAgentStatuses,
  readAgentTask,
  type AgentTask,
} from "./agent-queue.js";

const dir = mkdtempSync(join(tmpdir(), "agent-queue-"));
const file = join(dir, "test.db");
const db = openDatabase(file);
const peer = openDatabase(file);
const issues = new IssueRepository(db);
const sessions = openSessions(":memory:", () => seedClock.getTime());
const host = "operator.test",
  origin = "https://" + host;
const options = {
  privateOrigin: new URL(origin),
  organizationSlug: "demo",
  allowedHosts: [host],
  allowedOrigins: [origin],
  publicIngestHosts: ["ingest.test"],
  operations: createOperationsContext(),
  now: () => now,
};
const app = createPrivateApp({
  ...options,
  database: db,
  auth: { mode: "local" },
});
const tokens = new Map(
  ["first", "second", "dev"].map((name) => [
    randomBytes(32).toString("base64url"),
    name,
  ]),
);
const [first, second, dev] = [...tokens.keys()] as [string, string, string];
const machine = createPrivateApp({
  ...options,
  database: peer,
  auth: {
    mode: "google",
    sessions,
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
      verify(token) {
        const id = tokens.get(token);
        return id
          ? { kind: "machine", client: id === "dev" ? "dev" : "skill", id }
          : null;
      },
    },
  },
});
const queue = "/api/operator/agent-queue";
const scope = { project: "shop-api", environment: "staging" };
const headers = { host, origin };
const bearer = (token: string) => ({ authorization: "Bearer " + token });
let now: Date;
let groups: SeedGroup[];
let issue: number;
let enqueue: { action: string; eventId: string; instructions: string };

beforeEach(() => {
  now = new Date(seedClock);
  const seed = seedOperatorDatabase(db, now, "queue");
  groups = seed.groups;
  issue = seed.webhookId;
  enqueue = {
    action: "enqueue",
    eventId: seed.lastMatchId,
    instructions: "  Check dispatch  ",
  };
});
afterEach(() => {
  db.exec("DELETE FROM projects");
});
afterAll(async () => {
  await Promise.all([app.close(), machine.close()]);
  sessions.close();
  db.close();
  peer.close();
  rmSync(dir, { recursive: true });
});

function change(
  payload: object = enqueue,
  id = issue,
  validator = issueValidator(db, id)!,
) {
  return app.inject({
    method: "POST",
    url: "/api/issues/" + id + "/agent",
    headers: { ...headers, "if-match": validator },
    payload,
  });
}
async function requestTask(): Promise<AgentTask> {
  const response = await change();
  expect(response.statusCode).toBe(200);
  return response.json().task;
}
function update(
  id: number,
  action: string,
  revision: number,
  data: object = {},
  token = first,
) {
  return machine.inject({
    method: "POST",
    url: queue + "/" + id + "/" + action,
    headers: { ...headers, ...bearer(token) },
    payload: { ...scope, revision, ...data },
  });
}
function list(query = "scope=all", token?: string) {
  return (token ? machine : app).inject({
    url: queue + "?" + query,
    headers: { host, ...(token ? bearer(token) : {}) },
  });
}
function repeat(eventId: string) {
  const group = groups[0]!;
  return issues.recordOccurrence({
    projectId: 1,
    fingerprint: group.fingerprint,
    event: { ...group.events[0]!, id: eventId, receivedAt: now.toISOString() },
    buildOutbox: () => ({
      deliveryId: randomUUID(),
      mode: "disabled",
      targetUrl: null,
      secretRef: null,
      signature: null,
      body: Buffer.from("{}"),
    }),
  });
}

it("keeps local and machine clients out of mail decisions and legacy queue changes mail-free", async () => {
  const notifyDjango = { bindingVersion: 1, previewId: "x".repeat(43) };
  expect((await change({ ...enqueue, notifyDjango })).statusCode).toBe(403);
  for (const token of [first, dev]) {
    const response = await machine.inject({
      method: "POST",
      url: "/api/issues/" + issue + "/agent",
      headers: {
        ...headers,
        ...bearer(token),
        "if-match": issueValidator(db, issue)!,
      },
      payload: { ...enqueue, notifyDjango },
    });
    expect(response.statusCode).toBe(403);
  }
  expect(readAgentTask(db, issue, 1, now)).toBeNull();
  const task = await requestTask();
  const target = { taskId: task.id, revision: 1 };
  for (const action of ["edit", "retry", "cancel"]) {
    expect((await change({ ...target, action, notifyDjango })).statusCode).toBe(
      400,
    );
  }
  expect((await change({ ...target, action: "edit" })).statusCode).toBe(200);
  const claim = await update(task.id, "claim", 2);
  const blocked = await update(task.id, "block", 3, {
    claimId: claim.json().claimId,
    message: "Blocked",
  });
  expect(blocked.statusCode).toBe(200);
  expect(
    (await change({ ...target, revision: 4, action: "retry" })).statusCode,
  ).toBe(200);
  repeat("later");
  expect(db.prepare("SELECT * FROM agent_mail_deliveries").all()).toEqual([]);
});

it("binds one decision to a current group and the exact selected occurrence, with a second revision guard", async () => {
  const validator = issueValidator(db, issue)!;
  const [a, b] = await Promise.all([change(), change()]);
  expect([a.statusCode, b.statusCode].sort()).toEqual([200, 409]);
  const task = (a.statusCode === 200 ? a : b).json().task;
  expect(task).toEqual({
    id: expect.any(Number),
    revision: 1,
    generation: 1,
    status: "queued",
    issueId: issue,
    ...scope,
    eventId: enqueue.eventId,
    instructions: "Check dispatch",
    requestedBy: "Operator",
    requestedAt: now.toISOString(),
    updatedAt: now.toISOString(),
    evidenceAvailable: true,
    issueAvailable: true,
    leaseUntil: null,
    message: null,
  });
  expect(issueValidator(db, issue)).toBe(validator);
  expect(readAgentTask(db, issue, 1, now)).toEqual(task);
  const edit = {
    action: "edit",
    taskId: task.id,
    revision: 1,
    instructions: "  ",
  };
  expect((await change(edit)).json().task).toMatchObject({
    revision: 2,
    instructions: null,
  });
  expect((await change(edit)).statusCode).toBe(409);
  expect(
    (await change({ ...edit, revision: 2, action: "retry" })).statusCode,
  ).toBe(409);
  repeat("later");
  expect(
    (await change({ ...edit, revision: 2 }, issue, validator)).statusCode,
  ).toBe(412);
  expect((await list()).json().items).toEqual([
    {
      ...task,
      revision: 2,
      instructions: null,
      title: groups[0]!.events[0]!.title,
      occurrenceCount: 144,
    },
  ]);
});

it("rejects malformed, unauthorized, cross-group and disabled requests without producing work", async () => {
  const url = "/api/issues/" + issue + "/agent";
  expect(
    (await app.inject({ method: "POST", url, headers, payload: enqueue }))
      .statusCode,
  ).toBe(400);
  expect((await change(enqueue, issue, "*")).statusCode).toBe(400);
  for (const payload of [
    { ...enqueue, priority: 1 },
    { ...enqueue, requestedBy: "forged" },
    { ...enqueue, instructions: "x".repeat(2001) },
    { ...enqueue, previousTaskId: 0 },
    { ...enqueue, eventId: "" },
    { ...enqueue, eventId: "abc\0bad" },
    { action: "edit", taskId: 1, revision: "1" },
    { action: "claim" },
  ])
    expect((await change(payload)).statusCode).toBe(400);
  expect(
    (await change({ ...enqueue, eventId: groups[1]!.events[0]!.id }))
      .statusCode,
  ).toBe(409);
  expect(
    (await change(enqueue, groups.find((g) => g.slug === "done")!.id))
      .statusCode,
  ).toBe(409);
  expect(
    (await change(enqueue, groups.find((g) => g.slug === "disabled")!.id))
      .statusCode,
  ).toBe(403);
  expect(
    (
      await machine.inject({
        method: "POST",
        url,
        headers: {
          ...headers,
          ...bearer(first),
          "if-match": issueValidator(db, issue)!,
        },
        payload: enqueue,
      })
    ).statusCode,
  ).toBe(403);
  expect(
    (
      await app.inject({
        method: "POST",
        url: queue + "/1/claim",
        headers,
        payload: { ...scope, revision: 1 },
      })
    ).statusCode,
  ).toBe(403);
  expect((await list("project=shop-api", dev)).statusCode).toBe(403);
  expect((await list()).json()).toEqual({ v: 1, items: [], nextAfter: null });
});

it("exposes the authenticated display label without account identifiers or private machine fields", async () => {
  const session = sessions.issue("issuer", "subject", {
    name: "Alex",
    email: "alex@example.test",
    picture: null,
  });
  const cookie = "__Host-sentrybox=" + session;
  const csrf = (
    await machine.inject({ url: "/auth/session", headers: { host, cookie } })
  ).json().csrf;
  const response = await machine.inject({
    method: "POST",
    url: "/api/issues/" + issue + "/agent",
    headers: {
      ...headers,
      cookie,
      "x-csrf-token": csrf,
      "if-match": issueValidator(db, issue)!,
    },
    payload: enqueue,
  });
  expect(response.statusCode).toBe(200);
  expect(response.json().task.requestedBy).toBe("Alex");
  const claim = (await update(response.json().task.id, "claim", 1)).json();
  const result = await list("project=shop-api", first);
  expect(result.headers["cache-control"]).toBe("no-store");
  expect(result.json().items[0]).toMatchObject({
    status: "in_progress",
    requestedBy: "Alex",
  });
  for (const field of [
    "subject",
    "alex@example.test",
    "installation",
    "claimId",
    "claim_digest",
    claim.claimId,
  ])
    expect(result.body).not.toContain(field);
  expect(
    JSON.stringify(db.prepare("SELECT * FROM agent_tasks").get()),
  ).not.toContain(claim.claimId);
});

it("fences stale, foreign and expired claims, including a new claim by the same installation", async () => {
  const { id } = await requestTask();
  for (const data of [
    { project: "billing" },
    { environment: "production" },
    { revision: 5 },
  ])
    expect((await update(id, "claim", 1, data)).statusCode).toBe(409);
  const claims = await Promise.all([
    update(id, "claim", 1),
    update(id, "claim", 1),
  ]);
  expect(claims.map((r) => r.statusCode).sort()).toEqual([200, 409]);
  const { claimId, task } = claims.find((r) => r.statusCode === 200)!.json();
  expect(claimId).toMatch(/^[a-zA-Z0-9_-]{43}$/u);
  expect(task).toMatchObject({
    revision: 2,
    status: "in_progress",
    leaseUntil: "2026-07-30T12:30:00.000Z",
  });
  expect(
    (await update(id, "progress", 2, { claimId }, second)).statusCode,
  ).toBe(409);
  expect(
    (await update(id, "progress", 2, { claimId: "x".repeat(43) })).statusCode,
  ).toBe(409);
  expect((await update(id, "progress", 2)).statusCode).toBe(400);
  expect(
    (await update(id, "block", 2, { claimId, message: "  " })).statusCode,
  ).toBe(400);
  expect(
    (await update(id, "complete", 2, { claimId, message: claimId })).statusCode,
  ).toBe(400);
  expect(
    (await change({ action: "edit", taskId: id, revision: 2 })).statusCode,
  ).toBe(409);
  now = new Date("2026-07-30T12:27:00Z");
  const progress = await update(id, "progress", 2, {
    claimId,
    message: "  building  ",
  });
  expect(progress.json()).toMatchObject({
    task: {
      revision: 3,
      message: "building",
      leaseUntil: "2026-07-30T12:57:00.000Z",
    },
  });
  expect(progress.body).not.toContain(claimId);
  now = new Date("2026-07-30T12:56:59.999Z");
  expect((await update(id, "claim", 3)).statusCode).toBe(409);
  now = new Date("2026-07-30T12:57:00Z");
  expect((await update(id, "complete", 3, { claimId })).statusCode).toBe(409);
  expect(
    (await list("project=shop-api&status=queued", first)).json().items[0],
  ).toMatchObject({ id, revision: 3, status: "queued", leaseUntil: null });
  expect((await list("scope=all&status=in_progress")).json().items).toEqual([]);
  expect(readAgentStatuses(db, [issue], now).get(issue)).toBe("queued");
  const next = (await update(id, "claim", 3)).json();
  expect(next.claimId).not.toEqual(claimId);
  expect((await update(id, "complete", 4, { claimId })).statusCode).toBe(409);
  const done = await update(id, "complete", 4, {
    claimId: next.claimId,
    message: "Verified",
  });
  expect(done.json().task).toMatchObject({
    revision: 5,
    status: "deployed",
    message: "Verified",
    leaseUntil: null,
  });
  expect(done.body).not.toContain(next.claimId);
  expect(issues.getById(issue)?.status).toBe("unresolved");
  expect((await change()).statusCode).toBe(409);
  const again = await change({ ...enqueue, previousTaskId: id });
  expect(again.json().task).toMatchObject({ status: "queued", revision: 1 });
  expect(again.json().task.id).toBeGreaterThan(id);
});

it("requires a manual retry after blocking and invalidates a claim on cancellation", async () => {
  const { id } = await requestTask();
  const claimId = (await update(id, "claim", 1)).json().claimId;
  const blocked = await update(id, "block", 2, {
    claimId,
    message: "  Missing build  ",
  });
  expect(blocked.json().task).toMatchObject({
    revision: 3,
    status: "blocked",
    leaseUntil: null,
    message: "Missing build",
  });
  expect((await update(id, "progress", 3, { claimId })).statusCode).toBe(409);
  expect((await update(id, "claim", 3)).statusCode).toBe(409);
  expect(
    (
      await change({
        action: "edit",
        taskId: id,
        revision: 3,
        instructions: "Next build",
      })
    ).json().task,
  ).toMatchObject({
    revision: 4,
    status: "blocked",
    instructions: "Next build",
  });
  expect(
    (await change({ action: "retry", taskId: id, revision: 4 })).json().task,
  ).toMatchObject({
    revision: 5,
    status: "queued",
    message: null,
    instructions: "Next build",
  });
  const next = (await update(id, "claim", 5)).json().claimId;
  expect(
    (await change({ action: "cancel", taskId: id, revision: 6 })).json().task,
  ).toMatchObject({ revision: 7, status: "cancelled", leaseUntil: null });
  expect((await update(id, "complete", 7, { claimId: next })).statusCode).toBe(
    409,
  );
  expect(
    (await change({ ...enqueue, previousTaskId: id + 1 })).statusCode,
  ).toBe(409);
  expect((await change({ ...enqueue, previousTaskId: id })).statusCode).toBe(
    200,
  );
  expect(issues.delete(issue)).toBe(true);
  expect((await list()).json().items).toEqual([]);
});

it("cancels work on resolve, preserves manual reopen history and requires a fresh decision on regression", async () => {
  const { id } = await requestTask();
  const claimId = (await update(id, "claim", 1)).json().claimId;
  issues.resolve(issue, now.toISOString());
  expect(readAgentTask(db, issue, 1, now)).toMatchObject({
    status: "cancelled",
    message: "Issue resolved.",
    revision: 3,
    leaseUntil: null,
  });
  expect((await update(id, "progress", 3, { claimId })).statusCode).toBe(409);
  issues.reopen(issue, now.toISOString());
  expect((await change()).statusCode).toBe(409);
  const reopened = (await change({ ...enqueue, previousTaskId: id })).json()
    .task;
  const fresh = (await update(reopened.id, "claim", 1)).json().claimId;
  expect(
    (await update(reopened.id, "complete", 2, { claimId: fresh })).statusCode,
  ).toBe(200);
  issues.resolve(issue, now.toISOString());
  expect(repeat("regression")).toMatchObject({
    issueId: issue,
    generation: 2,
    outcome: "regressed",
  });
  expect(readAgentTask(db, issue, 2, now)).toBeNull();
  expect(readAgentStatuses(db, [issue], now).size).toBe(0);
  expect((await list("scope=all&status=queued")).json().items).toEqual([]);
  expect((await list("scope=all&status=deployed")).json().items).toMatchObject([
    { id: reopened.id, generation: 1 },
  ]);
  expect(
    (await change({ ...enqueue, previousTaskId: reopened.id })).statusCode,
  ).toBe(409);
  expect(await requestTask()).toMatchObject({
    eventId: enqueue.eventId,
    generation: 2,
    status: "queued",
  });
});

it("reads the exact historical task until permanent deletion", async () => {
  const { id } = await requestTask();
  const url = queue + "/" + id;
  const cancelled = (
    await change({ action: "cancel", taskId: id, revision: 1 })
  ).json().task;
  const newTask = (
    await change({
      ...enqueue,
      previousTaskId: id,
      instructions: "New request",
    })
  ).json().task;
  expect(newTask.id).toBeGreaterThan(id);
  const original = await app.inject({ url, headers });
  expect(original.statusCode).toBe(200);
  expect(original.headers["cache-control"]).toBe("no-store");
  expect(original.json()).toEqual({ v: 1, task: cancelled });
  expect(readAgentTask(db, issue, 1, now)).toEqual(newTask);
  for (const invalid of [
    "0",
    "01",
    "1.5",
    "9007199254740992",
    id + "?issue=1",
  ]) {
    expect(
      (await app.inject({ url: queue + "/" + invalid, headers })).statusCode,
    ).toBe(400);
  }
  expect(issues.delete(issue)).toBe(true);
  expect((await app.inject({ url, headers })).statusCode).toBe(404);
});

it("expired evidence never selects its replacement", async () => {
  const { id } = await requestTask();
  const sweeper = new RetentionSweeper({
    database: db,
    clock: () => now,
    operations: createOperationsContext(),
    readPhysicalUsage: () => ({
      databaseBytes: 100,
      walBytes: 20,
      shmBytes: 10,
      temporaryBytes: 5,
      dataDirectoryOtherBytes: 0,
      totalBytes: 135,
      freeBytes: 10 * 1024 ** 3,
    }),
  });
  db.prepare(
    "UPDATE events SET received_at='2025-01-01T00:00:00.000Z' WHERE issue_id=? AND event_id=?",
  ).run(issue, enqueue.eventId);
  expect((await sweeper.run()).removedEvents.age).toBe(1);
  expect(readAgentTask(db, issue, 1, now)).toMatchObject({
    issueAvailable: true,
    evidenceAvailable: false,
    status: "queued",
  });
  expect(repeat(enqueue.eventId).duplicate).toBe(false);
  const url = queue + "/" + id;
  const task = (await app.inject({ url, headers })).json().task;
  expect(task).toMatchObject({ id, issueId: issue, eventId: enqueue.eventId });
  expect(task.evidenceAvailable).toBe(false);
  const eventUrl =
    "/api/issues/" +
    issue +
    "/events/by-id?eventId=" +
    encodeURIComponent(enqueue.eventId);
  expect((await app.inject({ url: eventUrl, headers })).statusCode).toBe(200);
  const boundRead = await app.inject({
    url: eventUrl + "&taskId=" + id,
    headers,
  });
  expect(boundRead.statusCode).toBe(404);
  const claimId = (await update(id, "claim", 1)).json().claimId;
  now = new Date("2027-01-01T00:00:00.000Z");
  expect((await sweeper.run()).success).toBe(true);
  expect(issues.getById(issue)).toBeNull();
  expect((await app.inject({ url, headers })).json().task).toMatchObject({
    id,
    issueAvailable: false,
    evidenceAvailable: false,
    status: "cancelled",
  });
  expect((await list()).json().items).toMatchObject([
    {
      title: null,
      occurrenceCount: 0,
      eventId: enqueue.eventId,
      issueId: issue,
      issueAvailable: false,
      evidenceAvailable: false,
      status: "cancelled",
      leaseUntil: null,
      revision: 3,
      message: "Issue expired under retention.",
    },
  ]);
  expect((await update(id, "complete", 3, { claimId })).statusCode).toBe(409);
  expect(db.pragma("foreign_key_check")).toEqual([]);
});

it("bounds queue pages, filters by project and environment, and limits skill reads to one enabled project", async () => {
  const { id } = await requestTask();
  const billing = groups.find((g) => g.slug === "billing")!;
  expect(
    (await change({ ...enqueue, eventId: billing.events[0]!.id }, billing.id))
      .statusCode,
  ).toBe(200);
  for (const scope of [
    "scope=all",
    "project=shop-api&project=billing",
    "project=disabled",
  ])
    expect((await list(scope, first)).statusCode).toBe(403);
  for (const invalid of [
    "",
    "scope=all&project=billing",
    "scope=set&project=billing",
    "scope=all&after=0",
    "scope=all&after=1&after=2",
    "scope=all&status=unknown",
    "scope=all&status=queued&status=blocked",
    "scope=all&sort=1",
    "project=unknown",
  ])
    expect((await list(invalid)).statusCode).toBe(400);
  for (const prefix of ["", "scope=set&"]) {
    const both = (
      await list(
        prefix +
          "project=shop-api&project=billing&environment=staging&environment=production",
      )
    ).json();
    expect(both.items).toMatchObject([
      { project: "shop-api" },
      { project: "billing" },
    ]);
  }
  expect(
    (await list("scope=all&environment=production")).json().items,
  ).toMatchObject([{ project: "billing", environment: "production" }]);
  expect((await list("project=shop-api", first)).json().items).toMatchObject([
    { id },
  ]);
  db.prepare(
    `WITH RECURSIVE seq(n) AS (VALUES(1) UNION ALL SELECT n+1 FROM seq WHERE n<100)
     INSERT INTO agent_tasks(project_id,environment,issue_id,generation,event_row_id,event_id,
       requested_by,requested_at,updated_at,status)
     SELECT t.project_id,t.environment,t.issue_id,t.generation,t.event_row_id,t.event_id,
       t.requested_by,t.requested_at,t.updated_at,'cancelled'
     FROM agent_tasks t, seq WHERE t.id=?`,
  ).run(id);
  const page = (await list()).json();
  expect(page.items).toHaveLength(100);
  expect(page.nextAfter).toBe(page.items[99].id);
  expect(
    (await list("scope=all&after=" + page.nextAfter)).json(),
  ).toMatchObject({
    nextAfter: null,
    items: [{ id: page.nextAfter + 1 }, { id: page.nextAfter + 2 }],
  });
});
