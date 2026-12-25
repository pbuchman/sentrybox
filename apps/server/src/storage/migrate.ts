import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { environmentFingerprintV2 } from "@sentrybox/domain";
import type { ErrorHubDatabase } from "./database.js";

interface Migration {
  readonly version: number;
  readonly name: string;
  readonly url: URL;
}

interface GroupingMigrationReport {
  readonly deletedIssues: number;
  readonly deletedEvents: number;
}

export const CURRENT_MIGRATION_VERSION = 16;

const MIGRATIONS: readonly Migration[] = [
  {
    version: 1,
    name: "001_initial",
    url: new URL("./migrations/001_initial.sql", import.meta.url),
  },
  {
    version: 2,
    name: "002_webhook_delivery",
    url: new URL("./migrations/002_webhook_delivery.sql", import.meta.url),
  },
  {
    version: 3,
    name: "003_due_frontier",
    url: new URL("./migrations/003_due_frontier.sql", import.meta.url),
  },
  {
    version: 4,
    name: "004_private_api_order",
    url: new URL("./migrations/004_private_api_order.sql", import.meta.url),
  },
  {
    version: 5,
    name: "005_retention_indexes",
    url: new URL("./migrations/005_retention_indexes.sql", import.meta.url),
  },
  {
    version: 6,
    name: "006_retention_accounting",
    url: new URL("./migrations/006_retention_accounting.sql", import.meta.url),
  },
  {
    version: 7,
    name: "007_reconciliation_appends",
    url: new URL(
      "./migrations/007_reconciliation_appends.sql",
      import.meta.url,
    ),
  },
  {
    version: 8,
    name: "008_event_search_projection",
    url: new URL(
      "./migrations/008_event_search_projection.sql",
      import.meta.url,
    ),
  },
  {
    version: 9,
    name: "009_runtime_project_provisions",
    url: new URL(
      "./migrations/009_runtime_project_provisions.sql",
      import.meta.url,
    ),
  },
  {
    version: 10,
    name: "010_operator_production_projects",
    url: new URL(
      "./migrations/010_operator_production_projects.sql",
      import.meta.url,
    ),
  },
  {
    version: 11,
    name: "011_environment_grouping",
    url: new URL("./migrations/011_environment_grouping.sql", import.meta.url),
  },
  {
    version: 12,
    name: "012_project_ingest_state",
    url: new URL("./migrations/012_project_ingest_state.sql", import.meta.url),
  },
  {
    version: 13,
    name: "013_mobile_alerts",
    url: new URL("./migrations/013_mobile_alerts.sql", import.meta.url),
  },
  {
    version: 14,
    name: "014_agent_tasks",
    url: new URL("./migrations/014_agent_tasks.sql", import.meta.url),
  },
  {
    version: 15,
    name: "015_agent_mail_deliveries",
    url: new URL("./migrations/015_agent_mail_deliveries.sql", import.meta.url),
  },
  {
    version: CURRENT_MIGRATION_VERSION,
    name: "016_dot_assignments",
    url: new URL("./migrations/016_dot_assignments.sql", import.meta.url),
  },
];

export function migrateDatabase(
  database: ErrorHubDatabase,
  appliedAt = new Date().toISOString(),
): GroupingMigrationReport | null {
  assertTimestamp(appliedAt);
  let report: GroupingMigrationReport | null = null;
  database.exec("BEGIN EXCLUSIVE");
  try {
    for (const migration of MIGRATIONS) {
      report = applyMigration(database, migration, appliedAt) ?? report;
    }
    const latest = MIGRATIONS.at(-1);
    if (latest === undefined)
      throw new Error("no database migrations configured");
    const unexpected = database
      .prepare(
        `SELECT version, name
         FROM schema_migrations
         WHERE version > ?
         ORDER BY version
         LIMIT 1`,
      )
      .get(latest.version) as { version: number; name: string } | undefined;
    if (unexpected !== undefined) {
      throw new Error(
        `Database migration ${unexpected.name} version ${String(unexpected.version)} is newer than this runtime`,
      );
    }
    database.pragma(`user_version = ${String(latest.version)}`);
    database.exec("COMMIT");
    return report;
  } catch (error) {
    if (database.inTransaction) database.exec("ROLLBACK");
    throw error;
  }
}

function applyMigration(
  database: ErrorHubDatabase,
  migration: Migration,
  appliedAt: string,
): GroupingMigrationReport | null {
  const sql = readFileSync(migration.url, "utf8");
  const checksum = createHash("sha256").update(sql).digest("hex");
  const existing = hasMigrationTable(database)
    ? (database
        .prepare(
          "SELECT name, checksum FROM schema_migrations WHERE version = ?",
        )
        .get(migration.version) as
        { name: string; checksum: string } | undefined)
    : undefined;
  if (existing !== undefined) {
    if (existing.name !== migration.name || existing.checksum !== checksum) {
      throw new Error(
        `Migration ${migration.name} checksum does not match the applied migration`,
      );
    }
    return null;
  }
  if (migration.version === 11) {
    database.function(
      "environment_fingerprint_v2",
      { deterministic: true },
      environmentFingerprintV2,
    );
  }
  database.exec(sql);
  database
    .prepare(
      `INSERT INTO schema_migrations(version, name, checksum, applied_at)
       VALUES (?, ?, ?, ?)`,
    )
    .run(migration.version, migration.name, checksum, appliedAt);
  return migration.version === 11 ? verifyGroupingMigration(database) : null;
}

function verifyGroupingMigration(
  database: ErrorHubDatabase,
): GroupingMigrationReport {
  if (
    database.prepare("PRAGMA foreign_key_check").get() !== undefined ||
    database
      .prepare(
        `SELECT COUNT(*) FROM events
         HAVING COALESCE(SUM(compressed_payload_bytes), 0) = (
           SELECT logical_payload_bytes FROM retention_accounting WHERE singleton = 1
         ) AND COUNT(*) = (
           SELECT COALESCE(SUM(event_count), 0) FROM issue_scopes_011 WHERE environment IS NOT NULL
         )`,
      )
      .get() === undefined
  ) {
    throw new Error("Environment grouping migration failed integrity checks");
  }
  const report = database
    .prepare(
      `SELECT COUNT(*) AS deletedIssues, COALESCE(SUM(event_count), 0) AS deletedEvents
       FROM issue_scopes_011 WHERE environment IS NULL`,
    )
    .get() as GroupingMigrationReport;
  database.exec("DROP TABLE temp.issue_scopes_011");
  return report;
}

function hasMigrationTable(database: ErrorHubDatabase): boolean {
  return (
    database
      .prepare(
        `SELECT 1
         FROM sqlite_schema
         WHERE type = 'table' AND name = 'schema_migrations'`,
      )
      .get() !== undefined
  );
}

function assertTimestamp(value: string): void {
  if (!Number.isFinite(Date.parse(value))) {
    throw new TypeError("migration timestamp must be an ISO timestamp");
  }
}
