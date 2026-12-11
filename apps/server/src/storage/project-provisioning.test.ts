import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, expect, it } from "vitest";
import { openDatabase, type ErrorHubDatabase } from "./database.js";
import { migrateDatabase } from "./migrate.js";
import { ProjectRepository } from "./project-repository.js";

import {
  makeReceiptDeriver,
  provisionProject,
} from "./project-provisioning.js";

const A = "33333333-3333-4333-8333-333333333333";
const B = "44444444-4444-4444-8444-444444444444";
const SHA = "9".repeat(64);
const request = {
  operationId: A,
  slug: "fixture-app",
  name: "  Fixturé App  ",
};
const config = {
  manifestSha256: SHA,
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
  a.prepare(
    "INSERT INTO runtime_project_provision_control VALUES(1,'ready',?,NULL)",
  ).run(SHA);
  return [a, b];
}
function counts(db: ErrorHubDatabase): unknown[] {
  return ["projects", "project_ingest_keys", "runtime_project_provisions"].map(
    (table) => db.prepare(`SELECT count(*) FROM ${table}`).pluck().get(),
  );
}

it("adds empty provisioning state without auto-promotion", () => {
  const db = openDatabase(":memory:");
  databases.push(db);
  migrateDatabase(db);
  expect(db.pragma("user_version", { simple: true })).toBe(10);
  expect(counts(db)).toEqual([0, 0, 0]);
  expect(
    db.prepare("SELECT * FROM runtime_project_provision_control").all(),
  ).toEqual([]);
});

it("separates protected production reservation from its ordinary staging id and slug allocator", () => {
  const [db] = recordPair();
  const scopedDeriver = makeReceiptDeriver(Buffer.alloc(32, 1));
  const staging = provisionProject(db, request, config, scopedDeriver, date);
  const id = Number(staging.project.id) + 1;
  db.prepare(
    "INSERT INTO operator_production_projects (project_id,slug,name,scope_hash,state) VALUES (?, 'reserved-prod', 'Synthetic Production', ?, 'reserved')",
  ).run(id, "a".repeat(64));
  expect(() =>
    provisionProject(
      db,
      {
        ...request,
        slug: "reserved-prod",
        operationId: "00000000-0000-4000-8000-000000000081",
      },
      config,
      scopedDeriver,
      date,
    ),
  ).toThrow();
  expect(
    provisionProject(db, request, config, scopedDeriver, date).ingest,
  ).toEqual(staging.ingest);
  const next = provisionProject(
    db,
    {
      ...request,
      slug: "allowed-staging",
      operationId: "00000000-0000-4000-8000-000000000082",
    },
    config,
    scopedDeriver,
    date,
  );
  expect(Number(next.project.id)).toBe(id + 1);
});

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

it("never writes with closed/stale authority, reserved or invalid slugs or unsafe IDs", () => {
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
  a.prepare(
    "UPDATE runtime_project_provision_control SET state='paused',transition_id=?",
  ).run(B);
  expect(() => add(b, request, config, makeKey, date)).toThrow(
    expect.objectContaining({ kind: "unavailable" }),
  );
  a.prepare(
    "UPDATE runtime_project_provision_control SET state='ready',transition_id=NULL,manifest_sha256=?",
  ).run("8".repeat(64));
  expect(() => add(b, request, config, makeKey, date)).toThrow(
    expect.objectContaining({ kind: "unavailable" }),
  );
  a.exec("DELETE FROM runtime_project_provision_control");
  expect(() => add(b, request, config, makeKey, date)).toThrow(
    expect.objectContaining({ kind: "unavailable" }),
  );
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
