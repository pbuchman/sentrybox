import { createHash } from "node:crypto";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, expect, it } from "vitest";
import { openDatabase, type ErrorHubDatabase } from "./database.js";
import { CURRENT_MIGRATION_VERSION, migrateDatabase } from "./migrate.js";
import { ProjectRepository } from "./project-repository.js";

import {
  makeReceiptDeriver,
  provisionProject,
} from "./project-provisioning.js";

const A = "33333333-3333-4333-8333-333333333333";
const B = "44444444-4444-4444-8444-444444444444";
const request = {
  operationId: A,
  slug: "fixture-app",
  name: "  Fixturé App  ",
};
const config = {
  publicOrigin: "https://receiver.example.test:8443",
  reservations: [{ id: 8, slug: "reserved" }],
};
const date = () => new Date("2026-07-28T10:00:00.000Z");
const fixtureKey = "a".repeat(32);
const makeKey = () => fixtureKey;
const databases: ErrorHubDatabase[] = [];
const dirs: string[] = [];

afterEach(() => {
  for (const db of databases.splice(0)) db.close();
  for (const dir of dirs.splice(0))
    rmSync(dir, { recursive: true, force: true });
});

function recordPair(): [ErrorHubDatabase, ErrorHubDatabase] {
  const dir = mkdtempSync(join(tmpdir(), "sentrybox-provision-fixture-"));
  dirs.push(dir);
  const a = openDatabase(join(dir, "test.sqlite"));
  const b = openDatabase(join(dir, "test.sqlite"));
  databases.push(a, b);
  migrateDatabase(a);
  return [a, b];
}
function counts(db: ErrorHubDatabase): unknown[] {
  return ["projects", "project_ingest_keys", "runtime_project_provisions"].map(
    (table) => db.prepare(`SELECT count(*) FROM ${table}`).pluck().get(),
  );
}

it("leaves the legacy control table empty on a fresh database", () => {
  const db = openDatabase(":memory:");
  databases.push(db);
  migrateDatabase(db);
  expect(db.pragma("user_version", { simple: true })).toBe(
    CURRENT_MIGRATION_VERSION,
  );
  expect(counts(db)).toEqual([0, 0, 0]);
  expect(
    db.prepare("SELECT * FROM runtime_project_provision_control").all(),
  ).toEqual([]);
});

it.each(["staging", "prod"] as const)(
  "keeps operator production reservations out of the %s ID and slug allocator",
  (environment) => {
    const [db] = recordPair();
    const scopedDeriver = makeReceiptDeriver(Buffer.alloc(32, 1));
    const scopedRequest = { ...request, environment };
    const project = provisionProject(
      db,
      scopedRequest,
      config,
      scopedDeriver,
      date,
    );
    const id = Number(project.project.id) + 1;
    db.prepare(
      "INSERT INTO operator_production_projects (project_id,slug,name,scope_hash,state) VALUES (?, 'reserved-prod', 'Synthetic Production', ?, 'reserved')",
    ).run(id, "a".repeat(64));
    expect(() =>
      provisionProject(
        db,
        {
          ...scopedRequest,
          slug: "reserved-prod",
          operationId: "00000000-0000-4000-8000-000000000081",
        },
        config,
        scopedDeriver,
        date,
      ),
    ).toThrow(expect.objectContaining({ kind: "conflict" }));
    expect(
      provisionProject(db, scopedRequest, config, scopedDeriver, date).ingest,
    ).toEqual(project.ingest);
    const next = provisionProject(
      db,
      {
        ...scopedRequest,
        slug: "another-fixture",
        operationId: "00000000-0000-4000-8000-000000000082",
      },
      config,
      scopedDeriver,
      date,
    );
    expect(Number(next.project.id)).toBe(id + 1);
  },
);

it("commits one project/key/receipt and immediately admits its DSN on the already-open reader", () => {
  const add = provisionProject;
  const [a, b] = recordPair();
  a.exec("INSERT INTO projects VALUES(1,'9','Legacy numeric slug',1,'x','x')");
  const reader = new ProjectRepository(b);
  expect(reader.verifyIngestKey(10, fixtureKey)).toBeNull();
  a.function("verify_uncommitted", () => {
    expect(counts(b)).toEqual([1, 0, 0]);
    expect(reader.verifyIngestKey(10, fixtureKey)).toBeNull();
    return 1;
  });
  a.exec(
    "CREATE TRIGGER inspect_uncommitted AFTER INSERT ON runtime_project_provisions BEGIN SELECT verify_uncommitted(); END",
  );
  const created = add(a, request, config, makeKey, date);
  expect(created).toEqual({
    created: true,
    project: {
      id: "10",
      slug: "fixture-app",
      name: "Fixturé App",
      enabled: true,
    },
    ingest: {
      environment: "staging",
      dsn: `https://${fixtureKey}@receiver.example.test:8443/10`,
      url: "https://receiver.example.test:8443/api/10/envelope/",
    },
  });
  expect(counts(b)).toEqual([2, 1, 1]);
  expect(reader.verifyIngestKey(10, fixtureKey)?.environment).toBe("staging");
  expect(reader.verifyIngestKey(1, fixtureKey)).toBeNull();
  expect(
    add(b, { ...request, name: "Fixture\u0301 App" }, config, makeKey, date),
  ).toEqual({ ...created, created: false });
  expect(counts(b)).toEqual([2, 1, 1]);
});

it("preserves the staging fingerprint and records a distinct production fingerprint with disabled integrations", () => {
  const [a, b] = recordPair();
  const stageDeriver = makeReceiptDeriver(Buffer.alloc(32, 1));
  const prodDeriver = makeReceiptDeriver(Buffer.alloc(32, 3));
  const stage = provisionProject(a, request, config, stageDeriver, date);
  const production = {
    ...request,
    slug: "fixture-prod",
    operationId: B,
    environment: "prod",
  } as const;
  const prod = provisionProject(a, production, config, prodDeriver, date);
  const receipt = b
    .prepare(
      "SELECT request_fingerprint FROM runtime_project_provisions WHERE operation_id = ?",
    )
    .pluck();
  const fingerprint = (values: string[]) =>
    createHash("sha256").update(JSON.stringify(values)).digest("hex");
  expect(receipt.get(A)).toBe(fingerprint(["fixture-app", "Fixturé App"]));
  expect(receipt.get(B)).toBe(
    fingerprint(["fixture-prod", "Fixturé App", "prod"]),
  );
  expect(
    new ProjectRepository(b).verifyIngestKey(
      Number(prod.project.id),
      new URL(prod.ingest.dsn).username,
    ),
  ).toMatchObject({
    environment: "prod",
    allowedOrigins: [],
    forwardingMode: "disabled",
    forwardingSecretRef: null,
    webhookMode: "disabled",
    webhookTargetUrl: null,
    webhookSecretRef: null,
  });
  expect(provisionProject(b, production, config, prodDeriver, date)).toEqual({
    ...prod,
    created: false,
  });
  expect(
    provisionProject(
      b,
      { ...request, environment: "staging" },
      config,
      stageDeriver,
      date,
    ),
  ).toEqual({
    ...stage,
    created: false,
  });
  expect(() =>
    provisionProject(
      b,
      { ...request, environment: "prod" },
      config,
      prodDeriver,
      date,
    ),
  ).toThrow(expect.objectContaining({ kind: "conflict" }));
  expect(counts(b)).toEqual([2, 2, 2]);
});

it("pins the production seed after revocation independently from the staging seed", () => {
  const [a, b] = recordPair();
  const stageDeriver = makeReceiptDeriver(Buffer.alloc(32, 1));
  const prodDeriver = makeReceiptDeriver(Buffer.alloc(32, 3));
  const prod = { ...request, environment: "prod" } as const;
  provisionProject(a, prod, config, prodDeriver, date);
  const revokedHash = Buffer.alloc(32, 9);
  a.prepare("UPDATE project_ingest_keys SET public_key_hash = ?").run(
    revokedHash,
  );
  a.prepare(
    "UPDATE runtime_project_provisions SET current_key_hash = ?, key_revision = 1, key_state = 'revoked'",
  ).run(revokedHash);
  expect(() => provisionProject(b, prod, config, prodDeriver, date)).toThrow(
    expect.objectContaining({ kind: "conflict" }),
  );
  const next = { ...prod, operationId: B, slug: "fixture-next" };
  expect(() => provisionProject(b, next, config, stageDeriver, date)).toThrow(
    expect.objectContaining({ kind: "unavailable" }),
  );
  expect(
    provisionProject(
      b,
      { ...next, environment: "staging" },
      config,
      stageDeriver,
      date,
    ).created,
  ).toBe(true);
  expect(counts(b)).toEqual([2, 2, 2]);
});

it("rejects a production replay if the recorded key is in the other environment", () => {
  const [a, b] = recordPair();
  const prod = { ...request, environment: "prod" } as const;
  const prodDeriver = makeReceiptDeriver(Buffer.alloc(32, 3));
  provisionProject(a, prod, config, prodDeriver, date);
  a.exec("UPDATE project_ingest_keys SET environment = 'staging'");
  expect(() => provisionProject(b, prod, config, prodDeriver, date)).toThrow(
    expect.objectContaining({ kind: "conflict" }),
  );
  expect(counts(b)).toEqual([1, 1, 1]);
});

it.each(["projects", "project_ingest_keys", "runtime_project_provisions"])(
  "rolls all rows back if %s fails after insert",
  (table) => {
    const add = provisionProject;
    const [a, b] = recordPair();
    a.exec(
      `CREATE TRIGGER fail_write AFTER INSERT ON ${table} BEGIN SELECT RAISE(ABORT, 'fixture crash'); END`,
    );
    expect(() => add(a, request, config, makeKey, date)).toThrow();
    expect(counts(a)).toEqual([0, 0, 0]);
    expect(counts(b)).toEqual([0, 0, 0]);
  },
);

it("does not reissue on another origin, changed payload/key state, or reuse a slug across operations", () => {
  const add = provisionProject;
  const [a, b] = recordPair();
  add(a, request, config, makeKey, date);
  for (const [candidate, admission] of [
    [{ ...request, name: "Other" }, config],
    [{ ...request, operationId: B }, config],
    [request, { ...config, publicOrigin: "https://different.example.test" }],
  ] as const) {
    expect(() => add(b, candidate, admission, makeKey, date)).toThrow(
      expect.objectContaining({ kind: "conflict" }),
    );
  }
  b.exec("UPDATE runtime_project_provisions SET key_revision=1");
  expect(() => add(a, request, config, makeKey, date)).toThrow(
    expect.objectContaining({ kind: "conflict" }),
  );
  expect(counts(a)).toEqual([1, 1, 1]);
});

it("never writes with reserved or invalid slugs, invalid names or unsafe IDs", () => {
  const add = provisionProject;
  const [a, b] = recordPair();
  expect(() =>
    add(b, { ...request, slug: "reserved" }, config, makeKey, date),
  ).toThrow(expect.objectContaining({ kind: "conflict" }));
  expect(() =>
    add(b, { ...request, slug: "quotes'--" }, config, makeKey, date),
  ).toThrow(expect.objectContaining({ kind: "invalid" }));
  expect(() =>
    add(b, { ...request, name: "bad\u007fname" }, config, makeKey, date),
  ).toThrow(expect.objectContaining({ kind: "invalid" }));
  expect(() =>
    add(
      b,
      request,
      {
        ...config,
        reservations: [{ id: Number.MAX_SAFE_INTEGER, slug: "reserved" }],
      },
      makeKey,
      date,
    ),
  ).toThrow(expect.objectContaining({ kind: "unavailable" }));
  expect(counts(a)).toEqual([0, 0, 0]);
});

it("blocks every new issue with a seed incompatible with any persisted receipt", () => {
  const [a, b] = recordPair();
  provisionProject(a, request, config, makeKey, date);
  expect(() =>
    provisionProject(
      b,
      { ...request, operationId: B, slug: "another-fixture" },
      config,
      () => "b".repeat(32),
      date,
    ),
  ).toThrow(expect.objectContaining({ kind: "unavailable" }));
  expect(counts(b)).toEqual([1, 1, 1]);
});

it.each([
  { id: 9, slug: "different" },
  { id: 10, slug: request.slug },
  { id: 9, slug: request.slug },
  { id: 10, slug: "9" },
])(
  "rejects a configuration claiming a runtime binding ($id, $slug)",
  (reservation) => {
    const [a, b] = recordPair();
    const derive = makeReceiptDeriver(Buffer.alloc(32, 1));
    const created = provisionProject(a, request, config, derive, date);
    const changed = { ...config, reservations: [reservation] };
    for (const candidate of [
      request,
      { ...request, operationId: B, slug: "other" },
    ]) {
      expect(() =>
        provisionProject(b, candidate, changed, derive, date),
      ).toThrow(expect.objectContaining({ kind: "unavailable" }));
    }
    expect(counts(a)).toEqual([1, 1, 1]);
    expect(provisionProject(b, request, config, derive, date)).toEqual({
      ...created,
      created: false,
    });
  },
);

it("respects operator reservations before the operator creates a project", () => {
  const [a, b] = recordPair();
  a.prepare(
    "INSERT INTO operator_production_projects (project_id,slug,name,scope_hash,state) VALUES (8, 'reserved-prod', 'Synthetic Production', ?, 'reserved')",
  ).run("a".repeat(64));
  for (const reservation of [
    { id: 8, slug: "other" },
    { id: 10, slug: "reserved-prod" },
    { id: 10, slug: "8" },
  ]) {
    expect(() =>
      provisionProject(
        b,
        request,
        { ...config, reservations: [reservation] },
        makeKey,
        date,
      ),
    ).toThrow(expect.objectContaining({ kind: "unavailable" }));
  }
  expect(counts(a)).toEqual([0, 0, 0]);
});

it("rechecks storage safety before writing in the immediate transaction", () => {
  const [a, b] = recordPair();
  const storageMayAccept = () => !a.inTransaction;
  expect(() =>
    provisionProject(a, request, config, makeKey, date, storageMayAccept),
  ).toThrow(expect.objectContaining({ kind: "unavailable" }));
  expect(counts(b)).toEqual([0, 0, 0]);
});
