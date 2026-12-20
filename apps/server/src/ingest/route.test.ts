import { execFile } from "node:child_process";
import { fileURLToPath } from "node:url";
import { promisify } from "node:util";
import { randomBytes, randomUUID } from "node:crypto";
import { gunzipSync, gzipSync } from "node:zlib";
import { readFileSync } from "node:fs";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { FastifyInstance } from "fastify";
import { MAX_DECOMPRESSED_ENVELOPE_BYTES } from "@sentrybox/protocol";
import { openDatabase, type ErrorHubDatabase } from "../storage/database.js";
import { EventRepository } from "../storage/event-repository.js";
import { IssueRepository } from "../storage/issue-repository.js";
import { migrateDatabase } from "../storage/migrate.js";
import { ProjectRepository } from "../storage/project-repository.js";
import { createPublicApp, type PublicAppOptions } from "../public-app.js";
import { createPrivateApp } from "../private-app.js";
import { ErrorHubMetrics } from "../metrics.js";
import { buildCodeAgentOutboxDraft } from "../webhooks/payload.js";
import {
  createOperationsContext,
  type OperationsContext,
} from "../operations.js";
import {
  DEFAULT_RETENTION_CONFIG,
  MAX_UNMEASURED_EVENT_PHYSICAL_BYTES,
  StorageSafetyState,
  type RetentionConfig,
} from "../retention/storage-budget.js";
import {
  createShadowForwarder,
  type ShadowForwardRequest,
  type ShadowForwarder,
  type ShadowHttpRequest,
} from "./shadow-forwarder.js";

const NODE_FIXTURE = readFileSync(
  new URL(
    "../../../../packages/protocol/test/fixtures/node-event.envelope",
    import.meta.url,
  ),
);
const FIXTURE_EVENT_ID = "11111111111111111111111111111111";
const PUBLIC_KEY = "fixture-public-key";
const PROD_KEY = "prod-public-key";
const OTHER_KEY = "other-public-key";
const RECEIVED_AT = "2026-07-28T12:00:00.000Z";
const ALLOWED_ORIGIN = "https://app.intexuraos.cloud";

const openApplications: FastifyInstance[] = [];
const openDatabases: ErrorHubDatabase[] = [];

afterEach(async () => {
  for (const app of openApplications.splice(0).reverse()) {
    await app.close();
  }
  for (const database of openDatabases.splice(0).reverse()) {
    if (database.open) database.close();
  }
});

describe("public Sentry envelope ingest", () => {
  it("stores an actual Sentry Node 8.55 envelope through the exact write-only path", async () => {
    const fixture = createFixture();

    const response = await postEnvelope(fixture.app, NODE_FIXTURE);

    expect(response.statusCode).toBe(200);
    expect(response.headers["content-type"]).toContain("application/json");
    expect(response.json()).toEqual({ id: FIXTURE_EVENT_ID });
    const stored = fixture.events.getByProjectAndEventId(1, FIXTURE_EVENT_ID);
    expect(stored).toMatchObject({
      projectId: 1,
      eventId: FIXTURE_EVENT_ID,
      release: "fixture-node@1.0.0",
      environment: "fixture",
      service: "fixture-host",
      level: "error",
    });
    expect(stored?.payload.platform).toBe("node");
    expect(fixture.issues.getById(stored?.issueId ?? -1)).toMatchObject({
      occurrenceCount: 1,
    });
    expect(projectSlug(fixture.database, stored?.projectId ?? -1)).toBe(
      "intexuraos-backend",
    );
  });

  it.each([
    ["baseline", "8.55.0"],
    ["current", "10.69.0"],
  ])(
    "stores the %s real Node SDK event (%s)",
    async (flow, version) => {
      const publicKey = randomBytes(16).toString("hex");
      const fixture = createFixture({ environment: "dev", publicKey });
      const address = await fixture.app.listen({ host: "127.0.0.1", port: 0 });
      const helper = fileURLToPath(
        new URL("../../test/e2e/emit-sdk-event.fixture.mjs", import.meta.url),
      );
      const { stdout } = await promisify(execFile)(
        process.execPath,
        [helper, flow, new URL(address).port, publicKey],
        { env: {}, timeout: 15_000 },
      );
      const { eventId, sdk } = JSON.parse(stdout) as {
        eventId: string;
        sdk: { name: string; version: string };
      };
      expect(sdk).toEqual({ name: "sentry.javascript.node", version });
      expect(fixture.events.getByProjectAndEventId(1, eventId)).toMatchObject({
        eventId,
        projectId: 1,
        level: "error",
        environment: "dev",
        service: "sentrybox-acceptance",
        release: "intexuraos-sentrybox-acceptance@1.0.0",
      });
    },
    20_000,
  );

  it("registers only ingest, OPTIONS, and minimal liveness on the public listener", async () => {
    const fixture = createFixture();

    expect(
      await fixture.app.inject({ method: "GET", url: "/api/issues" }),
    ).toMatchObject({ statusCode: 404 });
    expect(
      await fixture.app.inject({ method: "GET", url: "/api/export" }),
    ).toMatchObject({ statusCode: 404 });
    expect(
      await fixture.app.inject({ method: "GET", url: "/metrics" }),
    ).toMatchObject({ statusCode: 404 });
    expect(await fixture.app.inject({ method: "GET", url: "/" })).toMatchObject(
      { statusCode: 404 },
    );
    expect(
      await fixture.app.inject({ method: "GET", url: "/health/live" }),
    ).toMatchObject({ statusCode: 200 });
  });

  it("accepts standard X-Sentry-Auth when sentry_key is absent", async () => {
    const fixture = createFixture();
    const response = await fixture.app.inject({
      method: "POST",
      url: "/api/1/envelope/?sentry_version=7",
      headers: {
        "x-sentry-auth":
          "Sentry sentry_version=7, sentry_client=sentry.javascript.node%2F8.55.0, sentry_key=fixture-public-key",
      },
      payload: NODE_FIXTURE,
    });

    expect(response.statusCode).toBe(200);
    expect(response.json()).toEqual({ id: FIXTURE_EVENT_ID });
  });

  it.each([
    {
      name: "unknown project",
      url: `/api/999/envelope/?sentry_key=${PUBLIC_KEY}`,
    },
    {
      name: "key from a different project",
      url: `/api/1/envelope/?sentry_key=${OTHER_KEY}`,
    },
    {
      name: "non-numeric project",
      url: `/api/project/envelope/?sentry_key=${PUBLIC_KEY}`,
    },
    {
      name: "missing key",
      url: "/api/1/envelope/",
    },
    {
      name: "conflicting query and header keys",
      url: `/api/1/envelope/?sentry_key=${PUBLIC_KEY}`,
      auth: "Sentry sentry_version=7, sentry_key=other-public-key, sentry_client=test",
    },
  ])(
    "rejects $name without persistence or forwarding",
    async ({ url, auth }) => {
      const fixture = createFixture();
      const response = await fixture.app.inject({
        method: "POST",
        url,
        headers: auth === undefined ? {} : { "x-sentry-auth": auth },
        payload: NODE_FIXTURE,
      });

      expectSentryError(response, 400);
      expect(count(fixture.database, "events")).toBe(0);
      expect(count(fixture.database, "webhook_outbox")).toBe(0);
      expect(fixture.forwarded).toEqual([]);
      expect(response.body).not.toContain("999");
      expect(response.body).not.toContain(PUBLIC_KEY);
      expect(response.body).not.toContain(OTHER_KEY);
    },
  );

  it("rejects a valid key for a disabled project before every side effect", async () => {
    const fixture = createFixture({ projectEnabled: false });

    const response = await postEnvelope(fixture.app, NODE_FIXTURE);

    expectSentryError(response, 400);
    expect(count(fixture.database, "events")).toBe(0);
    expect(count(fixture.database, "webhook_outbox")).toBe(0);
    expect(fixture.forwarded).toEqual([]);
  });

  it.each([
    ["staging", "prod"],
    ["prod", "staging"],
  ] as const)(
    "isolates %s from %s through ingest, delivery and regression",
    async (first, second) => {
      const { app, database, events, issues } = createFixture({
        environment: "staging",
        webhookMode: "live",
        prodWebhookLive: true,
      });
      const capture = async (
        environment: string,
        sequence: number,
        release = "v1",
      ) => {
        const id = eventId(sequence);
        const response = await postEnvelopeWithKey(
          app,
          environment === "prod" ? PROD_KEY : PUBLIC_KEY,
          eventEnvelope({
            event_id: id,
            environment,
            release,
            level: "error",
            exception: { values: [{ type: "TypeError", value: "boom" }] },
          }),
        );
        expect(response.statusCode).toBe(200);
        const stored = events.getByProjectAndEventId(1, id)!;
        expect(stored.environment).toBe(environment);
        return stored.issueId;
      };
      const a = await capture(first, 1);
      const b = await capture(second, 2);
      expect(b).not.toBe(a);
      expect(await capture(first, 3, "v2")).toBe(a);
      expect(await capture(second, 2)).toBe(b);
      issues.resolve(a, RECEIVED_AT);
      expect(issues.getById(b)).toMatchObject({
        status: "unresolved",
        generation: 1,
        occurrenceCount: 1,
      });
      expect(await capture(first, 4)).toBe(a);
      expect(
        database
          .prepare(
            "SELECT issue_id, environment, generation, cause, state FROM webhook_outbox ORDER BY id",
          )
          .all(),
      ).toEqual([
        {
          issue_id: a,
          environment: first,
          generation: 1,
          cause: "created",
          state: "pending",
        },
        {
          issue_id: b,
          environment: second,
          generation: 1,
          cause: "created",
          state: "pending",
        },
        {
          issue_id: a,
          environment: first,
          generation: 2,
          cause: "regressed",
          state: "pending",
        },
      ]);
      issues.resolve(b, RECEIVED_AT);
      issues.reopen(b, RECEIVED_AT);
      issues.delete(b);
      expect(issues.getById(a)).toMatchObject({
        status: "unresolved",
        generation: 2,
        occurrenceCount: 3,
        fingerprintVersion: 2,
      });
      expect(events.countByIssue(a)).toBe(3);
      expect(count(database, "webhook_outbox")).toBe(2);
    },
  );

  it("rejects an event environment not bound to the verified key before every side effect", async () => {
    const fixture = createFixture({
      forwardingMode: "shadow",
      forwardingSecretRef: "LEGACY_FIXTURE_DSN",
    });
    const envelope = eventEnvelope({
      event_id: eventId(2),
      environment: "prod",
      level: "error",
      message: "wrong environment",
    });

    const response = await postEnvelope(fixture.app, envelope);

    expectSentryError(response, 400);
    expect(count(fixture.database, "events")).toBe(0);
    expect(count(fixture.database, "webhook_outbox")).toBe(0);
    expect(fixture.forwarded).toEqual([]);
  });

  it("accepts a dev event then rejects prod metadata on the same dev key without new side effects", async () => {
    const fixture = createFixture({
      environment: "dev",
      forwardingMode: "shadow",
      forwardingSecretRef: "LEGACY_SENTRY_DSN_BACKEND_DEV",
    });
    const accepted = eventEnvelope({
      event_id: eventId(201),
      environment: "dev",
      level: "error",
      message: "accepted dev event",
    });
    const rejected = eventEnvelope({
      event_id: eventId(202),
      environment: "prod",
      level: "error",
      message: "rejected cross-environment event",
    });

    expect((await postEnvelope(fixture.app, accepted)).statusCode).toBe(200);
    expect(count(fixture.database, "events")).toBe(1);
    expect(count(fixture.database, "webhook_outbox")).toBe(1);
    expect(fixture.forwarded).toHaveLength(1);

    expectSentryError(await postEnvelope(fixture.app, rejected), 400);
    expect(count(fixture.database, "events")).toBe(1);
    expect(count(fixture.database, "webhook_outbox")).toBe(1);
    expect(fixture.forwarded).toHaveLength(1);
  });

  it("validates every event environment before persisting any item from a multi-event envelope", async () => {
    const fixture = createFixture({
      forwardingMode: "shadow",
      forwardingSecretRef: "LEGACY_FIXTURE_DSN",
    });
    const envelope = envelopeWithItems(eventId(3), [
      {
        type: "event",
        payload: {
          event_id: eventId(3),
          environment: "fixture",
          level: "error",
          message: "valid first item",
        },
      },
      {
        type: "event",
        payload: {
          event_id: eventId(4),
          environment: "prod",
          level: "fatal",
          message: "invalid second item",
        },
      },
    ]);

    const response = await postEnvelope(fixture.app, envelope);

    expectSentryError(response, 400);
    expect(count(fixture.database, "events")).toBe(0);
    expect(count(fixture.database, "webhook_outbox")).toBe(0);
    expect(fixture.forwarded).toEqual([]);
  });

  it("reserves bounded physical growth for every admitted event in one envelope", async () => {
    const growth = MAX_UNMEASURED_EVENT_PHYSICAL_BYTES;
    const fixture = createFixture({
      retentionConfig: {
        eventAgeMs: 1_000,
        deliveryTtlMs: 1_000,
        logicalHighBytes: growth,
        logicalTargetBytes: growth - 1,
        physicalCriticalBytes: 3 * growth + 1,
        physicalTotalBytes: 3 * growth + 1 + 256 * 1024 ** 2,
        minimumFreeBytes: 1,
        batchSize: 1,
        incrementalVacuumPages: 1,
      },
    });
    const envelope = envelopeWithItems(null, [
      {
        type: "event",
        payload: {
          event_id: eventId(5),
          environment: "fixture",
          level: "error",
          message: "first bounded event",
        },
      },
      {
        type: "event",
        payload: {
          event_id: eventId(6),
          environment: "fixture",
          level: "error",
          message: "second bounded event",
        },
      },
    ]);

    const response = await postEnvelope(fixture.app, envelope);

    expect(response.statusCode).toBe(200);
    expect(count(fixture.database, "events")).toBe(2);
    expect(
      fixture.operations.storageSafety.snapshot().unmeasuredIngestBytes,
    ).toBe(2 * growth);
  });

  it("rolls back every event, transition, and counter when a later write fails", async () => {
    const fixture = createFixture();
    const repeated = {
      environment: "fixture",
      level: "error",
      message: "Queue stalled",
    };
    const initialId = eventId(330);
    const regressionId = eventId(331);
    const creationId = eventId(332);
    expect(
      (
        await postEnvelope(
          fixture.app,
          eventEnvelope({ ...repeated, event_id: initialId }),
        )
      ).statusCode,
    ).toBe(200);
    const issueId = fixture.events.getByProjectAndEventId(
      1,
      initialId,
    )!.issueId;
    fixture.issues.resolve(issueId, RECEIVED_AT);
    const resolved = fixture.issues.getById(issueId);
    const initialFacets = fixture.issues.listFacets(issueId);
    const metrics = () =>
      fixture.metrics.render({
        database: fixture.database,
        storage: fixture.operations.storageSafety,
      });
    const reservedBytes = () =>
      fixture.operations.storageSafety.snapshot().unmeasuredIngestBytes;

    const envelope = envelopeWithItems(null, [
      { type: "event", payload: { ...repeated, event_id: regressionId } },
      { type: "transaction", payload: {} },
      {
        type: "event",
        payload: {
          ...repeated,
          message: "Cache unreachable",
          event_id: creationId,
        },
      },
    ]);
    fixture.database.exec(`
      CREATE TRIGGER fail_second_occurrence BEFORE INSERT ON events
      WHEN NEW.event_id = '${creationId}'
      BEGIN SELECT RAISE(ABORT, 'synthetic write failure'); END;
    `);

    const failed = await postEnvelope(fixture.app, envelope);

    expectSentryError(failed, 503);
    expect(failed.headers["retry-after"]).toBe("60");
    expect(count(fixture.database, "events")).toBe(1);
    expect(count(fixture.database, "issues")).toBe(1);
    expect(count(fixture.database, "webhook_outbox")).toBe(1);
    expect(fixture.issues.getById(issueId)).toEqual(resolved);
    expect(fixture.issues.listFacets(issueId)).toEqual(initialFacets);
    expect(reservedBytes()).toBe(MAX_UNMEASURED_EVENT_PHYSICAL_BYTES);
    expect(metrics()).toContain(
      'sentrybox_ingest_events_total{outcome="accepted"} 1\n',
    );
    expect(metrics()).toContain(
      'sentrybox_ingest_events_total{outcome="discarded"} 0\n',
    );
    expect(metrics()).toContain(
      'sentrybox_grouping_total{outcome="regressed"} 0\n',
    );

    fixture.database.exec("DROP TRIGGER fail_second_occurrence");
    const retry = await postEnvelope(fixture.app, envelope);

    expect(retry.statusCode).toBe(200);
    expect(count(fixture.database, "events")).toBe(3);
    expect(count(fixture.database, "issues")).toBe(2);
    expect(fixture.issues.getById(issueId)).toMatchObject({
      status: "unresolved",
      generation: 2,
      occurrenceCount: 2,
    });
    expect(
      fixture.events.getByProjectAndEventId(1, regressionId)?.issueId,
    ).toBe(issueId);
    expect(fixture.events.getByProjectAndEventId(1, creationId)).not.toBeNull();
    expect(
      fixture.database
        .prepare("SELECT event_id, cause FROM webhook_outbox ORDER BY id")
        .all(),
    ).toEqual([
      { event_id: initialId, cause: "created" },
      { event_id: regressionId, cause: "regressed" },
      { event_id: creationId, cause: "created" },
    ]);
    expect(reservedBytes()).toBe(3 * MAX_UNMEASURED_EVENT_PHYSICAL_BYTES);
    expect(metrics()).toContain(
      'sentrybox_ingest_events_total{outcome="accepted"} 3\n',
    );
    expect(metrics()).toContain(
      'sentrybox_ingest_events_total{outcome="discarded"} 1\n',
    );
    expect(metrics()).toContain(
      'sentrybox_grouping_total{outcome="created"} 2\n',
    );
    expect(metrics()).toContain(
      'sentrybox_grouping_total{outcome="regressed"} 1\n',
    );
    expect(metrics()).toContain(
      'sentrybox_grouping_total{outcome="duplicate"} 0\n',
    );
  });

  it("allows only exact configured browser origins and emits complete preflight headers", async () => {
    const fixture = createFixture();
    const allowed = await postEnvelope(fixture.app, NODE_FIXTURE, {
      origin: ALLOWED_ORIGIN,
    });
    const preflight = await fixture.app.inject({
      method: "OPTIONS",
      url: `/api/1/envelope/?sentry_version=7&sentry_key=${PUBLIC_KEY}`,
      headers: {
        origin: ALLOWED_ORIGIN,
        "access-control-request-method": "POST",
        "access-control-request-headers":
          "content-type,content-encoding,x-sentry-auth",
      },
    });

    expect(allowed.statusCode).toBe(200);
    expect(allowed.headers["access-control-allow-origin"]).toBe(ALLOWED_ORIGIN);
    expect(allowed.headers.vary).toContain("Origin");
    expect(preflight.statusCode).toBe(204);
    expect(preflight.headers["access-control-allow-origin"]).toBe(
      ALLOWED_ORIGIN,
    );
    expect(preflight.headers["access-control-allow-methods"]).toBe(
      "POST, OPTIONS",
    );
    expect(preflight.headers["access-control-allow-headers"]).toBe(
      "Content-Type, Content-Encoding, X-Sentry-Auth",
    );
  });

  it("rejects a lookalike browser origin before storage or forwarding", async () => {
    const fixture = createFixture();

    const response = await postEnvelope(fixture.app, NODE_FIXTURE, {
      origin: `${ALLOWED_ORIGIN}.attacker.example`,
    });

    expectSentryError(response, 400);
    expect(response.headers["access-control-allow-origin"]).toBeUndefined();
    expect(count(fixture.database, "events")).toBe(0);
    expect(fixture.forwarded).toEqual([]);
  });

  it("decompresses gzip envelopes before protocol parsing", async () => {
    const fixture = createFixture();

    const response = await postEnvelope(fixture.app, gzipSync(NODE_FIXTURE), {
      "content-encoding": "gzip",
    });

    expect(response.statusCode).toBe(200);
    expect(response.json()).toEqual({ id: FIXTURE_EVENT_ID });
    expect(
      fixture.events.getByProjectAndEventId(1, FIXTURE_EVENT_ID),
    ).not.toBeNull();
  });

  it.each([
    ["warning", true, "warn"],
    ["warn", true, "warn"],
    ["error", true, "error"],
    ["fatal", true, "fatal"],
    ["trace", false, null],
    ["debug", false, null],
    ["info", false, null],
    ["notice", false, null],
  ] as const)(
    "acknowledges level %s and persists it only when admitted",
    async (level, persisted, canonicalLevel) => {
      const fixture = createFixture();
      const id = eventId(level.length + (persisted ? 20 : 40));

      const response = await postEnvelope(
        fixture.app,
        eventEnvelope({
          event_id: id,
          environment: "fixture",
          level,
          message: `level ${level}`,
        }),
      );

      expect(response.statusCode).toBe(200);
      const stored = fixture.events.getByProjectAndEventId(1, id);
      if (persisted) {
        expect(stored?.level).toBe(canonicalLevel);
      } else {
        expect(stored).toBeNull();
        expect(count(fixture.database, "webhook_outbox")).toBe(0);
      }
    },
  );

  it("canonicalizes a missing level with a non-empty exception to error", async () => {
    const fixture = createFixture();
    const id = eventId(50);
    const response = await postEnvelope(
      fixture.app,
      eventEnvelope({
        event_id: id,
        environment: "fixture",
        exception: { values: [{ type: "TypeError", value: "boom" }] },
      }),
    );

    expect(response.statusCode).toBe(200);
    expect(fixture.events.getByProjectAndEventId(1, id)?.level).toBe("error");
  });

  it("acknowledges unsupported and unknown items without persistence or retry pressure", async () => {
    const fixture = createFixture();
    const id = eventId(60);
    const envelope = envelopeWithItems(
      id,
      [
        "transaction",
        "span",
        "session",
        "sessions",
        "client_report",
        "unknown_item",
      ].map((type) => ({ type, payload: { discarded: true } })),
    );

    const response = await postEnvelope(fixture.app, envelope);

    expect(response.statusCode).toBe(200);
    expect(response.json()).toEqual({ id });
    expect(count(fixture.database, "events")).toBe(0);
    expect(count(fixture.database, "webhook_outbox")).toBe(0);
  });

  it.each([
    { type: "attachment", contentType: "application/octet-stream" },
    { type: "profile_chunk", contentType: "application/octet-stream" },
  ])(
    "rejects binary $type items at the boundary without storing any preceding event",
    async ({ type, contentType }) => {
      const fixture = createFixture();
      const id = eventId(type.length + 90);
      const event = Buffer.from(
        JSON.stringify({
          event_id: id,
          environment: "fixture",
          level: "error",
          message: "must roll back before binary item",
        }),
      );
      const binary = Buffer.from([0, 1, 2, 3]);
      const envelope = Buffer.concat([
        Buffer.from(`${JSON.stringify({ event_id: id })}\n`),
        Buffer.from(
          `${JSON.stringify({ type: "event", length: event.length })}\n`,
        ),
        event,
        Buffer.from("\n"),
        Buffer.from(
          `${JSON.stringify({
            type,
            length: binary.length,
            content_type: contentType,
          })}\n`,
        ),
        binary,
      ]);

      const response = await postEnvelope(fixture.app, envelope);

      expectSentryError(response, 400);
      expect(count(fixture.database, "events")).toBe(0);
      expect(count(fixture.database, "webhook_outbox")).toBe(0);
    },
  );

  it("keeps retries with the same event ID idempotent", async () => {
    const fixture = createFixture();
    const id = eventId(70);
    const envelope = eventEnvelope({
      event_id: id,
      environment: "fixture",
      release: "release-1",
      server_name: "api",
      level: "error",
      message: "same retry",
    });

    expect((await postEnvelope(fixture.app, envelope)).statusCode).toBe(200);
    expect((await postEnvelope(fixture.app, envelope)).statusCode).toBe(200);

    const stored = fixture.events.getByProjectAndEventId(1, id);
    expect(stored).not.toBeNull();
    expect(fixture.issues.getById(stored?.issueId ?? -1)).toMatchObject({
      occurrenceCount: 1,
    });
    expect(count(fixture.database, "events")).toBe(1);
    expect(count(fixture.database, "webhook_outbox")).toBe(1);
  });

  it.each([
    {
      url: "https://demo-user:demo-password@service.test/orders?%74oken=query-private&page=2#request-fragment-private",
      safeUrl: "https://service.test/orders?page=2",
    },
    {
      url: "https://demo-user:demo-password@[broken?token=query-private&page=2#request-fragment-private",
      safeUrl: undefined,
    },
  ])(
    "keeps sensitive names and URL data out of storage, detail and downloads for $url",
    async ({ url, safeUrl }) => {
      const fixture = createFixture();
      const privateOrigin = new URL("https://hub.test");
      const privateApp = createPrivateApp({
        auth: { mode: "local" },
        database: fixture.database,
        operations: fixture.operations,
        privateOrigin,
        organizationSlug: "example",
        allowedHosts: [privateOrigin.host],
        allowedOrigins: [privateOrigin.origin],
        publicIngestHosts: ["ingest.test"],
      });
      openApplications.push(privateApp);
      const id = eventId(345);
      const ingest = await postEnvelope(
        fixture.app,
        eventEnvelope({
          event_id: id,
          environment: "fixture",
          level: "error",
          tags: {
            "test-person@example.test": "private-tag-value",
            service: "worker",
          },
          contexts: { request: { method: "GET", url } },
          exception: {
            values: [
              {
                type: "ExampleError",
                stacktrace: {
                  frames: [
                    {
                      filename:
                        "https://demo-user:demo-password@source.test/src/worker.ts?token=frame-private#frame-fragment-private",
                    },
                    {
                      filename: "./src/ordinary.ts",
                      abs_path:
                        "http://demo-user:demo-password@[broken?token=frame-private",
                    },
                  ],
                },
              },
            ],
          },
        }),
      );
      expect(ingest.statusCode).toBe(200);
      const event = fixture.events.getByProjectAndEventId(1, id)!;
      const stored = fixture.database
        .prepare("SELECT payload_gzip FROM events WHERE id = ?")
        .get(event.rowId) as { payload_gzip: Buffer };
      expect(
        fixture.database
          .prepare(
            "SELECT tag_key, tag_value FROM event_tags WHERE event_row_id = ?",
          )
          .all(event.rowId),
      ).toEqual([{ tag_key: "service", tag_value: "worker" }]);
      const get = async (url: string) => {
        const response = await privateApp.inject({
          method: "GET",
          url,
          headers: { host: privateOrigin.host },
        });
        expect(response.statusCode).toBe(200);
        return response;
      };
      const detail = await get(`/api/events/${event.rowId}`);
      const download = await get(`/api/events/${event.rowId}/download`);
      const issueDownload = await get(`/api/issues/${event.issueId}/download`);
      const filteredExport = await get("/api/export?environment=fixture");

      for (const payload of [
        JSON.parse(gunzipSync(stored.payload_gzip).toString()),
        detail.json<{ normalized: unknown }>().normalized,
        download.json(),
        JSON.parse(gunzipSync(issueDownload.rawPayload).toString()),
        JSON.parse(gunzipSync(filteredExport.rawPayload).toString()),
      ]) {
        expect(payload).toMatchObject({
          id,
          tags: { service: "worker" },
          payload: { contexts: { request: { method: "GET" } } },
          exception: {
            frames: [
              { filename: "https://source.test/src/worker.ts" },
              { filename: "./src/ordinary.ts" },
            ],
          },
        });
        expect(payload.payload.contexts.request.url).toBe(safeUrl);
        const serialized = JSON.stringify(payload);
        for (const marker of [
          "test-person@example.test",
          "private-tag-value",
          "demo-user",
          "demo-password",
          "query-private",
          "request-fragment-private",
          "frame-private",
          "frame-fragment-private",
          "[broken",
        ]) {
          expect(serialized).not.toContain(marker);
        }
      }
    },
  );

  it("separates unrelated structured messages and deduplicates retries", async () => {
    const fixture = createFixture();
    const messages = [
      { formatted: "job 101 failed" },
      { formatted: "Queue stalled" },
      { formatted: "job 202 failed" },
      "job 303 failed",
    ];
    const envelopes = messages.map((message, index) =>
      eventEnvelope({
        event_id: eventId(300 + index),
        environment: "fixture",
        level: "error",
        logger: "worker",
        server_name: "api",
        message,
      }),
    );

    for (const envelope of [...envelopes, envelopes[0]!]) {
      expect((await postEnvelope(fixture.app, envelope)).statusCode).toBe(200);
    }

    const issueIds = messages.map(
      (_, index) =>
        fixture.events.getByProjectAndEventId(1, eventId(300 + index))?.issueId,
    );
    expect(issueIds[0]).toBeDefined();
    expect(issueIds[1]).not.toBe(issueIds[0]);
    expect(issueIds.slice(2)).toEqual([issueIds[0], issueIds[0]]);
    expect(fixture.issues.getById(issueIds[0]!)).toMatchObject({
      fingerprintVersion: 2,
      occurrenceCount: 3,
    });
    expect(count(fixture.database, "events")).toBe(4);
    expect(count(fixture.database, "webhook_outbox")).toBe(2);
  });

  it.each(["disabled", "live"] as const)(
    "stores useful creation and regression titles through the %s webhook builder",
    async (webhookMode) => {
      const fixture = createFixture({ webhookMode });
      const examples = [
        {
          input: {
            exception: {
              values: [
                { stacktrace: { frames: [{ filename: "src/worker.ts" }] } },
              ],
            },
          },
          title: "Exception without a type or message",
        },
        {
          input: {
            title: " ",
            level: "error",
            message: { formatted: "Queue stalled" },
          },
          title: "Queue stalled",
        },
      ];

      for (const [index, example] of examples.entries()) {
        const event = {
          ...example.input,
          environment: "fixture",
          fingerprint: [`title-example-${index}`],
        };
        const createdId = eventId(320 + index * 2);
        const regressedId = eventId(321 + index * 2);
        expect(
          (
            await postEnvelope(
              fixture.app,
              eventEnvelope({ ...event, event_id: createdId }),
            )
          ).statusCode,
        ).toBe(200);
        const created = fixture.events.getByProjectAndEventId(1, createdId);
        expect(created?.title).toBe(example.title);
        expect(
          fixture.issues.resolve(created!.issueId, RECEIVED_AT),
        ).toMatchObject({ status: "resolved" });
        expect(
          (
            await postEnvelope(
              fixture.app,
              eventEnvelope({ ...event, event_id: regressedId }),
            )
          ).statusCode,
        ).toBe(200);

        expect(fixture.issues.getById(created!.issueId)).toMatchObject({
          title: example.title,
          status: "unresolved",
          generation: 2,
        });
        const deliveries = fixture.database
          .prepare(
            "SELECT cause, state, body FROM webhook_outbox WHERE issue_id = ? ORDER BY id",
          )
          .all(created!.issueId) as {
          cause: string;
          state: string;
          body: Buffer;
        }[];
        expect(deliveries.map(({ cause }) => cause)).toEqual([
          "created",
          "regressed",
        ]);
        for (const { state, body } of deliveries) {
          expect(state).toBe(webhookMode === "live" ? "pending" : "suppressed");
          expect(JSON.parse(body.toString())).toMatchObject({
            data: {
              event: { title: example.title, issue: { title: example.title } },
            },
          });
        }
      }
    },
  );

  it("returns a bounded Sentry 400 surface for malformed envelopes and event IDs", async () => {
    const fixture = createFixture();
    const malformed = await postEnvelope(fixture.app, Buffer.from("{bad"));
    const mismatched = await postEnvelope(
      fixture.app,
      envelopeWithItems(eventId(80), [
        {
          type: "event",
          payload: {
            event_id: eventId(81),
            environment: "fixture",
            level: "error",
            message: "mismatch",
          },
        },
      ]),
    );

    expectSentryError(malformed, 400);
    expectSentryError(mismatched, 400);
    expect(malformed.body.length).toBeLessThan(1_024);
    expect(mismatched.body.length).toBeLessThan(1_024);
    expect(count(fixture.database, "events")).toBe(0);
  });

  it.each([
    ["empty envelope ID", "", eventId(82)],
    ["empty payload ID", eventId(82), ""],
    ["short envelope ID", "abc", "abc"],
    ["non-hex payload ID", "g".repeat(32), "g".repeat(32)],
    ["oversized envelope ID", "a".repeat(33), "a".repeat(33)],
    ["mismatched valid IDs", eventId(82), eventId(83)],
  ])(
    "rejects %s before every side effect",
    async (_name, envelopeId, payloadId) => {
      const fixture = createFixture({
        forwardingMode: "shadow",
        forwardingSecretRef: "LEGACY_FIXTURE_DSN",
      });
      const response = await postEnvelope(
        fixture.app,
        envelopeWithItems(envelopeId, [
          {
            type: "event",
            payload: {
              event_id: payloadId,
              environment: "fixture",
              level: "error",
              message: "invalid event id",
            },
          },
        ]),
      );

      expectSentryError(response, 400);
      expect(count(fixture.database, "events")).toBe(0);
      expect(count(fixture.database, "webhook_outbox")).toBe(0);
      expect(fixture.forwarded).toEqual([]);
    },
  );

  it("canonicalizes valid uppercase event IDs before equality and persistence", async () => {
    const fixture = createFixture();
    const lowercase = "abcdef0123456789abcdef0123456789";
    const response = await postEnvelope(
      fixture.app,
      envelopeWithItems(lowercase.toUpperCase(), [
        {
          type: "event",
          payload: {
            event_id: lowercase,
            environment: "fixture",
            level: "error",
            message: "canonical id",
          },
        },
      ]),
    );

    expect(response.statusCode).toBe(200);
    expect(response.json()).toEqual({ id: lowercase });
    expect(fixture.events.getByProjectAndEventId(1, lowercase)).not.toBeNull();
  });

  it("returns Sentry 413 for identity and gzip bodies above the decompressed limit", async () => {
    const fixture = createFixture();
    const identity = await postEnvelope(
      fixture.app,
      Buffer.alloc(MAX_DECOMPRESSED_ENVELOPE_BYTES + 1, 0x61),
    );
    const gzip = await postEnvelope(
      fixture.app,
      gzipSync(Buffer.alloc(MAX_DECOMPRESSED_ENVELOPE_BYTES + 1, 0x61)),
      { "content-encoding": "gzip" },
    );

    expectSentryError(identity, 413);
    expectSentryError(gzip, 413);
    expect(count(fixture.database, "events")).toBe(0);
  });

  it("allows bounded gzip framing overhead while retaining the exact decompressed cap", async () => {
    const itemHeader = Buffer.from(
      `${JSON.stringify({ type: "unknown_item", length: 1_048_480 })}\n`,
    );
    const envelope = Buffer.concat([
      Buffer.from("{}\n"),
      itemHeader,
      randomBytes(1_048_480),
    ]);
    const compressed = gzipSync(envelope, { level: 0 });
    expect(envelope.byteLength).toBeLessThanOrEqual(
      MAX_DECOMPRESSED_ENVELOPE_BYTES,
    );
    expect(compressed.byteLength).toBeGreaterThan(
      MAX_DECOMPRESSED_ENVELOPE_BYTES,
    );

    const fixture = createFixture();
    const response = await postEnvelope(fixture.app, compressed, {
      "content-encoding": "gzip",
    });

    expect(response.statusCode).toBe(200);
    expect(response.json()).toEqual({ id: "" });
  });

  it("never reflects an unsupported Content-Encoding value", async () => {
    const supplied = "attacker-controlled-encoding-with-private-data";
    const fixture = createFixture();
    const response = await postEnvelope(fixture.app, NODE_FIXTURE, {
      "content-encoding": supplied,
    });

    expectSentryError(response, 400);
    expect(response.headers["x-sentry-error"]).toBe(
      "Unsupported Content-Encoding.",
    );
    expect(response.body).not.toContain(supplied);
  });

  it("returns 429 with Retry-After when either source or project budget is exhausted", async () => {
    const sourceFixture = createFixture({
      limits: { sourceRateLimit: 1, projectRateLimit: 10 },
    });
    expect(
      (await postEnvelope(sourceFixture.app, NODE_FIXTURE)).statusCode,
    ).toBe(200);
    const sourceLimited = await postEnvelope(sourceFixture.app, NODE_FIXTURE);
    expectSentryError(sourceLimited, 429);
    expect(sourceLimited.headers["retry-after"]).toBe("60");

    const projectFixture = createFixture({
      limits: { sourceRateLimit: 10, projectRateLimit: 1 },
    });
    expect(
      (await postEnvelope(projectFixture.app, NODE_FIXTURE)).statusCode,
    ).toBe(200);
    const projectLimited = await postEnvelope(projectFixture.app, NODE_FIXTURE);
    expectSentryError(projectLimited, 429);
    expect(projectLimited.headers["retry-after"]).toBe("60");
  });

  it("bounds concurrent decompression and parsing work", async () => {
    const fixture = createFixture({
      limits: {
        sourceRateLimit: 10,
        projectRateLimit: 10,
        maxConcurrentParses: 1,
      },
    });
    const secondEnvelope = eventEnvelope({
      event_id: eventId(88),
      environment: "fixture",
      level: "error",
      message: "concurrent envelope",
    });

    const [first, second] = await Promise.all([
      postEnvelope(fixture.app, gzipSync(NODE_FIXTURE), {
        "content-encoding": "gzip",
      }),
      postEnvelope(fixture.app, gzipSync(secondEnvelope), {
        "content-encoding": "gzip",
      }),
    ]);

    expect([first.statusCode, second.statusCode].sort()).toEqual([200, 429]);
    const limited = first.statusCode === 429 ? first : second;
    expect(limited.headers["x-sentry-error"]).toBe(
      "Concurrent ingest limit exceeded.",
    );
    expect(limited.headers["retry-after"]).toBe("60");
  });

  it("does not let an invalid key consume the verified project's rate budget", async () => {
    const fixture = createFixture({
      limits: { sourceRateLimit: 10, projectRateLimit: 1 },
    });
    const rejected = await fixture.app.inject({
      method: "POST",
      url: `/api/1/envelope/?sentry_key=${OTHER_KEY}`,
      payload: NODE_FIXTURE,
    });

    expectSentryError(rejected, 400);
    expect((await postEnvelope(fixture.app, NODE_FIXTURE)).statusCode).toBe(
      200,
    );
  });

  it.each([
    {
      name: "wrong environment",
      invalidKey: PUBLIC_KEY,
      invalidOrigin: undefined,
      invalidBody: eventEnvelope({
        event_id: eventId(84),
        environment: "prod",
        level: "error",
        message: "wrong environment",
      }),
      validKey: PROD_KEY,
      validEnvironment: "prod",
    },
    {
      name: "disallowed origin",
      invalidKey: PROD_KEY,
      invalidOrigin: "https://attacker.example",
      invalidBody: eventEnvelope({
        event_id: eventId(85),
        environment: "prod",
        level: "error",
        message: "origin",
      }),
      validKey: PUBLIC_KEY,
      validEnvironment: "fixture",
    },
    {
      name: "malformed envelope",
      invalidKey: PUBLIC_KEY,
      invalidOrigin: undefined,
      invalidBody: Buffer.from("{malformed"),
      validKey: PROD_KEY,
      validEnvironment: "prod",
    },
    {
      name: "binary envelope item",
      invalidKey: PROD_KEY,
      invalidOrigin: undefined,
      invalidBody: binaryEnvelope(eventId(86), "prod"),
      validKey: PUBLIC_KEY,
      validEnvironment: "fixture",
    },
  ])(
    "does not charge the shared project budget for $name",
    async ({
      invalidKey,
      invalidOrigin,
      invalidBody,
      validKey,
      validEnvironment,
    }) => {
      const fixture = createFixture({
        limits: {
          globalRateLimit: 20,
          sourceRateLimit: 20,
          projectRateLimit: 1,
        },
      });
      const rejected = await postEnvelopeWithKey(
        fixture.app,
        invalidKey,
        invalidBody,
        invalidOrigin === undefined ? {} : { origin: invalidOrigin },
      );
      expectSentryError(rejected, 400);

      const acceptedId = eventId(validEnvironment === "prod" ? 87 : 88);
      const accepted = await postEnvelopeWithKey(
        fixture.app,
        validKey,
        eventEnvelope({
          event_id: acceptedId,
          environment: validEnvironment,
          level: "error",
          message: "valid after rejected request",
        }),
      );
      expect(accepted.statusCode).toBe(200);
      expect(
        fixture.events.getByProjectAndEventId(1, acceptedId),
      ).not.toBeNull();
    },
  );

  it("bounds OPTIONS and rejects a limited source before parsing an oversized body", async () => {
    const fixture = createFixture({
      limits: { globalRateLimit: 10, sourceRateLimit: 1, projectRateLimit: 10 },
    });
    const url = `/api/1/envelope/?sentry_key=${PUBLIC_KEY}`;
    const preflight = await fixture.app.inject({ method: "OPTIONS", url });
    expect(preflight.statusCode).toBe(204);

    const rejectedPreflight = await fixture.app.inject({
      method: "OPTIONS",
      url,
    });
    expectSentryError(rejectedPreflight, 429);
    expect(
      fixture.metrics.render({
        database: fixture.database,
        storage: fixture.operations.storageSafety,
      }),
    ).toContain('sentrybox_ingest_http_responses_total{status="429"} 1');

    const oversized = await fixture.app.inject({
      method: "POST",
      url,
      payload: Buffer.alloc(MAX_DECOMPRESSED_ENVELOPE_BYTES + 100_000),
    });
    expectSentryError(oversized, 429);
    expect(
      fixture.metrics.render({
        database: fixture.database,
        storage: fixture.operations.storageSafety,
      }),
    ).toContain('sentrybox_ingest_http_responses_total{status="429"} 2');
  });

  it("applies the global admission budget across distinct proxy sources", async () => {
    const fixture = createFixture({
      limits: { globalRateLimit: 1, sourceRateLimit: 10, projectRateLimit: 10 },
    });
    const url = `/api/1/envelope/?sentry_key=${PUBLIC_KEY}`;
    const first = await fixture.app.inject({
      method: "OPTIONS",
      url,
      headers: { "x-forwarded-for": "198.51.100.10" },
    });
    const second = await fixture.app.inject({
      method: "OPTIONS",
      url,
      headers: { "x-forwarded-for": "198.51.100.11" },
    });

    expect(first.statusCode).toBe(204);
    expectSentryError(second, 429);
  });

  it("keeps source budgets independent behind the trusted loopback proxy", async () => {
    const fixture = createFixture({
      limits: { sourceRateLimit: 1, projectRateLimit: 10 },
    });
    const first = await postEnvelope(fixture.app, NODE_FIXTURE, {
      "x-forwarded-for": "198.51.100.10",
    });
    const second = await postEnvelope(
      fixture.app,
      eventEnvelope({
        event_id: eventId(89),
        environment: "fixture",
        level: "error",
        message: "second source",
      }),
      { "x-forwarded-for": "198.51.100.11" },
    );

    expect(first.statusCode).toBe(200);
    expect(second.statusCode).toBe(200);
  });

  it("acknowledges an unsupported-only envelope without an event ID", async () => {
    const fixture = createFixture();
    const payload = Buffer.from('{"reason":"network_error"}');
    const envelope = Buffer.concat([
      Buffer.from("{}\n"),
      Buffer.from(
        `${JSON.stringify({ type: "client_report", length: payload.length })}\n`,
      ),
      payload,
    ]);

    const response = await postEnvelope(fixture.app, envelope);

    expect(response.statusCode).toBe(200);
    expect(response.json()).toEqual({ id: "" });
    expect(count(fixture.database, "events")).toBe(0);
    expect(count(fixture.database, "webhook_outbox")).toBe(0);
  });

  it("records accepted, unsupported discard, rejected, parse, and grouping outcomes with fixed labels", async () => {
    const fixture = createFixture();
    await postEnvelope(fixture.app, NODE_FIXTURE);
    const unsupportedPayload = Buffer.from('{"reason":"network_error"}');
    await postEnvelope(
      fixture.app,
      Buffer.concat([
        Buffer.from("{}\n"),
        Buffer.from(
          `${JSON.stringify({ type: "client_report", length: unsupportedPayload.length })}\n`,
        ),
        unsupportedPayload,
      ]),
    );
    await fixture.app.inject({
      method: "POST",
      url: "/api/999/envelope/?sentry_key=wrong",
      payload: NODE_FIXTURE,
    });
    const storage = new StorageSafetyState(DEFAULT_RETENTION_CONFIG);
    storage.observeUsage(
      {
        databaseBytes: 0,
        walBytes: 0,
        shmBytes: 0,
        temporaryBytes: 0,
        dataDirectoryOtherBytes: 0,
        totalBytes: 0,
        freeBytes: 1024 ** 3,
      },
      0,
      null,
    );
    const rendered = fixture.metrics.render({
      database: fixture.database,
      storage,
    });

    expect(rendered).toContain(
      'sentrybox_ingest_events_total{outcome="accepted"} 1',
    );
    expect(rendered).toContain(
      'sentrybox_ingest_events_total{outcome="discarded"} 1',
    );
    expect(rendered).toContain(
      'sentrybox_ingest_events_total{outcome="rejected"} 1',
    );
    expect(rendered).toContain('sentrybox_grouping_total{outcome="created"} 1');
    expect(rendered).toContain("sentrybox_parse_duration_seconds_count 2");
  });

  it("returns 503 only when storage safety marks ingest unavailable", async () => {
    const fixture = createFixture({ storageCritical: true });

    const response = await postEnvelope(fixture.app, NODE_FIXTURE);

    expectSentryError(response, 503);
    expect(response.headers["retry-after"]).toBe("60");
    expect(count(fixture.database, "events")).toBe(0);
    expect(fixture.forwarded).toEqual([]);
    expect(
      fixture.metrics.render({
        database: fixture.database,
        storage: fixture.operations.storageSafety,
      }),
    ).toContain('sentrybox_ingest_http_responses_total{status="503"} 1');
  });

  it("fails closed with a bounded retryable 503 before storage safety has a successful sample", async () => {
    const fixture = createFixture({ storageInitiallyUnknown: true });

    const response = await postEnvelope(fixture.app, NODE_FIXTURE);

    expectSentryError(response, 503);
    expect(response.headers["retry-after"]).toBe("60");
  });

  it("rejects a request admitted before verification when its occurrence write starts after verification", async () => {
    const fixture = createFixture();
    const storageSafety = fixture.operations.storageSafety;
    const readSnapshot = storageSafety.snapshot.bind(storageSafety);
    let admissionChecks = 0;
    vi.spyOn(storageSafety, "snapshot").mockImplementation(() => {
      const snapshot = readSnapshot();
      admissionChecks += 1;
      if (admissionChecks === 1) {
        queueMicrotask(() => {
          storageSafety.beginVerification();
        });
      }
      return snapshot;
    });

    const response = await postEnvelope(fixture.app, NODE_FIXTURE);

    expectSentryError(response, 503);
    expect(admissionChecks).toBe(2);
    expect(count(fixture.database, "events")).toBe(0);
    expect(count(fixture.database, "webhook_outbox")).toBe(0);
    expect(fixture.forwarded).toEqual([]);
  });

  it("maps unexpected internal failures to a bounded retryable 500", async () => {
    const fixture = createFixture({
      now() {
        throw new Error("private clock failure");
      },
    });

    const response = await postEnvelope(fixture.app, NODE_FIXTURE);

    expectSentryError(response, 500);
    expect(response.headers["retry-after"]).toBe("60");
    expect(response.headers["x-sentry-error"]).toBe("Internal ingest failure.");
    expect(response.body).not.toContain("private clock failure");
  });

  it("releases early concurrency admission after an unexpected handler error", async () => {
    let requestNumber = 0;
    const fixture = createFixture({
      limits: {
        globalRateLimit: 10,
        sourceRateLimit: 10,
        projectRateLimit: 10,
        maxConcurrentParses: 1,
      },
      now() {
        requestNumber += 1;
        if (requestNumber > 1) return new Date(RECEIVED_AT);
        const invalidDate = new Date(RECEIVED_AT);
        invalidDate.toISOString = () => {
          throw new Error("private timestamp failure");
        };
        return invalidDate;
      },
    });

    const failed = await postEnvelope(fixture.app, NODE_FIXTURE);
    const accepted = await postEnvelope(fixture.app, NODE_FIXTURE);

    expectSentryError(failed, 500);
    expect(accepted.statusCode).toBe(200);
  });

  it("returns a bounded 503 when project credential storage cannot be read", async () => {
    const fixture = createFixture();
    fixture.database.close();

    const response = await postEnvelope(fixture.app, NODE_FIXTURE);

    expectSentryError(response, 503);
    expect(response.headers["retry-after"]).toBe("60");
    expect(response.body).not.toContain("database");
    expect(response.body).not.toContain("SQLite");
    expect(fixture.forwarded).toEqual([]);
  });

  it("enqueues shadow forwarding only after validation and storage without affecting 200", async () => {
    const fixture = createFixture({
      forwardingMode: "shadow",
      forwardingSecretRef: "LEGACY_FIXTURE_DSN",
      shadowResult: "saturated",
    });

    const response = await postEnvelope(fixture.app, NODE_FIXTURE);

    expect(response.statusCode).toBe(200);
    expect(fixture.forwarded).toHaveLength(1);
    expect(fixture.forwarded[0]).toMatchObject({
      eventEnvironment: "fixture",
      contentEncoding: undefined,
    });
    expect(fixture.forwarded[0]?.envelope).toEqual(NODE_FIXTURE);
    expect(
      fixture.events.getByProjectAndEventId(1, FIXTURE_EVENT_ID),
    ).not.toBeNull();
  });

  it.each(["disabled", "shadow"] as const)(
    "applies the %s migration forwarding setting after local redaction",
    async (forwardingMode) => {
      const deliveries: ShadowHttpRequest[] = [];
      const shadowForwarder = createShadowForwarder({
        secretResolver: {
          resolve(reference) {
            expect(reference).toBe("SYNTHETIC_LEGACY_DSN");
            return "https://synthetic-public-key@legacy.example.test/9";
          },
        },
        queueCapacity: 2,
        concurrency: 1,
        send: async (delivery) => {
          deliveries.push(delivery);
          return { statusCode: 200 };
        },
      });
      const fixture = createFixture({
        forwardingMode,
        forwardingSecretRef:
          forwardingMode === "shadow" ? "SYNTHETIC_LEGACY_DSN" : null,
        shadowForwarder,
      });
      const id = eventId(350);
      const original = gzipSync(
        eventEnvelope({
          event_id: id,
          environment: "fixture",
          level: "error",
          message: "Synthetic event",
          contexts: {
            request: {
              url: "/orders#synthetic-private-fragment",
              body: "synthetic-private-body",
            },
          },
        }),
      );

      const response = await postEnvelope(fixture.app, original, {
        "content-encoding": "gzip",
      });
      await shadowForwarder.drain();

      expect(response.statusCode).toBe(200);
      const retained = fixture.events.getByProjectAndEventId(1, id)?.payload;
      expect(retained?.payload.contexts).toMatchObject({
        request: { url: "/orders" },
      });
      expect(JSON.stringify(retained)).not.toContain("synthetic-private");
      if (forwardingMode === "shadow") {
        expect(deliveries).toHaveLength(1);
        expect(deliveries[0]?.url.href).toBe(
          "https://legacy.example.test/api/9/envelope/?sentry_version=7&sentry_key=synthetic-public-key&sentry_client=fixture",
        );
        expect(deliveries[0]?.headers["content-encoding"]).toBe("gzip");
        expect(deliveries[0]?.body).toEqual(original);
        const upstreamBody = gunzipSync(deliveries[0]!.body).toString("utf8");
        expect(upstreamBody).toContain("synthetic-private-body");
        expect(upstreamBody).toContain("synthetic-private-fragment");
      } else {
        expect(deliveries).toEqual([]);
      }
    },
  );

  it("keeps the SDK response successful when shadow enqueue throws after commit", async () => {
    const fixture = createFixture({
      forwardingMode: "shadow",
      forwardingSecretRef: "LEGACY_FIXTURE_DSN",
      shadowThrows: true,
    });

    const response = await postEnvelope(fixture.app, NODE_FIXTURE);

    expect(response.statusCode).toBe(200);
    expect(
      fixture.events.getByProjectAndEventId(1, FIXTURE_EVENT_ID),
    ).not.toBeNull();
    expect(fixture.operationalMetrics).toEqual([
      { type: "shadow_enqueue_failure" },
    ]);
  });
});

interface FixtureOptions {
  readonly publicKey?: string;
  readonly projectEnabled?: boolean;
  readonly environment?: string;
  readonly forwardingMode?: "disabled" | "shadow";
  readonly prodWebhookLive?: boolean;
  readonly webhookMode?: "disabled" | "live";
  readonly forwardingSecretRef?: string | null;
  readonly shadowForwarder?: ShadowForwarder;
  readonly shadowResult?: ReturnType<ShadowForwarder["enqueue"]>;
  readonly shadowThrows?: boolean;
  readonly storageCritical?: boolean;
  readonly storageInitiallyUnknown?: boolean;
  readonly now?: () => Date;
  readonly limits?: PublicAppOptions["limits"];
  readonly retentionConfig?: RetentionConfig;
}

function createFixture(options: FixtureOptions = {}): {
  readonly app: FastifyInstance;
  readonly database: ErrorHubDatabase;
  readonly events: EventRepository;
  readonly issues: IssueRepository;
  readonly forwarded: ShadowForwardRequest[];
  readonly operationalMetrics: { readonly type: string }[];
  readonly metrics: ErrorHubMetrics;
  readonly operations: OperationsContext;
} {
  const webhookSecrets = {
    references: () => ["HOOK_SECRET"],
    resolve: () => "synthetic-webhook-secret",
  };
  const database = openDatabase(":memory:");
  openDatabases.push(database);
  migrateDatabase(database, RECEIVED_AT);
  const projects = new ProjectRepository(database);
  projects.create({
    id: 1,
    slug: "intexuraos-backend",
    name: "IntexuraOS Backend",
    enabled: options.projectEnabled ?? true,
    createdAt: RECEIVED_AT,
  });
  projects.create({
    id: 2,
    slug: "another-project",
    name: "Another Project",
    enabled: true,
    createdAt: RECEIVED_AT,
  });
  projects.setIngestKey({
    projectId: 1,
    environment: options.environment ?? "fixture",
    publicKey: options.publicKey ?? PUBLIC_KEY,
    allowedOrigins: [ALLOWED_ORIGIN],
    forwardingMode: options.forwardingMode ?? "disabled",
    forwardingSecretRef: options.forwardingSecretRef ?? null,
    ...(options.webhookMode === "live"
      ? {
          webhookMode: "live",
          webhookTargetUrl: "https://code-agent.test/api/code/webhooks/sentry",
          webhookSecretRef: "HOOK_SECRET",
          webhookSecrets,
          enabledAt: RECEIVED_AT,
        }
      : {
          webhookMode: "disabled",
          webhookTargetUrl: null,
          webhookSecretRef: null,
          enabledAt: null,
        }),
  });
  projects.setIngestKey({
    projectId: 1,
    environment: "prod",
    publicKey: PROD_KEY,
    allowedOrigins: [ALLOWED_ORIGIN],
    forwardingMode: "disabled",
    forwardingSecretRef: null,
    ...(options.prodWebhookLive
      ? {
          webhookMode: "live" as const,
          webhookTargetUrl: "https://prod.test/api/code/webhooks/sentry",
          webhookSecretRef: "HOOK_SECRET",
          webhookSecrets,
          enabledAt: RECEIVED_AT,
        }
      : {
          webhookMode: "disabled" as const,
          webhookTargetUrl: null,
          webhookSecretRef: null,
          enabledAt: null,
        }),
  });
  projects.setIngestKey({
    projectId: 2,
    environment: "fixture",
    publicKey: OTHER_KEY,
    allowedOrigins: [],
    forwardingMode: "disabled",
    forwardingSecretRef: null,
    webhookMode: "disabled",
    webhookTargetUrl: null,
    webhookSecretRef: null,
    enabledAt: null,
  });

  const forwarded: ShadowForwardRequest[] = [];
  const shadowForwarder: ShadowForwarder = options.shadowForwarder ?? {
    enqueue(request) {
      forwarded.push(request);
      if (options.shadowThrows === true) {
        throw new Error("private shadow queue failure");
      }
      return options.shadowResult ?? "disabled";
    },
  };
  const operationalMetrics: { readonly type: string }[] = [];
  const operations = createOperationsContext(
    options.retentionConfig ?? DEFAULT_RETENTION_CONFIG,
  );
  const metrics = operations.metrics;
  const storageSafety = operations.storageSafety;
  if (options.storageCritical === true) {
    storageSafety.markFailure(
      "physical_storage_critical",
      new Date(RECEIVED_AT),
    );
  } else if (options.storageInitiallyUnknown !== true) {
    storageSafety.observeUsage(
      {
        databaseBytes: 0,
        walBytes: 0,
        shmBytes: 0,
        temporaryBytes: 0,
        dataDirectoryOtherBytes: 0,
        totalBytes: 0,
        freeBytes: 10 * 1024 ** 3,
      },
      0,
      null,
    );
    storageSafety.markSuccess(new Date(RECEIVED_AT), { age: 0, budget: 0 });
  }
  const app = createPublicApp({
    database,
    operations,
    shadowForwarder,
    buildOutbox(input) {
      return buildCodeAgentOutboxDraft({
        ...input,
        privateHubOrigin: new URL("https://hub.test"),
        organizationSlug: "example",
        deliveryId: randomUUID(),
        secrets: webhookSecrets,
      });
    },
    now: options.now ?? (() => new Date(RECEIVED_AT)),
    onOperationalMetric(metric) {
      operationalMetrics.push(metric);
    },
    ...(options.limits === undefined ? {} : { limits: options.limits }),
  });
  openApplications.push(app);

  return {
    app,
    database,
    events: new EventRepository(database),
    issues: new IssueRepository(database),
    forwarded,
    operationalMetrics,
    metrics,
    operations,
  };
}

async function postEnvelopeWithKey(
  app: FastifyInstance,
  publicKey: string,
  payload: Buffer,
  headers: Readonly<Record<string, string>> = {},
) {
  return app.inject({
    method: "POST",
    url: `/api/1/envelope/?sentry_version=7&sentry_key=${publicKey}&sentry_client=fixture`,
    headers,
    payload,
  });
}

async function postEnvelope(
  app: FastifyInstance,
  payload: Buffer,
  headers: Readonly<Record<string, string>> = {},
) {
  return app.inject({
    method: "POST",
    url: `/api/1/envelope/?sentry_version=7&sentry_key=${PUBLIC_KEY}&sentry_client=fixture`,
    headers,
    payload,
  });
}

function eventEnvelope(event: Readonly<Record<string, unknown>>): Buffer {
  const id =
    typeof event.event_id === "string" ? event.event_id : FIXTURE_EVENT_ID;
  return envelopeWithItems(id, [{ type: "event", payload: event }]);
}

function envelopeWithItems(
  envelopeEventId: string | null,
  items: readonly {
    readonly type: string;
    readonly payload: Readonly<Record<string, unknown>>;
  }[],
): Buffer {
  const envelopeHeader =
    envelopeEventId === null ? {} : { event_id: envelopeEventId };
  const chunks: Buffer[] = [Buffer.from(`${JSON.stringify(envelopeHeader)}\n`)];
  for (const item of items) {
    const payload = Buffer.from(JSON.stringify(item.payload));
    chunks.push(
      Buffer.from(
        `${JSON.stringify({ type: item.type, length: payload.byteLength })}\n`,
      ),
      payload,
      Buffer.from("\n"),
    );
  }
  return Buffer.concat(chunks);
}

function binaryEnvelope(id: string, environment: string): Buffer {
  const event = Buffer.from(
    JSON.stringify({ event_id: id, environment, level: "error" }),
  );
  const binary = Buffer.from([0, 1, 2, 3]);
  return Buffer.concat([
    Buffer.from(`${JSON.stringify({ event_id: id })}\n`),
    Buffer.from(`${JSON.stringify({ type: "event", length: event.length })}\n`),
    event,
    Buffer.from("\n"),
    Buffer.from(
      `${JSON.stringify({ type: "attachment", length: binary.length })}\n`,
    ),
    binary,
  ]);
}

function eventId(number: number): string {
  return number.toString(16).padStart(32, "0");
}

function count(database: ErrorHubDatabase, table: string): number {
  const row = database
    .prepare(`SELECT COUNT(*) AS count FROM ${table}`)
    .get() as { count: number };
  return row.count;
}

function projectSlug(database: ErrorHubDatabase, projectId: number): string {
  const row = database
    .prepare("SELECT slug FROM projects WHERE id = ?")
    .get(projectId) as { slug: string } | undefined;
  return row?.slug ?? "";
}

function expectSentryError(
  response: Awaited<ReturnType<FastifyInstance["inject"]>>,
  statusCode: number,
): void {
  expect(response.statusCode).toBe(statusCode);
  expect(response.headers["x-sentry-error"]).toBeTypeOf("string");
  expect(response.headers["x-sentry-error"]).not.toHaveLength(0);
  expect(response.headers["content-type"]).toContain("application/json");
}
