import { environmentFingerprintV2 } from "@sentrybox/domain";
import { copyFileSync, statSync } from "node:fs";
import { createHash } from "node:crypto";
import { mkdtempSync, readdirSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it, vi } from "vitest";
import { mailFixture } from "../../test/dotmail.fixture.js";
import { createDotmail } from "../dotmail/routes.js";
import { listIssues } from "../api/read-model.js";
import { parseFilters } from "../api/query.js";
import { openDatabase, type ErrorHubDatabase } from "./database.js";
import { CURRENT_MIGRATION_VERSION, migrateDatabase } from "./migrate.js";
import { OutboxRepository } from "./outbox-repository.js";
import { WebhookDispatcher } from "../webhooks/dispatcher.js";
import { createOperationsContext } from "../operations.js";

// SHA-256 of 64 ASCII "a" characters followed by "dev". Keep this vector
// independent of the implementation used by ingest and migration 011.
const DEV_FINGERPRINT_V2 =
  "2273fa888ada4a1323db9e8dc107f04413feb122f194adcc07e85fbad25a53ca";
const ORIGINAL_001_SHA256 =
  "a24c930f9028bf0aa20b62e6e03edf2f4d0f502d422d8ee0643fe2781230b1e3";
const ORIGINAL_002_SHA256 =
  "13f0e90064b78ef7727d139869f0bace45e54c499cee94c0c2bfbc9c7a4debb9";
const ORIGINAL_003_SHA256 =
  "7acf5bea95bc10e9ea33a028574d03b7b4463bea4a27750970a09f4b73ad6310";
const ORIGINAL_004_SHA256 =
  "7a496732e2bdd1c3d232c213f7337e8b76b6dbead1eaa0b5cea6fc0e3b236614";
const ORIGINAL_005_SHA256 =
  "2fc05ab694f45e9d48957ef28593e3319f8f941c5c0e51c5e4f892bf1c6c7fab";
const APPLIED_AT = "2026-07-28T10:00:00.000Z";
const directories: string[] = [];
const databases: ErrorHubDatabase[] = [];

afterEach(() => {
  for (const database of databases.splice(0).reverse()) database.close();
  for (const directory of directories.splice(0).reverse()) {
    rmSync(directory, { recursive: true, force: true });
  }
});

describe("ordered database migration upgrade", () => {
  it("keeps historical migrations byte-identical to their applied artifacts", () => {
    expect(migrationChecksum("001_initial.sql")).toBe(ORIGINAL_001_SHA256);
    expect(migrationChecksum("002_webhook_delivery.sql")).toBe(
      ORIGINAL_002_SHA256,
    );
    expect(migrationChecksum("003_due_frontier.sql")).toBe(ORIGINAL_003_SHA256);
    expect(migrationChecksum("004_private_api_order.sql")).toBe(
      ORIGINAL_004_SHA256,
    );
    expect(migrationChecksum("005_retention_indexes.sql")).toBe(
      ORIGINAL_005_SHA256,
    );
    expect(migrationChecksum("006_retention_accounting.sql")).toBe(
      "0cdd4eb411ea66bb72bda3711887cca8a599e4cb4ef62afcc1e468950b3d9db0",
    );
    expect(migrationChecksum("007_reconciliation_appends.sql")).toBe(
      "ae0d550be9e2c4a838d1608c15df6fabcd16ada46c5a14c2584398305baaa968",
    );
    expect(migrationChecksum("008_event_search_projection.sql")).toBe(
      "b0b96f18e196113f9708011857523ebc33f0c0d82b5535c4cd06da52ed0716b6",
    );
    expect(migrationChecksum("009_runtime_project_provisions.sql")).toBe(
      "95882b1ce7e99fa66ad5cc76993ac530a319da2f0a0a44295c2b4bd8e2dcf9a8",
    );
    expect(migrationChecksum("010_operator_production_projects.sql")).toBe(
      "f0e5d07a70bc5f34134e10b1e28f5f48da74943adf507b00eac24be68c8fbb01",
    );
  });

  it("adds the search projection without visiting previously stored events", () => {
    const database = openDatabase(":memory:");
    databases.push(database);
    const checkRow = vi.fn(() => 1);
    database.function("check_row", { deterministic: true }, checkRow);
    database.exec(`
      CREATE TABLE events(id INTEGER PRIMARY KEY CHECK (check_row()));
      INSERT INTO events VALUES (1), (2);
    `);
    checkRow.mockClear();
    database.exec(migrationSql("008_event_search_projection.sql"));
    expect(checkRow).not.toHaveBeenCalled();
    expect(
      database.prepare("SELECT search_summary_json FROM events").pluck().all(),
    ).toEqual([null, null]);

    for (const sql of [
      "INSERT INTO events(search_summary_json) VALUES ('invalid')",
      "UPDATE events SET search_summary_json = 'invalid' WHERE id = 1",
    ]) {
      expect(() => database.exec(sql)).toThrow();
    }
    database.exec("UPDATE events SET search_summary_json = '{}' WHERE id = 1");
  });

  it("initializes trusted retention accounting from populated historical events", () => {
    const database = openDatabase(":memory:");
    databases.push(database);
    database.exec(migrationSql("001_initial.sql"));
    insertV1Rows(database);
    database
      .prepare(
        `INSERT INTO events(
           event_id, issue_id, project_id, issue_generation, environment,
           release, service, level, platform, title, message, exception_type,
           culprit, occurred_at, received_at, request_id, trace_id, task_id,
           fingerprint_version, fingerprint, payload_gzip, payload_bytes,
           compressed_payload_bytes, truncated
         ) VALUES (
           'historical-event', 1, 1, 1, 'dev', NULL, 'api', 'error', 'node',
           'failure', 'failure', 'Error', NULL, ?, ?, NULL, NULL, NULL,
           1, ?, ?, 3, 3, 0
         )`,
      )
      .run(APPLIED_AT, APPLIED_AT, "a".repeat(64), Buffer.from("old"));
    database
      .prepare(
        `INSERT INTO schema_migrations(version, name, checksum, applied_at)
         VALUES (1, '001_initial', ?, ?)`,
      )
      .run(ORIGINAL_001_SHA256, APPLIED_AT);
    database.pragma("user_version = 1");

    migrateDatabase(database, "2026-07-28T10:04:00.000Z");

    expect(database.pragma("user_version", { simple: true })).toBe(
      CURRENT_MIGRATION_VERSION,
    );
    expect(
      database
        .prepare(
          `SELECT logical_payload_bytes, mutation_revision,
                  reconciliation_cursor_id
           FROM retention_accounting
           WHERE singleton = 1`,
        )
        .get(),
    ).toEqual({
      logical_payload_bytes: 3,
      mutation_revision: 0,
      reconciliation_cursor_id: -1,
    });
  });

  it("upgrades a populated v1 database through current schema and preserves historical data apart from grouping metadata", async () => {
    const directory = mkdtempSync(join(tmpdir(), "error-hub-v1-upgrade-"));
    directories.push(directory);
    const database = openDatabase(join(directory, "error-hub.sqlite"));
    databases.push(database);
    const initialSql = readFileSync(
      new URL("./migrations/001_initial.sql", import.meta.url),
      "utf8",
    );
    database.exec(initialSql);
    database
      .prepare(
        `INSERT INTO schema_migrations(version, name, checksum, applied_at)
         VALUES (1, '001_initial', ?, ?)`,
      )
      .run(ORIGINAL_001_SHA256, APPLIED_AT);
    database.pragma("user_version = 1");
    insertV1Rows(database);
    insertEvent(database, "event-1", 3);
    const before = historicalRows(database);

    migrateDatabase(database, "2026-07-28T10:05:00.000Z");

    expect(database.pragma("user_version", { simple: true })).toBe(
      CURRENT_MIGRATION_VERSION,
    );
    expect(
      database
        .prepare("SELECT version, name FROM schema_migrations ORDER BY version")
        .all(),
    ).toEqual([
      { version: 1, name: "001_initial" },
      { version: 2, name: "002_webhook_delivery" },
      { version: 3, name: "003_due_frontier" },
      { version: 4, name: "004_private_api_order" },
      { version: 5, name: "005_retention_indexes" },
      { version: 6, name: "006_retention_accounting" },
      { version: 7, name: "007_reconciliation_appends" },
      { version: 8, name: "008_event_search_projection" },
      { version: 9, name: "009_runtime_project_provisions" },
      { version: 10, name: "010_operator_production_projects" },
      { version: 11, name: "011_environment_grouping" },
      { version: 12, name: "012_project_ingest_state" },
      { version: 13, name: "013_mobile_alerts" },
      { version: 14, name: "014_agent_tasks" },
      { version: 15, name: "015_agent_mail_deliveries" },
      { version: 16, name: "016_dot_assignments" },
    ]);
    expectUpgradedHistory(database, before);
    const outbox = new OutboxRepository(database);
    expect(outbox.getById(1)).toMatchObject({
      body: Buffer.from('{"action":"triggered"}'),
      signature: null,
      dispatchLeaseId: null,
      dispatchLeaseUntil: null,
    });
    const send = vi.fn(async () => ({ statusCode: 204 }));
    const dispatcher = new WebhookDispatcher({
      outbox,
      operations: createOperationsContext(),
      http: { send },
      now: () => new Date(APPLIED_AT),
      requestTimeoutMs: 2_000,
      leaseMs: 10_000,
      createLeaseId: () => "upgrade-lease",
    });
    await expect(dispatcher.dispatchDue()).resolves.toEqual({
      claimed: 1,
      delivered: 0,
      retried: 0,
      deadLettered: 1,
    });
    expect(send).not.toHaveBeenCalled();
    expect(outbox.getById(1)).toMatchObject({
      state: "dead_letter",
      attempts: 1,
      lastError: "invalid destination configuration",
    });
    expect(
      database
        .prepare(
          "SELECT name FROM sqlite_schema WHERE type = 'table' AND name = 'webhook_redrives'",
        )
        .get(),
    ).toEqual({ name: "webhook_redrives" });
    expect(() =>
      database
        .prepare(
          `INSERT INTO webhook_redrives(
             delivery_id, original_outbox_id, target_url, secret_ref,
             signature, state, requested_at
           ) VALUES (?, 999, ?, ?, ?, 'pending', ?)`,
        )
        .run(
          "5c48723a-29e3-4661-b1c4-6c5d23fcfd07",
          "https://code-agent.example/api/code/webhooks/sentry",
          "CODE_AGENT_HMAC_BACKEND_DEV",
          "a".repeat(64),
          APPLIED_AT,
        ),
    ).toThrow();

    database
      .prepare("UPDATE schema_migrations SET checksum = ? WHERE version = 2")
      .run("0".repeat(64));
    expect(() => migrateDatabase(database, "2026-07-28T10:06:00.000Z")).toThrow(
      /002_webhook_delivery checksum/u,
    );
    expect(database.pragma("user_version", { simple: true })).toBe(
      CURRENT_MIGRATION_VERSION,
    );
  });

  it("upgrades populated v2 to current schema with indexed bounded dispatcher, private API, and retention frontiers", () => {
    const directory = mkdtempSync(join(tmpdir(), "error-hub-v2-upgrade-"));
    directories.push(directory);
    const database = openDatabase(join(directory, "error-hub.sqlite"));
    databases.push(database);
    const initialSql = readFileSync(
      new URL("./migrations/001_initial.sql", import.meta.url),
      "utf8",
    );
    const webhookDeliverySql = readFileSync(
      new URL("./migrations/002_webhook_delivery.sql", import.meta.url),
      "utf8",
    );
    database.exec(initialSql);
    insertV1Rows(database);
    insertEvent(database, "event-1", 3);
    database.exec(webhookDeliverySql);
    database
      .prepare(
        `INSERT INTO schema_migrations(version, name, checksum, applied_at)
         VALUES (1, '001_initial', ?, ?),
                (2, '002_webhook_delivery', ?, ?)`,
      )
      .run(ORIGINAL_001_SHA256, APPLIED_AT, ORIGINAL_002_SHA256, APPLIED_AT);
    database.pragma("user_version = 2");
    const before = database
      .prepare("SELECT * FROM webhook_outbox ORDER BY id")
      .all();

    migrateDatabase(database, "2026-07-28T10:07:00.000Z");

    expect(database.pragma("user_version", { simple: true })).toBe(
      CURRENT_MIGRATION_VERSION,
    );
    expect(
      database
        .prepare("SELECT version, name FROM schema_migrations ORDER BY version")
        .all(),
    ).toEqual([
      { version: 1, name: "001_initial" },
      { version: 2, name: "002_webhook_delivery" },
      { version: 3, name: "003_due_frontier" },
      { version: 4, name: "004_private_api_order" },
      { version: 5, name: "005_retention_indexes" },
      { version: 6, name: "006_retention_accounting" },
      { version: 7, name: "007_reconciliation_appends" },
      { version: 8, name: "008_event_search_projection" },
      { version: 9, name: "009_runtime_project_provisions" },
      { version: 10, name: "010_operator_production_projects" },
      { version: 11, name: "011_environment_grouping" },
      { version: 12, name: "012_project_ingest_state" },
      { version: 13, name: "013_mobile_alerts" },
      { version: 14, name: "014_agent_tasks" },
      { version: 15, name: "015_agent_mail_deliveries" },
      { version: 16, name: "016_dot_assignments" },
    ]);
    expect(
      database.prepare("SELECT * FROM webhook_outbox ORDER BY id").all(),
    ).toEqual(before);
    const plan = database
      .prepare(
        `EXPLAIN QUERY PLAN
         SELECT id, next_attempt, created_at, attempts,
                dispatch_lease_until
         FROM webhook_outbox INDEXED BY idx_webhook_outbox_due_frontier
         WHERE state IN ('pending', 'retry') AND next_attempt <= ?
         ORDER BY next_attempt, id
         LIMIT ?`,
      )
      .all(APPLIED_AT, 25) as { detail: string }[];
    expect(plan.map((step) => step.detail).join("\n")).toMatch(
      /SEARCH webhook_outbox USING INDEX idx_webhook_outbox_due_frontier \(next_attempt<\?\)/u,
    );
    expectPrivateApiPlans(database);
    expectRetentionPlans(database);
  });

  it("upgrades populated v3 to current schema and adds operation indexes", () => {
    const directory = mkdtempSync(join(tmpdir(), "error-hub-v3-upgrade-"));
    directories.push(directory);
    const database = openDatabase(join(directory, "error-hub.sqlite"));
    databases.push(database);
    database.exec(migrationSql("001_initial.sql"));
    insertV1Rows(database);
    insertEvent(database, "event-1", 3);
    database.exec(migrationSql("002_webhook_delivery.sql"));
    database.exec(migrationSql("003_due_frontier.sql"));
    database
      .prepare(
        `INSERT INTO schema_migrations(version, name, checksum, applied_at)
         VALUES (1, '001_initial', ?, ?),
                (2, '002_webhook_delivery', ?, ?),
                (3, '003_due_frontier', ?, ?)`,
      )
      .run(
        ORIGINAL_001_SHA256,
        APPLIED_AT,
        ORIGINAL_002_SHA256,
        APPLIED_AT,
        ORIGINAL_003_SHA256,
        APPLIED_AT,
      );
    database.pragma("user_version = 3");
    const before = historicalRows(database);

    migrateDatabase(database, "2026-07-28T10:08:00.000Z");

    expect(database.pragma("user_version", { simple: true })).toBe(
      CURRENT_MIGRATION_VERSION,
    );
    expectUpgradedHistory(database, before);
    expect(
      database
        .prepare("SELECT version, name FROM schema_migrations ORDER BY version")
        .all(),
    ).toEqual([
      { version: 1, name: "001_initial" },
      { version: 2, name: "002_webhook_delivery" },
      { version: 3, name: "003_due_frontier" },
      { version: 4, name: "004_private_api_order" },
      { version: 5, name: "005_retention_indexes" },
      { version: 6, name: "006_retention_accounting" },
      { version: 7, name: "007_reconciliation_appends" },
      { version: 8, name: "008_event_search_projection" },
      { version: 9, name: "009_runtime_project_provisions" },
      { version: 10, name: "010_operator_production_projects" },
      { version: 11, name: "011_environment_grouping" },
      { version: 12, name: "012_project_ingest_state" },
      { version: 13, name: "013_mobile_alerts" },
      { version: 14, name: "014_agent_tasks" },
      { version: 15, name: "015_agent_mail_deliveries" },
      { version: 16, name: "016_dot_assignments" },
    ]);
    expectPrivateApiPlans(database);
    expectRetentionPlans(database);
  });

  it("upgrades populated v4 to current schema and adds retention operations", () => {
    const directory = mkdtempSync(join(tmpdir(), "error-hub-v4-upgrade-"));
    directories.push(directory);
    const database = openDatabase(join(directory, "error-hub.sqlite"));
    databases.push(database);
    database.exec(migrationSql("001_initial.sql"));
    insertV1Rows(database);
    insertEvent(database, "event-1", 3);
    for (const name of [
      "002_webhook_delivery.sql",
      "003_due_frontier.sql",
      "004_private_api_order.sql",
    ]) {
      database.exec(migrationSql(name));
    }
    database
      .prepare(
        `INSERT INTO schema_migrations(version, name, checksum, applied_at)
         VALUES (1, '001_initial', ?, ?),
                (2, '002_webhook_delivery', ?, ?),
                (3, '003_due_frontier', ?, ?),
                (4, '004_private_api_order', ?, ?)`,
      )
      .run(
        ORIGINAL_001_SHA256,
        APPLIED_AT,
        ORIGINAL_002_SHA256,
        APPLIED_AT,
        ORIGINAL_003_SHA256,
        APPLIED_AT,
        ORIGINAL_004_SHA256,
        APPLIED_AT,
      );
    database.pragma("user_version = 4");
    const before = historicalRows(database);

    migrateDatabase(database, "2026-07-28T10:09:00.000Z");

    expect(database.pragma("user_version", { simple: true })).toBe(
      CURRENT_MIGRATION_VERSION,
    );
    expectUpgradedHistory(database, before);
    expectRetentionPlans(database);
  });

  it("upgrades populated v5 directly to current schema with accounting backfill and live triggers", () => {
    const database = openDatabase(":memory:");
    databases.push(database);
    database.exec(migrationSql("001_initial.sql"));
    insertV1Rows(database);
    for (const name of [
      "002_webhook_delivery.sql",
      "003_due_frontier.sql",
      "004_private_api_order.sql",
      "005_retention_indexes.sql",
    ]) {
      database.exec(migrationSql(name));
    }
    insertEvent(database, "historical-event", 3);
    database
      .prepare(
        `INSERT INTO schema_migrations(version, name, checksum, applied_at)
         VALUES (1, '001_initial', ?, ?),
                (2, '002_webhook_delivery', ?, ?),
                (3, '003_due_frontier', ?, ?),
                (4, '004_private_api_order', ?, ?),
                (5, '005_retention_indexes', ?, ?)`,
      )
      .run(
        ORIGINAL_001_SHA256,
        APPLIED_AT,
        ORIGINAL_002_SHA256,
        APPLIED_AT,
        ORIGINAL_003_SHA256,
        APPLIED_AT,
        ORIGINAL_004_SHA256,
        APPLIED_AT,
        ORIGINAL_005_SHA256,
        APPLIED_AT,
      );
    database.pragma("user_version = 5");
    const before = database.prepare("SELECT * FROM events ORDER BY id").all();

    migrateDatabase(database, "2026-07-28T10:10:00.000Z");

    expect(database.pragma("user_version", { simple: true })).toBe(
      CURRENT_MIGRATION_VERSION,
    );
    expect(database.prepare("SELECT * FROM events ORDER BY id").all()).toEqual(
      before.map((row) => ({
        ...(row as Record<string, unknown>),
        fingerprint: DEV_FINGERPRINT_V2,
        fingerprint_version: 2,
        search_summary_json: null,
      })),
    );
    expect(
      database
        .prepare(
          `SELECT version, name, checksum
           FROM schema_migrations
           WHERE version = 6`,
        )
        .get(),
    ).toEqual({
      version: 6,
      name: "006_retention_accounting",
      checksum: migrationChecksum("006_retention_accounting.sql"),
    });
    expect(retentionAccounting(database)).toMatchObject({
      logical_payload_bytes: 3,
      mutation_revision: 0,
      reconciliation_cursor_id: -1,
    });

    insertEvent(database, "trigger-event", 5);
    expect(retentionAccounting(database)).toMatchObject({
      logical_payload_bytes: 8,
      mutation_revision: 1,
    });
    database
      .prepare(
        "UPDATE events SET compressed_payload_bytes = 7 WHERE event_id = ?",
      )
      .run("trigger-event");
    expect(retentionAccounting(database)).toMatchObject({
      logical_payload_bytes: 10,
      mutation_revision: 2,
    });
    database
      .prepare("DELETE FROM events WHERE event_id = ?")
      .run("trigger-event");
    expect(retentionAccounting(database)).toMatchObject({
      logical_payload_bytes: 3,
      mutation_revision: 3,
    });
  });

  it("deletes only mixed v10 issues and migrates retained events exactly once", () => {
    const database = populatedVersionTen();
    const outbox = database
      .prepare("SELECT * FROM webhook_outbox WHERE issue_id = 1")
      .get();
    const digest = DEV_FINGERPRINT_V2;
    expect(migrateDatabase(database)).toEqual({
      deletedIssues: 1,
      deletedEvents: 2,
    });
    expect(migrateDatabase(database)).toBeNull();
    expect(
      database
        .prepare(
          "SELECT id, fingerprint_version, fingerprint, fingerprint_explanation_json, status, generation, occurrence_count FROM issues",
        )
        .all(),
    ).toEqual([
      {
        id: 1,
        fingerprint_version: 2,
        fingerprint: digest,
        fingerprint_explanation_json: '["service","environment"]',
        status: "resolved",
        generation: 2,
        occurrence_count: 2,
      },
    ]);
    expect(
      database
        .prepare(
          "SELECT event_id, issue_id, fingerprint_version, fingerprint, issue_generation FROM events ORDER BY id",
        )
        .all(),
    ).toEqual([
      {
        event_id: "event-1",
        issue_id: 1,
        fingerprint_version: 2,
        fingerprint: digest,
        issue_generation: 1,
      },
      {
        event_id: "event-2",
        issue_id: 1,
        fingerprint_version: 2,
        fingerprint: digest,
        issue_generation: 2,
      },
    ]);
    expect(database.prepare("SELECT * FROM webhook_outbox").all()).toEqual([
      outbox,
    ]);
    expect(
      database.prepare("SELECT original_outbox_id FROM webhook_redrives").all(),
    ).toEqual([]);
    expect(database.prepare("SELECT issue_id FROM issue_facets").all()).toEqual(
      [{ issue_id: 1 }],
    );
    expect(
      database
        .prepare("SELECT event_row_id FROM event_tags ORDER BY event_row_id")
        .pluck()
        .all(),
    ).toEqual([1, 2]);
    expect(retentionAccounting(database)).toMatchObject({
      logical_payload_bytes: 8,
      mutation_revision: 5,
    });
    expect(database.pragma("integrity_check", { simple: true })).toBe("ok");
    expect(database.pragma("foreign_key_check")).toEqual([]);
  });

  it("rolls back mixed-issue deletion and grouping writes on a failed v10 upgrade", () => {
    const database = populatedVersionTen();
    database.exec(`CREATE TRIGGER fail_update BEFORE UPDATE OF fingerprint ON events
      BEGIN SELECT RAISE(ABORT, 'forced failure'); END`);
    const before = historicalRows(database);
    const accounting = retentionAccounting(database);
    expect(() => migrateDatabase(database)).toThrow(/forced failure/u);
    expect(database.pragma("user_version", { simple: true })).toBe(10);
    expect(historicalRows(database)).toEqual(before);
    expect(retentionAccounting(database)).toEqual(accounting);
    database.exec("DROP TRIGGER fail_update");
    expect(migrateDatabase(database)).toEqual({
      deletedIssues: 1,
      deletedEvents: 2,
    });
  });

  it("upgrades a populated v13 database without enqueuing any existing issues", () => {
    const db = populatedBeforeMail(13);
    db.exec(`
      INSERT INTO mobile_alerts(id,project_id,issue_id,event_id,generation,environment,cause,received_at)
        SELECT 'alert',project_id,issue_id,event_id,issue_generation,environment,'regressed',received_at
        FROM events WHERE issue_generation=2;
    `);
    const history = () => ({
      ...historicalRows(db),
      events: db.prepare("SELECT * FROM events ORDER BY id").all(),
      alerts: db.prepare("SELECT * FROM mobile_alerts ORDER BY position").all(),
    });
    const before = history();
    expect(before.alerts).toHaveLength(1);
    migrateDatabase(db);
    expect(migrateDatabase(db)).toBeNull();
    expect(db.pragma("user_version", { simple: true })).toBe(
      CURRENT_MIGRATION_VERSION,
    );
    expect(history()).toEqual(before);
    expect(db.prepare("SELECT * FROM dot_assignments").all()).toEqual([]);
    expect(db.pragma("foreign_key_check")).toEqual([]);
  });

  it.each([14, 15] as const)(
    "archives pending work from v%i exactly once with no active assignments",
    (version) => {
      const db = withPendingWork(version);
      migrateDatabase(db);
      migrateDatabase(db);
      expect(db.pragma("user_version", { simple: true })).toBe(16);
      expect(
        db
          .prepare("SELECT name FROM sqlite_schema WHERE name LIKE '%agent_%'")
          .all(),
      ).toEqual([]);
      expect(db.prepare("SELECT * FROM dot_assignments").all()).toEqual([]);
      expect(
        db
          .prepare("SELECT kind FROM dot_legacy_archive ORDER BY kind")
          .pluck()
          .all(),
      ).toEqual(version === 15 ? ["delivery", "task"] : ["task"]);
      expect(db.pragma("integrity_check", { simple: true })).toBe("ok");
      expect(db.pragma("foreign_key_check")).toEqual([]);
    },
  );

  it("does not deliver historical mail after restoring a v15 backup and restarting", async () => {
    const dir = mkdtempSync(join(tmpdir(), "dot-restore-"));
    directories.push(dir);
    const backup = join(dir, "backup.sqlite");
    const restored = join(dir, "restored.sqlite");
    await withPendingWork(15).backup(backup);
    copyFileSync(backup, restored);

    // Recreate the owner in a fresh session directory. No grant is restored.
    const f = mailFixture();
    try {
      expect(f.store.current()).toBeNull();
      const store = f.provisionDot();
      const request = vi.fn(f.request);
      for (const version of [15, 16]) {
        const db = openDatabase(restored);
        try {
          expect(db.pragma("user_version", { simple: true })).toBe(version);
          migrateDatabase(db);
          const mail = createDotmail(db, f.config, { request });
          expect(db.pragma("user_version", { simple: true })).toBe(16);
          expect(store.current()).toMatchObject({
            enabled: false,
            grant: null,
          });
          expect(mail.assignments.binding()).toBeNull();
          expect(db.prepare("SELECT * FROM dot_assignments").all()).toEqual([]);
          expect(
            db
              .prepare(
                "SELECT json_extract(history_json, '$.status') FROM dot_legacy_archive WHERE kind='delivery'",
              )
              .pluck()
              .all(),
          ).toEqual(["pending"]);
        } finally {
          db.close();
        }
      }
      expect(request).not.toHaveBeenCalled();
      expect(f.provider.sent).toEqual([]);
    } finally {
      f.close();
    }
  });

  it("rolls back migration 011 if retained byte accounting disagrees", () => {
    const database = populatedVersionTen();
    database.exec("UPDATE retention_accounting SET logical_payload_bytes = 99");
    expect(() => migrateDatabase(database)).toThrow(/integrity checks/u);
    expect(database.pragma("user_version", { simple: true })).toBe(10);
    expect(database.prepare("SELECT COUNT(*) FROM events").pluck().get()).toBe(
      4,
    );
  });

  it("rejects inconsistent historical grouping instead of discarding it", () => {
    const database = populatedVersionTen();
    database.exec("UPDATE events SET fingerprint_version = 2 WHERE id = 4");
    expect(() => migrateDatabase(database)).toThrow(/consistent_v1_group/u);
    expect(database.pragma("user_version", { simple: true })).toBe(10);
    expect(database.prepare("SELECT COUNT(*) FROM events").pluck().get()).toBe(
      4,
    );
  });
});

function withPendingWork(version: 14 | 15) {
  const db = populatedBeforeMail(version);
  db.exec(`
      INSERT INTO agent_tasks(project_id,environment,issue_id,generation,event_row_id,event_id,
        requested_by,requested_at,updated_at)
      SELECT project_id,environment,issue_id,issue_generation,id,event_id,'Operator',received_at,received_at
      FROM events WHERE issue_generation=2;
    `);
  if (version === 15)
    db.exec(`
      INSERT INTO agent_mail_deliveries(delivery_id,task_id,task_revision,owner_key,binding_version,
        occurrence_count,previewed_at,template_version,digest,status,next_attempt_at)
      SELECT '00000000-0000-4000-8000-000000000001',id,revision,printf('%043d',0),1,
        1,requested_at,1,hex(zeroblob(32)),'pending',requested_at FROM agent_tasks;
    `);
  return db;
}

function populatedBeforeMail(version: 13 | 14 | 15): ErrorHubDatabase {
  const db = populatedVersionTen();
  db.function("environment_fingerprint_v2", environmentFingerprintV2);
  const files = [
    "011_environment_grouping",
    "012_project_ingest_state",
    "013_mobile_alerts",
    ...(version >= 14 ? ["014_agent_tasks"] : []),
    ...(version === 15 ? ["015_agent_mail_deliveries"] : []),
  ];
  for (const name of files) {
    const file = name + ".sql";
    db.exec(migrationSql(file));
    db.prepare("INSERT INTO schema_migrations VALUES(?,?,?,?)").run(
      Number(name.slice(0, 3)),
      name,
      migrationChecksum(file),
      APPLIED_AT,
    );
  }
  db.exec(`
      DROP TABLE temp.issue_scopes_011;
      PRAGMA user_version=${version};
      UPDATE issues SET status='unresolved', resolved_at=NULL;
    `);
  return db;
}

function populatedVersionTen(): ErrorHubDatabase {
  const database = openDatabase(":memory:");
  databases.push(database);
  const files = readdirSync(new URL("./migrations/", import.meta.url))
    .filter((file) => file.endsWith(".sql"))
    .sort()
    .slice(0, 10);
  for (const [index, file] of files.entries()) {
    database.exec(migrationSql(file));
    database
      .prepare(
        "INSERT INTO schema_migrations(version,name,checksum,applied_at) VALUES (?,?,?,?)",
      )
      .run(index + 1, file.slice(0, -4), migrationChecksum(file), APPLIED_AT);
    if (index === 0) {
      insertV1Rows(database);
      insertEvent(database, "event-1", 3);
    }
  }
  database.pragma("user_version = 10");
  insertEvent(database, "event-2", 5);
  insertEvent(database, "event-3", 7);
  insertEvent(database, "event-4", 9);
  database.exec(`
    INSERT INTO issues SELECT 2, project_id, 1, replace(fingerprint, 'a', 'b'),
      fingerprint_explanation_json, title, 'resolved', generation, 2, first_seen, last_seen,
      last_received_at, highest_level, last_seen, created_at, updated_at FROM issues WHERE id = 1;
    UPDATE issues SET status='resolved', resolved_at=last_seen, generation=2,
      fingerprint_explanation_json='["service"]', occurrence_count=2 WHERE id=1;
    UPDATE events SET issue_generation=2, release='2.0' WHERE id=2;
    UPDATE events SET issue_id=2, fingerprint=replace(fingerprint, 'a', 'b'),
      environment=CASE id WHEN 3 THEN 'prod' ELSE 'staging' END WHERE id IN (3,4);
    INSERT INTO event_tags SELECT id, 'scope', environment FROM events;
    INSERT INTO issue_facets SELECT issue_id, 'environment', environment, 0,
      COUNT(*), MAX(occurred_at) FROM events GROUP BY issue_id, environment;
    INSERT INTO webhook_outbox(id,delivery_id,project_id,issue_id,event_id,generation,cause,
      destination_mode,target_url,secret_ref,body,state,attempts,next_attempt,created_at,environment,signature)
      SELECT 2,'mixed',1,2,'event-3',1,cause,destination_mode,target_url,secret_ref,body,
        state,attempts,next_attempt,created_at,'prod',lower(hex(zeroblob(32))) FROM webhook_outbox WHERE id=1;
    INSERT INTO webhook_redrives(delivery_id,original_outbox_id,target_url,secret_ref,signature,state,requested_at)
      SELECT 'mixed-redrive',id,target_url,secret_ref,signature,'pending',created_at FROM webhook_outbox WHERE id=2;
  `);
  return database;
}

function migrationSql(name: string): string {
  return readFileSync(new URL(`./migrations/${name}`, import.meta.url), "utf8");
}

function migrationChecksum(name: string): string {
  return createHash("sha256").update(migrationSql(name)).digest("hex");
}

function expectPrivateApiPlans(database: ErrorHubDatabase): void {
  const exportPlan = database
    .prepare(
      `EXPLAIN QUERY PLAN
       SELECT id, occurred_at, event_id, payload_gzip
       FROM events
       ORDER BY occurred_at, event_id, id
       LIMIT ?`,
    )
    .all(25) as { detail: string }[];
  expect(exportPlan.map((step) => step.detail).join("\n")).toMatch(
    /USING INDEX idx_events_export_order/u,
  );
  for (const shape of [
    {
      index: "idx_issues_last_seen",
      status: [] as string[],
      parameters: [26] as unknown[],
    },
    {
      index: "idx_issues_status_last_seen",
      status: ["unresolved"],
      parameters: ["unresolved", 26],
    },
    {
      index: "idx_issues_last_seen",
      status: ["unresolved", "resolved"],
      parameters: [26] as unknown[],
    },
  ]) {
    const productionQuery = captureProductionIssueList(database, shape.status);
    expect(productionQuery.parameters).toEqual(shape.parameters);
    if (shape.status.length === 1) {
      expect(productionQuery.sql).toMatch(
        /\)\s+AND i\.status = \?\s+ORDER BY i\.last_seen DESC/u,
      );
    }
    const issuePlanText = productionQuery.plan
      .map((step) => step.detail)
      .join("\n");
    expect(issuePlanText).toContain(`USING INDEX ${shape.index}`);
    expect(issuePlanText).not.toMatch(/USE TEMP B-TREE FOR ORDER BY/u);
  }
}

function expectRetentionPlans(database: ErrorHubDatabase): void {
  for (const [sql, parameters, index] of [
    [
      `SELECT id, issue_id FROM events INDEXED BY idx_events_retention_received
       WHERE received_at < ?
       ORDER BY received_at, id
       LIMIT ?`,
      [APPLIED_AT, 25],
      "idx_events_retention_received",
    ],
    [
      `SELECT id FROM webhook_outbox INDEXED BY idx_outbox_retention_delivered
       WHERE state = 'delivered' AND delivered_at < ?
       ORDER BY delivered_at, id
       LIMIT ?`,
      [APPLIED_AT, 25],
      "idx_outbox_retention_delivered",
    ],
    [
      `SELECT id FROM webhook_redrives INDEXED BY idx_webhook_redrives_retention_terminal
       WHERE state IN ('delivered', 'dead_letter') AND attempted_at < ?
       ORDER BY attempted_at, id
       LIMIT ?`,
      [APPLIED_AT, 25],
      "idx_webhook_redrives_retention_terminal",
    ],
  ] as const) {
    const plan = database
      .prepare(`EXPLAIN QUERY PLAN ${sql}`)
      .all(...parameters) as { detail: string }[];
    expect(plan.map((step) => step.detail).join("\n")).toContain(index);
  }
}

function captureProductionIssueList(
  database: ErrorHubDatabase,
  status: readonly string[],
): {
  readonly sql: string;
  readonly parameters: readonly unknown[];
  readonly plan: { readonly detail: string }[];
} {
  let capturedSql: string | null = null;
  let capturedParameters: readonly unknown[] = [];
  const capturingDatabase = {
    prepare(sql: string) {
      const statement = database.prepare(sql);
      return {
        all(...parameters: unknown[]) {
          capturedSql = sql;
          capturedParameters = parameters;
          return statement.all(...parameters);
        },
      };
    },
  } as unknown as ErrorHubDatabase;
  listIssues(capturingDatabase, parseFilters({ status }), 25, null);
  if (capturedSql === null) throw new Error("issue list SQL was not captured");
  const plan = database
    .prepare(`EXPLAIN QUERY PLAN ${capturedSql}`)
    .all(...capturedParameters) as { detail: string }[];
  return { sql: capturedSql, parameters: capturedParameters, plan };
}

function insertProjectAndIssue(database: ErrorHubDatabase): void {
  database
    .prepare(
      `INSERT INTO projects(id, slug, name, enabled, created_at, updated_at)
       VALUES (1, 'intexuraos-backend', 'Backend', 1, ?, ?)`,
    )
    .run(APPLIED_AT, APPLIED_AT);
  database
    .prepare(
      `INSERT INTO issues(
         id, project_id, fingerprint_version, fingerprint,
         fingerprint_explanation_json, title, status, generation,
         occurrence_count, first_seen, last_seen, last_received_at,
         highest_level, resolved_at, created_at, updated_at
       ) VALUES (
         1, 1, 1, ?, '[]', 'failure', 'unresolved', 1,
         1, ?, ?, ?, 'error', NULL, ?, ?
       )`,
    )
    .run(
      "a".repeat(64),
      APPLIED_AT,
      APPLIED_AT,
      APPLIED_AT,
      APPLIED_AT,
      APPLIED_AT,
    );
}
function insertV1Rows(database: ErrorHubDatabase): void {
  insertProjectAndIssue(database);
  database
    .prepare(
      `INSERT INTO webhook_outbox(
         id, delivery_id, project_id, issue_id, event_id, generation, cause,
         destination_mode, target_url, secret_ref, body, state, attempts,
         next_attempt, last_error, created_at, delivered_at
       ) VALUES (
         1, '1be9b1ba-83ca-4df6-8644-71f93eadcf35', 1, 1, 'event-1', 1,
         'created', 'live', 'https://code-agent.example/api/code/webhooks/sentry',
         'CODE_AGENT_HMAC_BACKEND_DEV', ?, 'pending', 0, ?, NULL, ?, NULL
       )`,
    )
    .run(Buffer.from('{"action":"triggered"}'), APPLIED_AT, APPLIED_AT);
}

function insertEvent(
  database: ErrorHubDatabase,
  eventId: string,
  compressedPayloadBytes: number,
): void {
  database
    .prepare(
      `INSERT INTO events(
         event_id, issue_id, project_id, issue_generation, environment,
         release, service, level, platform, title, message, exception_type,
         culprit, occurred_at, received_at, request_id, trace_id, task_id,
         fingerprint_version, fingerprint, payload_gzip, payload_bytes,
         compressed_payload_bytes, truncated
       ) VALUES (
         ?, 1, 1, 1, 'dev', NULL, 'api', 'error', 'node',
         'failure', 'failure', 'Error', NULL, ?, ?, NULL, NULL, NULL,
         1, ?, ?, ?, ?, 0
       )`,
    )
    .run(
      eventId,
      APPLIED_AT,
      APPLIED_AT,
      "a".repeat(64),
      Buffer.alloc(compressedPayloadBytes),
      compressedPayloadBytes,
      compressedPayloadBytes,
    );
}

function retentionAccounting(database: ErrorHubDatabase): unknown {
  return database
    .prepare(
      `SELECT logical_payload_bytes, mutation_revision,
              reconciliation_cursor_id
       FROM retention_accounting
       WHERE singleton = 1`,
    )
    .get();
}

function expectUpgradedHistory(
  database: ErrorHubDatabase,
  before: ReturnType<typeof historicalRows>,
): void {
  expect(historicalRows(database)).toEqual({
    ...before,
    issues: [
      {
        ...before.issues[0],
        fingerprint: DEV_FINGERPRINT_V2,
        fingerprint_version: 2,
        fingerprint_explanation_json: '["environment"]',
      },
    ],
  });
}

function historicalRows(database: ErrorHubDatabase) {
  return {
    projects: database.prepare("SELECT * FROM projects ORDER BY id").all(),
    issues: database
      .prepare<[], Record<string, unknown>>("SELECT * FROM issues ORDER BY id")
      .all(),
    outbox: database
      .prepare(
        `SELECT id, delivery_id, project_id, issue_id, event_id, generation,
                cause, destination_mode, target_url, secret_ref, body, state,
                attempts, next_attempt, last_error, created_at, delivered_at
         FROM webhook_outbox ORDER BY id`,
      )
      .all(),
  };
}

it("T10 upgrades a v11 copy and restores the original snapshot", async () => {
  const source = populatedVersionTen();
  source.function("environment_fingerprint_v2", environmentFingerprintV2);
  const file = "011_environment_grouping.sql";
  source.exec(migrationSql(file));
  source
    .prepare(
      "INSERT INTO schema_migrations VALUES(11,'011_environment_grouping',?,?)",
    )
    .run(migrationChecksum(file), APPLIED_AT);
  source.exec(
    "PRAGMA user_version=11; INSERT INTO projects(id,slug,name,created_at,updated_at) VALUES(2,'empty','Empty','a','a')",
  );
  const dir = mkdtempSync(join(tmpdir(), "receipt-"));
  directories.push(dir);
  const backup = join(dir, "snapshot.db"),
    path = join(dir, "copy.db");
  await source.backup(backup);
  copyFileSync(backup, path);
  const db = openDatabase(path);
  const counts = (d: ErrorHubDatabase) =>
    ["projects", "events", "issues"].map((table) =>
      d
        .prepare("SELECT count(*) FROM " + table)
        .pluck()
        .get(),
    );
  const before = counts(source);
  const start = performance.now();
  try {
    migrateDatabase(db);
    const elapsed = performance.now() - start;
    migrateDatabase(db);
    expect(counts(db)).toEqual(before);
    expect(
      db
        .prepare("SELECT state FROM project_ingest_state ORDER BY project_id")
        .pluck()
        .all(),
    ).toEqual(["received", "unknown"]);
    console.info(
      "T10 snapshot bytes, migration ms",
      statSync(backup).size,
      elapsed,
    );
  } finally {
    db.close();
  }
  const restore = performance.now();
  copyFileSync(backup, path);
  const restored = openDatabase(path);
  databases.push(restored);
  expect(restored.pragma("integrity_check", { simple: true })).toBe("ok");
  expect(restored.pragma("user_version", { simple: true })).toBe(11);
  expect(counts(restored)).toEqual(before);
  console.info("T10 restore ms", performance.now() - restore);
});

it("T10 tracks only committed events and survives retention", () => {
  const db = openDatabase(":memory:");
  databases.push(db);
  migrateDatabase(db);
  insertProjectAndIssue(db);
  db.exec(
    "INSERT INTO projects(id,slug,name,created_at,updated_at) VALUES(2,'empty','Empty','a','a')",
  );
  const state = (id = 1) =>
    db
      .prepare("SELECT state FROM project_ingest_state WHERE project_id=?")
      .pluck()
      .get(id);
  const states = [state()];
  expect(() =>
    db.exec("INSERT INTO events(event_id) VALUES('invalid')"),
  ).toThrow();
  expect(state()).toBe("waiting");
  db.exec("BEGIN");
  insertEvent(db, "first", 4);
  db.exec("ROLLBACK");
  states.push(state());
  insertEvent(db, "first", 4);
  states.push(state());
  expect(state(2)).toBe("waiting");
  db.exec("DELETE FROM events; DELETE FROM projects WHERE id=2");
  states.push(state());
  expect(states).toEqual(["waiting", "waiting", "received", "received"]);
  expect(state(2)).toBeUndefined();
});
