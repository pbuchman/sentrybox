import { afterEach, expect, it } from "vitest";
import type { FastifyInstance } from "fastify";
import { createPrivateApp, type PrivateAppOptions } from "../private-app.js";
import { openSessions } from "../auth/sessions.js";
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
const TOKEN = "1".repeat(64);
const PROD_TOKEN = "3".repeat(64);
const OP = "08888888-0000-4000-8000-000000000004";
const OTHER_OP = "08888888-0000-4000-8000-000000000005";
const PAYLOAD = '{"slug":"fixture-app","name":"Fixture App"}';
const PROD_PAYLOAD =
  '{"environment":"prod","slug":"fixture-app","name":"Fixture App"}';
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
const prodHeaders = { ...headers, authorization: `Bearer ${PROD_TOKEN}` };

afterEach(async () => {
  for (const app of apps.splice(0)) await app.close();
  for (const db of databases.splice(0)) db.close();
});

function fixture({
  reservations = [],
  enabled = true,
  worker = false,
  authorizeStaging = (token: string) => token === TOKEN,
  authorizeProd,
}: {
  reservations?: { id: number; slug: string }[];
  enabled?: boolean;
  worker?: boolean;
  authorizeStaging?: (token: string, db: ErrorHubDatabase) => boolean;
  authorizeProd?: (token: string, db: ErrorHubDatabase) => boolean;
} = {}) {
  const database = openDatabase(":memory:");
  databases.push(database);
  migrateDatabase(database);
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
    auth: { mode: "local" as const },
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
            staging: {
              authorize: (token: string) => authorizeStaging(token, database),
              derive: makeReceiptDeriver(Buffer.alloc(32, 2)),
            },
            ...(authorizeProd === undefined
              ? {}
              : {
                  prod: {
                    authorize: (token: string) =>
                      authorizeProd(token, database),
                    derive: makeReceiptDeriver(Buffer.alloc(32, 4)),
                  },
                }),
            configuration: {
              publicOrigin: RECEIVER,
              reservations,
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
  const { app, database } = fixture({
    reservations: [{ id: 1, slug: "existing" }],
  });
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
    payload: { ...names, environment: "staging" },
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

it("issues a production receipt only through the production grant and preserves its scope on retry", async () => {
  const { app, database } = fixture({
    authorizeProd: (token) => token === PROD_TOKEN,
  });
  const post = (
    payload: string | Record<string, string>,
    selected = prodHeaders,
  ) =>
    app.inject({
      method: "POST",
      url: "/api/projects",
      headers: selected,
      payload,
    });
  for (const [payload, selected] of [
    [PROD_PAYLOAD, headers],
    [PAYLOAD, prodHeaders],
    [{ ...names, environment: "staging" }, prodHeaders],
  ] as const) {
    const denied = await post(payload, selected);
    expect(denied.statusCode).toBe(403);
    expect(denied.headers["cache-control"]).toBe("no-store");
  }
  expect(database.prepare("SELECT count(*) FROM projects").pluck().get()).toBe(
    0,
  );

  const first = await post(PROD_PAYLOAD);
  expect(first.statusCode).toBe(201);
  expect(first.headers["cache-control"]).toBe("no-store");
  expect(first.json()).toEqual({
    project: { id: "1", ...names, enabled: true },
    ingest: {
      environment: "prod",
      dsn: expect.stringMatching(
        /^https:\/\/[0-9a-f]{32}@receiver\.example\.test\/1$/u,
      ),
      url: `${RECEIVER}/api/1/envelope/`,
    },
  });
  const retry = await post({ ...names, environment: "prod" });
  expect(retry.statusCode).toBe(200);
  expect(retry.json()).toEqual(first.json());
  expect((await post(PROD_PAYLOAD, headers)).statusCode).toBe(403);
  for (const key of [OP, OTHER_OP]) {
    const conflicting = await post(PAYLOAD, {
      ...headers,
      "idempotency-key": key,
    });
    expect(conflicting.statusCode).toBe(409);
    expect(conflicting.body).not.toContain("dsn");
  }
  expect(database.prepare("SELECT count(*) FROM projects").pluck().get()).toBe(
    1,
  );
  expect(
    database
      .prepare("SELECT count(*) FROM operator_production_projects")
      .pluck()
      .get(),
  ).toBe(0);
});

it("rejects production when only staging credentials are configured", async () => {
  const { app, database } = fixture();
  for (const selected of [headers, prodHeaders]) {
    expect(
      (
        await app.inject({
          method: "POST",
          url: "/api/projects",
          headers: selected,
          payload: PROD_PAYLOAD,
        })
      ).statusCode,
    ).toBe(403);
  }
  expect(database.prepare("SELECT count(*) FROM projects").pluck().get()).toBe(
    0,
  );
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
  [
    "duplicate escaped environment",
    {},
    '{"slug":"fixture-app","environment":"prod","environm\\u0065nt":"staging"}',
    400,
  ],
  [
    "non-string environment",
    {},
    '{"slug":"fixture-app","name":"Fixture App","environment":null}',
    400,
  ],
  [
    "unknown environment",
    {},
    '{"slug":"fixture-app","name":"Fixture App","environment":"production"}',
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

it("only mounts POST on admitted private scope", async () => {
  const { app: disabled } = fixture({ enabled: false });
  const { app: worker, options } = fixture({ worker: true });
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

it.each(["staging", "prod"] as const)(
  "rechecks the %s authority under the same immediate transaction",
  async (environment) => {
    const calls: boolean[] = [];
    const check = (token: string, db: ErrorHubDatabase) => {
      calls.push(db.inTransaction);
      return (
        token === (environment === "staging" ? TOKEN : PROD_TOKEN) &&
        !db.inTransaction
      );
    };
    const { app, database } = fixture({
      ...(environment === "staging"
        ? { authorizeStaging: check }
        : { authorizeProd: check }),
    });
    const reply = await app.inject({
      method: "POST",
      url: "/api/projects",
      headers: environment === "staging" ? headers : prodHeaders,
      payload: { ...names, environment },
    });
    expect(reply.statusCode).toBe(403);
    expect(calls).toEqual([false, true]);
    expect(
      database.prepare("SELECT count(*) FROM projects").pluck().get(),
    ).toBe(0);
  },
);

it("requires a Google session and an independent provisioning grant without echoing either", async () => {
  const { options } = fixture();
  const sessions = openSessions(":memory:", Date.now);
  const app = createPrivateApp({
    ...options,
    auth: {
      mode: "google",
      sessions,
      registry: { verify: () => null, reload: () => {} },
      google: {
        async begin() {
          throw new Error();
        },
        async finish() {
          throw new Error();
        },
      },
    },
  });
  apps.push(app);
  try {
    const cookie = "__Host-sentrybox=" + sessions.issue("issuer", "subject");
    const { csrf } = (
      await app.inject({
        url: "/auth/session",
        headers: { host: HOST, cookie },
      })
    ).json<{ csrf: string }>();
    const authorized = {
      host: HOST,
      origin: ORIGIN,
      cookie,
      "x-csrf-token": csrf,
      "content-type": "application/json",
      "idempotency-key": OP,
      "x-sentrybox-provision-token": TOKEN,
    };
    const post = (values: Record<string, string>) =>
      app.inject({
        method: "POST",
        url: "/api/projects",
        headers: values,
        payload: PAYLOAD,
      });
    expect((await post(headers)).statusCode).toBe(401);
    expect(
      (await post({ ...authorized, authorization: headers.authorization }))
        .statusCode,
    ).toBe(401);
    const denied = await post({
      ...authorized,
      "x-sentrybox-provision-token": PROD_TOKEN,
    });
    expect(denied.statusCode).toBe(403);
    expect(denied.body).not.toContain(PROD_TOKEN);
    expect(denied.body).not.toContain(cookie);
    expect((await post(authorized)).statusCode).toBe(201);
  } finally {
    sessions.close();
  }
});

it.each(["paused", "ready"] as const)(
  "ignores legacy %s control state and leaves it untouched",
  async (state) => {
    const { app, database } = fixture();
    database
      .prepare(
        "INSERT INTO runtime_project_provision_control VALUES (1, ?, ?, ?)",
      )
      .run(state, "9".repeat(64), state === "paused" ? OP : null);
    const control = database.prepare(
      "SELECT * FROM runtime_project_provision_control",
    );
    const before = control.get();
    const catalogue = await app.inject({
      url: "/api/projects",
      headers: { host: HOST },
    });
    expect(catalogue.json()).toEqual({ items: [], canCreate: true });
    const create = () =>
      app.inject({
        method: "POST",
        url: "/api/projects",
        headers,
        payload: PAYLOAD,
      });
    const first = await create();
    expect(first.statusCode).toBe(201);
    const replay = await create();
    expect(replay.statusCode).toBe(200);
    expect(replay.json()).toEqual(first.json());
    expect(control.get()).toEqual(before);
  },
);

it.each([
  { id: 1, slug: "different" },
  { id: 2, slug: "existing" },
])(
  "rechecks configured project identity ($id, $slug) after catalogue read",
  async (reservation) => {
    const { app, database } = fixture({ reservations: [reservation] });
    const catalogue = () =>
      app.inject({ url: "/api/projects", headers: { host: HOST } });
    expect((await catalogue()).json()).toEqual({ items: [], canCreate: true });
    database.exec(
      "INSERT INTO projects VALUES(1,'existing','Old project',1,'now','now')",
    );
    const result = await app.inject({
      method: "POST",
      url: "/api/projects",
      headers,
      payload: PAYLOAD,
    });
    expect(result.statusCode).toBe(503);
    expect((await catalogue()).json()).toEqual({
      items: [
        { id: "1", slug: "existing", name: "Old project", enabled: true },
      ],
      canCreate: false,
    });
  },
);
