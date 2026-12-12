import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import type { ErrorHubDatabase } from "./database.js";

interface Migration {
  readonly version: number;
  readonly name: string;
  readonly url: URL;
}

export const CURRENT_MIGRATION_VERSION = 10;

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
    version: CURRENT_MIGRATION_VERSION,
    name: "010_operator_production_projects",
    url: new URL(
      "./migrations/010_operator_production_projects.sql",
      import.meta.url,
    ),
  },
];

export function migrateDatabase(
  database: ErrorHubDatabase,
  appliedAt = new Date().toISOString(),
): void {
  assertTimestamp(appliedAt);
  database.exec("BEGIN EXCLUSIVE");
  try {
    for (const migration of MIGRATIONS) {
      applyMigration(database, migration, appliedAt);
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
  } catch (error) {
    if (database.inTransaction) database.exec("ROLLBACK");
    throw error;
  }
}

function applyMigration(
  database: ErrorHubDatabase,
  migration: Migration,
  appliedAt: string,
): void {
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
    return;
  }
  database.exec(sql);
  database
    .prepare(
      `INSERT INTO schema_migrations(version, name, checksum, applied_at)
       VALUES (?, ?, ?, ?)`,
    )
    .run(migration.version, migration.name, checksum, appliedAt);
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
