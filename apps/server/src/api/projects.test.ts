import { afterEach, expect, it } from "vitest";
import type { FastifyInstance } from "fastify";
import { createPrivateApp, type PrivateAppOptions } from "../private-app.js";
import { createShadowForwarder } from "../ingest/shadow-forwarder.js";
import { createPublicApp } from "../public-app.js";
import { createOperationsContext } from "../operations.js";
import { openDatabase, type ErrorHubDatabase } from "../storage/database.js";
import { migrateDatabase } from "../storage/migrate.js";
import { makeReceiptDeriver } from "../storage/project-provisioning.js";
import { request as makeRequest } from "node:http";
import type { AddressInfo } from "node:net";

const ORIGIN = "https://operator.example.test:8443";
const HOST = new URL(ORIGIN).host;
const RECEIVER = "https://receiver.example.test";
const SHA = "9".repeat(64);
const TOKEN = "1".repeat(64);
const OP = "08888888-0000-4000-8000-000000000004";
const PAYLOAD = '{"slug":"fixture-app","name":"Fixture App"}';
const names = { slug: "fixture-app", name: "Fixture App" };
const apps: FastifyInstance[] = [];
const databases: ErrorHubDatabase[] = [];
const headers = {
  host: HOST,
  origin: ORIGIN,
  "content-type": "application/json",
  authorization: `Bearer ${TOKEN}`,
  "idempotency-key": OP,
};

afterEach(async () => {
  for (const app of apps.splice(0)) await app.close();
  for (const db of databases.splice(0)) db.close();
});

function fixture(
  enabled = true,
  worker = false,
  authorize: (token: string, db: ErrorHubDatabase) => boolean = (token) =>
    token === TOKEN,
) {
  const database = openDatabase(":memory:");
  databases.push(database);
  migrateDatabase(database);
  database
    .prepare(
      "INSERT INTO runtime_project_provision_control VALUES(1,'ready',?,NULL)",
    )
    .run(SHA);
  const operations = createOperationsContext();
  operations.storageSafety.observeUsage(
    {
      databaseBytes: 100,
      walBytes: 20,
      shmBytes: 10,
      temporaryBytes: 5,
      dataDirectoryOtherBytes: 0,
      totalBytes: 135,
      freeBytes: 10 * 1024 ** 3,
    },
    0,
    "2026-07-28T08:00:01.000Z",
  );
  operations.storageSafety.markSuccess(new Date(), { age: 0, budget: 0 });
  const options = {
    database,
    operations,
    privateOrigin: new URL(ORIGIN),
    organizationSlug: "fixture",
    allowedHosts: [HOST],
    allowedOrigins: [ORIGIN],
    publicIngestHosts: [new URL(RECEIVER).host],
    ...(enabled
      ? {
          projectProvisioning: {
            authorize: (token: string) => authorize(token, database),
            derive: makeReceiptDeriver(Buffer.alloc(32, 2)),
            configuration: {
              manifestSha256: SHA,
              publicOrigin: RECEIVER,
              reservations: [],
            },
          },
        }
      : {}),
    ...(worker ? { workerScope: { projectSlug: "existing" } } : {}),
  } satisfies PrivateAppOptions;
  const app = createPrivateApp(options);
  apps.push(app);
  return { app, options, database };
}

it("returns a secret-free catalogue for empty and newly created projects, and exact read-back on retry", async () => {
  const { app, database } = fixture();
  database.exec(
    "INSERT INTO projects VALUES(1,'existing','Old project',1,'now','now')",
  );
  const before = await app.inject({
    method: "GET",
    url: "/api/projects",
    headers: { host: HOST },
  });
  expect(before.statusCode).toBe(200);
  expect(before.json()).toEqual({
    items: [{ id: "1", slug: "existing", name: "Old project", enabled: true }],
    canCreate: true,
  });
  const first = await app.inject({
    method: "POST",
    url: "/api/projects",
    headers,
    payload: PAYLOAD,
  });
  expect(first.statusCode).toBe(201);
  expect(first.headers["cache-control"]).toBe("no-store");
  expect(first.json()).toEqual({
    project: { id: "2", ...names, enabled: true },
    ingest: {
      environment: "staging",
      dsn: expect.stringMatching(
        /^https:\/\/[0-9a-f]{32}@receiver\.example\.test\/2$/u,
      ),
      url: `${RECEIVER}/api/2/envelope/`,
    },
  });
  const again = await app.inject({
    method: "POST",
    url: "/api/projects",
    headers,
    payload: PAYLOAD,
  });
  expect(again.statusCode).toBe(200);
  expect(again.json()).toEqual(first.json());
  const after = await app.inject({
    method: "GET",
    url: "/api/projects",
    headers: { host: HOST },
  });
  expect(after.json()).toEqual({
    items: [
      { id: "2", ...names, enabled: true },
      { id: "1", slug: "existing", name: "Old project", enabled: true },
    ],
    canCreate: true,
  });
  expect(after.body).not.toContain("dsn");
  expect(after.body).not.toContain(OP);
  expect(after.headers["cache-control"]).toBe("no-store");
  expect(database.prepare("SELECT count(*) FROM events").pluck().get()).toBe(0);
});

it.each([
  ["missing origin", { origin: undefined }, PAYLOAD, 403],
  ["untrusted host", { host: "receiver.example.test" }, PAYLOAD, 403],
  [
    "malformed payload without grant",
    { authorization: "Bearer bogus" },
    "{",
    403,
  ],
  [
    "duplicate authorization wire values",
    { authorization: [`Bearer ${TOKEN}`, `Bearer ${TOKEN}`] },
    PAYLOAD,
    403,
  ],
  ["duplicate Origin wire values", { origin: [ORIGIN, ORIGIN] }, PAYLOAD, 403],
  ["wrong media", { "content-type": "text/plain" }, PAYLOAD, 415],
  [
    "unknown field",
    {},
    '{"slug":"fixture-app","name":"Fixture App","host":"untrusted"}',
    400,
  ],
  [
    "duplicate JSON member",
    {},
    '{"slug":"first-fixture","sl\\u0075g":"fixture-app","name":"Fixture App"}',
    400,
  ],
  ["oversized body", {}, "x".repeat(4097), 413],
  [
    "ambiguous id or invalid canonical UUID",
    { "idempotency-key": OP.toUpperCase() + "x" },
    PAYLOAD,
    400,
  ],
])(
  "rejects %s without disclosure or rows",
  async (_label, patch, payload, expected) => {
    const { app, database } = fixture();
    const selected = { ...headers, ...patch };
    const response = await app.inject({
      method: "POST",
      url: "/api/projects",
      headers: Object.fromEntries(
        Object.entries(selected).filter(([, value]) => value !== undefined),
      ),
      payload,
    });
    expect(response.statusCode).toBe(expected);
    expect(response.headers["cache-control"]).toBe("no-store");
    expect(response.body).not.toContain(TOKEN);
    expect(response.body).not.toContain("Fixture App");
    expect(
      database.prepare("SELECT count(*) FROM projects").pluck().get(),
    ).toBe(0);
  },
);

it("checks duplicate singleton headers on a real HTTP connection", async () => {
  const { app, database } = fixture();
  await app.listen({ host: "127.0.0.1", port: 0 });
  const port = (app.server.address() as AddressInfo).port;
  const seen = await new Promise<number | undefined>((resolve, reject) => {
    const req = makeRequest(
      {
        hostname: "127.0.0.1",
        port,
        path: "/api/projects",
        method: "POST",
        headers: [
          "Host",
          HOST,
          "Host",
          HOST,
          "Origin",
          ORIGIN,
          "Authorization",
          `Bearer ${TOKEN}`,
          "Content-Type",
          "application/json",
          "Idempotency-Key",
          OP,
          "Content-Length",
          String(Buffer.byteLength(PAYLOAD)),
        ],
      },
      (res) => {
        res.resume();
        resolve(res.statusCode);
      },
    );
    req.once("error", reject);
    req.end(PAYLOAD);
  });
  expect(seen).toBe(403);
  expect(database.prepare("SELECT count(*) FROM projects").pluck().get()).toBe(
    0,
  );
});

it("only mounts POST on admitted private scope and rejects stale fence without changing the existing catalogue", async () => {
  const { app: disabled } = fixture(false);
  const { app: worker, options } = fixture(true, true);
  const { app: stale, database } = fixture();
  const publicApp = createPublicApp({
    database: options.database,
    operations: options.operations,
    shadowForwarder: createShadowForwarder({
      secretResolver: { resolve: () => "" },
      queueCapacity: 1,
      concurrency: 1,
      requestTimeoutMs: 1000,
    }),
    buildOutbox: () => {
      throw new Error("unexpected fixture outbox");
    },
  });
  apps.push(publicApp);
  for (const unavailable of [disabled, worker, publicApp]) {
    expect(
      (
        await unavailable.inject({
          method: "POST",
          url: "/api/projects",
          headers,
          payload: PAYLOAD,
        })
      ).statusCode,
    ).toBe(404);
  }
  expect(
    (
      await worker.inject({
        method: "GET",
        url: "/api/projects",
        headers: { host: HOST },
      })
    ).statusCode,
  ).toBe(404);
  database
    .prepare(
      "UPDATE runtime_project_provision_control SET state='paused',transition_id=?",
    )
    .run(OP);
  expect(
    (
      await stale.inject({
        method: "POST",
        url: "/api/projects",
        headers,
        payload: PAYLOAD,
      })
    ).statusCode,
  ).toBe(503);
  expect(
    (
      await stale.inject({
        method: "GET",
        url: "/api/projects",
        headers: { host: HOST },
      })
    ).json(),
  ).toEqual({ items: [], canCreate: false });
  expect(
    (
      await disabled.inject({
        method: "GET",
        url: "/api/projects",
        headers: { host: HOST },
      })
    ).json(),
  ).toEqual({ items: [], canCreate: false });
});

it("rechecks the exact decoded authority under the same immediate transaction", async () => {
  const calls: boolean[] = [];
  const { app, database } = fixture(true, false, (token, db) => {
    calls.push(db.inTransaction);
    return token === TOKEN && !db.inTransaction;
  });
  const reply = await app.inject({
    method: "POST",
    url: "/api/projects",
    headers,
    payload: PAYLOAD,
  });
  expect(reply.statusCode).toBe(403);
  expect(calls).toEqual([false, true]);
  expect(database.prepare("SELECT count(*) FROM projects").pluck().get()).toBe(
    0,
  );
});
