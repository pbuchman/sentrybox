import { createHash, randomBytes } from "node:crypto";
import { createRequire } from "node:module";
import { existsSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { join, resolve } from "node:path";
import process from "node:process";
import { fileURLToPath, pathToFileURL } from "node:url";

const require = createRequire(dependencyAnchor());
const Database = require("better-sqlite3");

const SYNTHETIC_ENVIRONMENT = "deployment-health";
const SYNTHETIC_ORIGIN = "https://deployment-health.invalid";
const SYNTHETIC_RELEASE = "sentrybox-deployment-health";
const SYNTHETIC_TITLE = "SentryBox deployment health check";

export function validatePreflightDatabase(filename, profile = "home-dev") {
  const database = openReadonly(filename);
  try {
    assertIntegrity(database);
    if (profile !== "home-dev" && profile !== "home-dev-mixed")
      throw new Error("invalid database profile");
    let runtimeProjects = 0,
      runtimeKeys = 0;
    if (
      database
        .prepare(
          "SELECT 1 FROM sqlite_schema WHERE type='table' AND name='runtime_project_provisions'",
        )
        .get()
    ) {
      const modulePath = new URL(
        "../../scripts/admin/runtime-project-bindings.mjs",
        import.meta.url,
      );
      const { verifyRuntimeProjectPartition } = require(
        existsSync(fileURLToPath(modulePath))
          ? fileURLToPath(modulePath)
          : join(process.cwd(), "scripts/admin/runtime-project-bindings.mjs"),
      );
      const runtime = verifyRuntimeProjectPartition(database);
      runtimeProjects = runtime.runtimeProjects.size;
      runtimeKeys = runtime.runtimeKeys.size;
    }
    const projects = database
      .prepare("SELECT COUNT(*) AS total FROM projects")
      .get();
    const keys = database
      .prepare(
        `SELECT COUNT(*) AS total,
              COUNT(DISTINCT printf('%d:%s', project_id, environment)) AS pairs,
              COUNT(DISTINCT hex(public_key_hash)) AS hashes FROM project_ingest_keys`,
      )
      .get();
    const mixed = profile === "home-dev-mixed";
    const referenceKeys = mixed
      ? database
          .prepare(
            `SELECT COUNT(DISTINCT p.slug || ':' || k.environment) AS total
           FROM project_ingest_keys k JOIN projects p ON p.id = k.project_id
           WHERE p.slug IN ('intexuraos-backend', 'intexuraos-web')
             AND p.enabled = 1 AND k.environment IN ('dev', 'prod')`,
          )
          .get().total
      : 4;
    if (
      (mixed
        ? projects.total < 2 || keys.total < 4
        : projects.total - runtimeProjects !== 2 ||
          keys.total - runtimeKeys !== 4) ||
      referenceKeys !== 4 ||
      keys.pairs !== keys.total ||
      keys.hashes !== keys.total
    ) {
      throw new Error(
        "project/environment credentials are not the required unique matrix",
      );
    }
  } finally {
    database.close();
  }
}

export async function createOnlineBackup(source, destination) {
  const database = openReadonly(source);
  try {
    await database.backup(destination);
  } finally {
    database.close();
  }
}

class InvalidRollbackDatabase extends Error {}

export function validateRollbackDatabase(filename, currentMigrationVersion) {
  if (
    !Number.isSafeInteger(currentMigrationVersion) ||
    currentMigrationVersion < 1
  ) {
    throw new TypeError("current migration version must be a positive integer");
  }
  const database = openReadonly(filename);
  try {
    assertIntegrity(database);
    const migration = database
      .prepare(
        "SELECT COALESCE(MAX(version), 0) AS version FROM schema_migrations",
      )
      .get();
    if (migration.version > currentMigrationVersion) {
      throw new InvalidRollbackDatabase(
        "database migration is newer than the rollback runtime",
      );
    }
  } finally {
    database.close();
  }
}

// Only a completed SQLite verdict permits discarding newer writes. Startup,
// permission, lock and I/O errors propagate to the caller as probe failures.
export function rollbackVerdict(filename, version) {
  try {
    validateRollbackDatabase(filename, version);
    return "valid";
  } catch (error) {
    if (
      error instanceof InvalidRollbackDatabase ||
      error.code === "SQLITE_NOTADB" ||
      /^SQLITE_CORRUPT(?:_|$)/u.test(error.code ?? "")
    )
      return "recovery-required";
    throw error;
  }
}

async function migrateAndValidate(filename) {
  const { openDatabase } = await import(
    pathToFileURL(join(process.cwd(), "dist/src/storage/database.js")).href
  );
  const { CURRENT_MIGRATION_VERSION, migrateDatabase } = await import(
    pathToFileURL(join(process.cwd(), "dist/src/storage/migrate.js")).href
  );
  validateRollbackDatabase(filename, CURRENT_MIGRATION_VERSION);
  const database = openDatabase(filename);
  try {
    migrateDatabase(database);
    const checkpoint = database.pragma("wal_checkpoint(TRUNCATE)");
    if (checkpoint.length !== 1 || checkpoint[0].busy !== 0) {
      throw new Error("database WAL could not be checkpointed");
    }
  } finally {
    database.close();
  }
  validateRestoredDatabase(filename, CURRENT_MIGRATION_VERSION);
}

export function validateRestoredDatabase(filename, currentMigrationVersion) {
  if (
    !Number.isSafeInteger(currentMigrationVersion) ||
    currentMigrationVersion < 1
  ) {
    throw new TypeError("current migration version must be a positive integer");
  }
  const database = openReadonly(filename);
  try {
    assertIntegrity(database);
    const migration = database
      .prepare(
        "SELECT COALESCE(MAX(version), 0) AS version FROM schema_migrations",
      )
      .get();
    if (migration.version !== currentMigrationVersion) {
      throw new Error(
        "restored database migration does not match the current runtime",
      );
    }
    for (const table of [
      "projects",
      "project_ingest_keys",
      "issues",
      "events",
      "webhook_outbox",
    ]) {
      try {
        database.prepare(`SELECT 1 FROM ${table} LIMIT 1`).get();
      } catch {
        throw new Error(`required table is unreadable: ${table}`);
      }
    }
  } finally {
    database.close();
  }
}

export function prepareSyntheticPublicCheck(filename, contextPath) {
  if (existsSync(contextPath)) {
    throw new Error("synthetic public check context already exists");
  }
  const publicKey = randomBytes(32).toString("hex");
  const eventId = randomBytes(16).toString("hex");
  const database = new Database(filename, { fileMustExist: true });
  database.pragma("foreign_keys = ON");
  try {
    return database.transaction(() => {
      const project = database
        .prepare(
          "SELECT id FROM projects WHERE enabled = 1 ORDER BY id LIMIT 1",
        )
        .get();
      if (project === undefined || !Number.isSafeInteger(project.id)) {
        throw new Error("synthetic public check requires an enabled project");
      }
      const now = new Date().toISOString();
      const inserted = database
        .prepare(
          `INSERT INTO project_ingest_keys (
             project_id, environment, public_key_hash, cors_origins_json,
             forwarding_mode, forwarding_secret_ref, webhook_mode,
             webhook_target_url, webhook_secret_ref, enabled_at, created_at,
             updated_at
           ) VALUES (?, ?, ?, ?, 'disabled', NULL, 'disabled', NULL, NULL,
                     NULL, ?, ?)`,
        )
        .run(
          project.id,
          SYNTHETIC_ENVIRONMENT,
          createHash("sha256").update(publicKey, "utf8").digest(),
          JSON.stringify([SYNTHETIC_ORIGIN]),
          now,
          now,
        );
      const projectId = Number(project.id);
      const keyId = Number(inserted.lastInsertRowid);
      const dsn = `https://${publicKey}@errors.intexuraos.cloud/${String(projectId)}`;
      const event = {
        event_id: eventId,
        environment: SYNTHETIC_ENVIRONMENT,
        release: SYNTHETIC_RELEASE,
        level: "warning",
        message: SYNTHETIC_TITLE,
        fingerprint: [SYNTHETIC_RELEASE, eventId],
      };
      const payload = JSON.stringify(event);
      const envelope = [
        JSON.stringify({
          event_id: eventId,
          dsn,
          sdk: { name: "sentry.javascript.node", version: "8.55.0" },
        }),
        JSON.stringify({ type: "event", length: Buffer.byteLength(payload) }),
        payload,
        "",
      ].join("\n");
      const context = {
        version: 1,
        keyId,
        projectId,
        publicKey,
        dsn,
        eventId,
        envelope,
      };
      writeFileSync(contextPath, `${JSON.stringify(context)}\n`, {
        encoding: "utf8",
        flag: "wx",
        mode: 0o600,
      });
      return context;
    })();
  } catch (error) {
    rmSync(contextPath, { force: true });
    throw error;
  } finally {
    database.close();
  }
}

export function verifySyntheticPublicCheck(filename, contextPath) {
  const context = syntheticContext(contextPath);
  const database = openReadonly(filename);
  try {
    const rows = database
      .prepare(
        `SELECT e.environment, e.release, e.level, e.title,
                i.status, i.occurrence_count,
                o.destination_mode, o.state, o.cause
         FROM events AS e
         INNER JOIN issues AS i
           ON i.id = e.issue_id AND i.project_id = e.project_id
         LEFT JOIN webhook_outbox AS o
           ON o.issue_id = i.id AND o.project_id = i.project_id
         WHERE e.project_id = ? AND e.event_id = ?`,
      )
      .all(context.projectId, context.eventId);
    if (rows.length !== 1) {
      throw new Error("synthetic envelope was not persisted exactly once");
    }
    const event = rows[0];
    if (
      event.environment !== SYNTHETIC_ENVIRONMENT ||
      event.release !== SYNTHETIC_RELEASE ||
      event.level !== "warn" ||
      event.title !== SYNTHETIC_TITLE ||
      event.status !== "unresolved" ||
      event.occurrence_count !== 1 ||
      event.destination_mode !== "disabled" ||
      event.state !== "suppressed" ||
      event.cause !== "created"
    ) {
      throw new Error("synthetic envelope persistence contract is invalid");
    }
  } finally {
    database.close();
  }
}

export function cleanupSyntheticPublicCheck(filename, contextPath) {
  if (!existsSync(contextPath)) return;
  const context = syntheticContext(contextPath);
  const database = new Database(filename, { fileMustExist: true });
  database.pragma("foreign_keys = ON");
  try {
    database.transaction(() => {
      const issues = database
        .prepare(
          `SELECT DISTINCT issue_id
           FROM events WHERE project_id = ? AND event_id = ?`,
        )
        .all(context.projectId, context.eventId);
      if (issues.length === 1) {
        database
          .prepare("DELETE FROM issues WHERE id = ? AND project_id = ?")
          .run(issues[0].issue_id, context.projectId);
      }
      database
        .prepare(
          `DELETE FROM project_ingest_keys
           WHERE id = ? AND project_id = ? AND environment = ?`,
        )
        .run(context.keyId, context.projectId, SYNTHETIC_ENVIRONMENT);
    })();
    rmSync(contextPath);
  } finally {
    database.close();
  }
}

function syntheticContext(contextPath) {
  const parsed = JSON.parse(readFileSync(contextPath, "utf8"));
  if (
    parsed === null ||
    typeof parsed !== "object" ||
    parsed.version !== 1 ||
    !Number.isSafeInteger(parsed.keyId) ||
    parsed.keyId <= 0 ||
    !Number.isSafeInteger(parsed.projectId) ||
    parsed.projectId <= 0 ||
    typeof parsed.publicKey !== "string" ||
    !/^[0-9a-f]{64}$/u.test(parsed.publicKey) ||
    typeof parsed.eventId !== "string" ||
    !/^[0-9a-f]{32}$/u.test(parsed.eventId) ||
    typeof parsed.envelope !== "string" ||
    parsed.envelope.length === 0
  ) {
    throw new Error("synthetic public check context is invalid");
  }
  return parsed;
}

function openReadonly(filename) {
  return new Database(filename, {
    readonly: true,
    fileMustExist: true,
  });
}

function assertIntegrity(database) {
  const result = database.pragma("integrity_check");
  if (result.length !== 1 || result[0].integrity_check !== "ok") {
    throw new InvalidRollbackDatabase("SQLite integrity check failed");
  }
}

function dependencyAnchor() {
  const workspaceAnchor = new URL(
    "../../apps/server/package.json",
    import.meta.url,
  );
  return existsSync(fileURLToPath(workspaceAnchor))
    ? workspaceAnchor
    : pathToFileURL(join(process.cwd(), "package.json"));
}

async function runRetentionValidation(filename, eventAgeMs) {
  const { openDatabase } = await import(
    pathToFileURL(join(process.cwd(), "dist/src/storage/database.js")).href
  );
  const { CURRENT_MIGRATION_VERSION, migrateDatabase } = await import(
    pathToFileURL(join(process.cwd(), "dist/src/storage/migrate.js")).href
  );
  const { createOperationsContext } = await import(
    pathToFileURL(join(process.cwd(), "dist/src/operations.js")).href
  );
  const { DEFAULT_RETENTION_CONFIG } = await import(
    pathToFileURL(join(process.cwd(), "dist/src/retention/storage-budget.js"))
      .href
  );
  const { RetentionSweeper } = await import(
    pathToFileURL(join(process.cwd(), "dist/src/retention/sweeper.js")).href
  );

  validateRollbackDatabase(filename, CURRENT_MIGRATION_VERSION);
  const retentionConfig = { ...DEFAULT_RETENTION_CONFIG, eventAgeMs };
  const safePhysicalSample = {
    databaseBytes: 0,
    walBytes: 0,
    shmBytes: 0,
    temporaryBytes: 0,
    dataDirectoryOtherBytes: 0,
    totalBytes: 0,
    freeBytes: retentionConfig.physicalTotalBytes,
  };
  const database = openDatabase(filename);
  try {
    migrateDatabase(database);
    const result = await new RetentionSweeper({
      database,
      operations: createOperationsContext(retentionConfig),
      readPhysicalUsage: () => safePhysicalSample,
    }).run();
    if (!result.success) {
      throw new Error(
        `retention validation failed: ${result.failure ?? "unknown failure"}`,
      );
    }
    const checkpoint = database.pragma("wal_checkpoint(TRUNCATE)", {
      simple: false,
    });
    if (checkpoint.length !== 1 || checkpoint[0].busy !== 0) {
      throw new Error("retained database WAL could not be checkpointed");
    }
  } finally {
    database.close();
  }
  validateRestoredDatabase(filename, CURRENT_MIGRATION_VERSION);
}

async function runCli() {
  process.umask(0o077);
  const command = process.argv[2];
  if (command === "runtime-write") {
    const filename = `/data/.container-preflight.${randomBytes(16).toString("hex")}`;
    writeFileSync(filename, "ok", {
      flag: "wx",
      encoding: "utf8",
      mode: 0o600,
    });
    rmSync(filename);
    return;
  }
  if (command === "preflight") {
    validatePreflightDatabase("/data/error-hub.sqlite", process.argv[3]);
    return;
  }
  if (command === "online-backup") {
    await createOnlineBackup(
      "/data/error-hub.sqlite",
      "/backup/.predeploy.sqlite.tmp",
    );
    return;
  }
  if (command === "migrate-probe") {
    await migrateAndValidate("/probe/migration-probe.sqlite");
    return;
  }
  if (command === "provision-inspect") {
    const database = openReadonly("/data/error-hub.sqlite");
    try {
      const schema = database
        .prepare(
          "SELECT 1 FROM sqlite_schema WHERE type='table' AND name='runtime_project_provision_control'",
        )
        .get();
      if (!schema) {
        if (
          database
            .prepare("SELECT 1 FROM schema_migrations WHERE version >=9")
            .get()
        )
          throw new Error("runtime fence unavailable");
        process.stdout.write("absent");
      } else {
        const { getProvisionControl } = await import(
          pathToFileURL(
            join(process.cwd(), "scripts/admin/project-provision-control.mjs"),
          ).href
        );
        const row = getProvisionControl(database);
        process.stdout.write(
          row
            ? [row.state, row.manifest_sha256, row.transition_id]
                .filter(Boolean)
                .join(" ")
            : "absent",
        );
      }
    } finally {
      database.close();
    }
    return;
  }
  if (command === "rollback-integrity") {
    const { CURRENT_MIGRATION_VERSION } = await import(
      pathToFileURL(join(process.cwd(), "dist/src/storage/migrate.js")).href
    );
    process.stdout.write(
      rollbackVerdict("/data/error-hub.sqlite", CURRENT_MIGRATION_VERSION),
    );
    return;
  }
  if (command === "validate-checkpoint") {
    await migrateAndValidate("/snapshot/snapshot.sqlite");
    return;
  }
  if (command === "rollback-restore") {
    throw new Error("automatic live database replacement is disabled");
  }
  if (command === "restore-test") {
    await runRetentionValidation(
      "/restore/restore.sqlite",
      30 * 24 * 60 * 60_000,
    );
    return;
  }
  if (command === "retained-finalize") {
    await runRetentionValidation(
      requiredRetainedDatabasePath(),
      23 * 24 * 60 * 60_000,
    );
    return;
  }
  if (command === "synthetic-prepare") {
    const context = prepareSyntheticPublicCheck(
      "/data/error-hub.sqlite",
      requiredSyntheticContextPath(),
    );
    process.stdout.write(`${JSON.stringify(context)}\n`);
    return;
  }
  if (command === "synthetic-verify") {
    verifySyntheticPublicCheck(
      "/data/error-hub.sqlite",
      requiredSyntheticContextPath(),
    );
    return;
  }
  if (command === "synthetic-cleanup") {
    cleanupSyntheticPublicCheck(
      "/data/error-hub.sqlite",
      requiredSyntheticContextPath(),
    );
    return;
  }
  throw new Error("unknown database deployment operation");
}

function requiredRetainedDatabasePath() {
  const value = process.argv[3];
  if (
    typeof value !== "string" ||
    !/^\/retained\/\.retained\.sqlite\.[A-Za-z0-9]{6,}$/u.test(value)
  ) {
    throw new Error("retained database path is invalid");
  }
  return value;
}

function requiredSyntheticContextPath() {
  const value = process.argv[3];
  if (
    typeof value !== "string" ||
    !/^\/data\/synthetic-public-check\.[0-9]+\.json$/u.test(value)
  ) {
    throw new Error("synthetic public check context path is invalid");
  }
  return value;
}

function isDirectExecution() {
  if (process.argv[1] === "-") return true;
  const entry = process.argv[1];
  return (
    entry !== undefined &&
    pathToFileURL(resolve(entry)).href === import.meta.url
  );
}

if (isDirectExecution()) {
  void runCli().catch((error) => {
    process.stderr.write(
      `${error instanceof Error ? error.message : "database deployment operation failed"}\n`,
    );
    process.exitCode = 1;
  });
}
