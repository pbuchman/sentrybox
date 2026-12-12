import { createHash } from "node:crypto";

const failure = () => new Error("stored runtime project binding is invalid");
const hex = /^[a-f0-9]{64}$/u;
const uuid4 =
  /^[a-f0-9]{8}-[a-f0-9]{4}-4[a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}$/u;
const keyHash = (value) => Buffer.isBuffer(value) && value.length === 32;
const validId = (value) => Number.isSafeInteger(value) && value > 0;
const canonicalTime = (value) =>
  typeof value === "string" &&
  Number.isFinite(Date.parse(value)) &&
  new Date(value).toISOString() === value;
export const hasRuntimeProvisionSchema = (database) =>
  database
    .prepare(
      "SELECT 1 FROM sqlite_schema WHERE type='table' AND name='runtime_project_provisions'",
    )
    .get() !== undefined;

export function verifyRuntimeProjectPartition(database, configuration) {
  const runtimeProjects = new Set(),
    runtimeKeys = new Set();
  if (!hasRuntimeProvisionSchema(database))
    return { runtimeProjects, runtimeKeys };
  const manifestIds = new Set(
    configuration?.projects.map((project) => project.id),
  );
  const manifestSlugs = new Set(
    configuration?.projects.map((project) => project.slug),
  );
  const rows = database
    .prepare(
      `
    SELECT r.*, p.slug, p.name, p.enabled, p.created_at AS project_created_at,
      k.project_id AS key_project_id, k.environment, k.public_key_hash, k.cors_origins_json,
      k.forwarding_mode, k.forwarding_secret_ref, k.webhook_mode, k.webhook_target_url,
      k.webhook_secret_ref, k.enabled_at, k.created_at AS key_created_at,
      (SELECT COUNT(*) FROM project_ingest_keys x WHERE x.project_id=r.project_id) AS key_count
    FROM runtime_project_provisions r LEFT JOIN projects p ON p.id=r.project_id
    LEFT JOIN project_ingest_keys k ON k.id=r.key_id`,
    )
    .all();
  const projects = database.prepare("SELECT id, slug FROM projects").all();
  for (const row of rows) {
    if (
      !validId(row.project_id) ||
      !validId(row.key_id) ||
      typeof row.slug !== "string" ||
      !/^[a-z][a-z0-9-]{0,62}$/u.test(row.slug) ||
      typeof row.name !== "string" ||
      row.name !== row.name.trim().normalize("NFC") ||
      [...row.name].length < 1 ||
      [...row.name].length > 100 ||
      /[\p{Cc}\p{Cs}]/u.test(row.name) ||
      ![0, 1].includes(row.enabled) ||
      !uuid4.test(row.operation_id ?? "") ||
      row.derivation_version !== 1 ||
      !hex.test(row.receiver_origin_hash ?? "") ||
      (row.environment !== "staging" && row.environment !== "prod") ||
      row.request_fingerprint !==
        createHash("sha256")
          .update(
            JSON.stringify(
              row.environment === "prod"
                ? [row.slug, row.name, "prod"]
                : [row.slug, row.name],
            ),
          )
          .digest("hex") ||
      !canonicalTime(row.created_at) ||
      row.created_at !== row.project_created_at ||
      row.created_at !== row.key_created_at ||
      row.key_count !== 1 ||
      row.key_project_id !== row.project_id ||
      row.cors_origins_json !== "[]" ||
      row.forwarding_mode !== "disabled" ||
      row.forwarding_secret_ref !== null ||
      row.webhook_mode !== "disabled" ||
      row.webhook_target_url !== null ||
      row.webhook_secret_ref !== null ||
      row.enabled_at !== null ||
      !keyHash(row.issued_key_hash) ||
      !keyHash(row.current_key_hash) ||
      !keyHash(row.public_key_hash) ||
      !row.current_key_hash.equals(row.public_key_hash) ||
      !Number.isSafeInteger(row.key_revision) ||
      row.key_revision < 0 ||
      !["active", "revoked"].includes(row.key_state) ||
      (row.key_revision === 0 &&
        (!row.issued_key_hash.equals(row.current_key_hash) ||
          row.key_state !== "active")) ||
      (row.key_revision > 0 &&
        row.issued_key_hash.equals(row.current_key_hash)) ||
      manifestIds.has(row.project_id) ||
      manifestSlugs.has(row.slug) ||
      manifestSlugs.has(String(row.project_id)) ||
      projects.some(
        (project) =>
          project.id !== row.project_id &&
          project.slug === String(row.project_id),
      )
    )
      throw failure();
    runtimeProjects.add(row.project_id);
    runtimeKeys.add(row.key_id);
  }
  if (
    database
      .prepare(
        "SELECT 1 FROM sqlite_schema WHERE type='table' AND name='operator_production_projects'",
      )
      .get()
  ) {
    const production = database
      .prepare(
        `
      SELECT o.*, p.slug AS project_slug, p.name AS project_name, p.enabled,
      k.project_id AS key_project_id, k.environment, k.public_key_hash, k.cors_origins_json,
      k.forwarding_mode, k.forwarding_secret_ref, k.webhook_mode, k.webhook_target_url,
      k.webhook_secret_ref, k.enabled_at,
      (SELECT COUNT(*) FROM project_ingest_keys x WHERE x.project_id=o.project_id) AS key_count
      FROM operator_production_projects o
      LEFT JOIN projects p ON p.id=o.project_id LEFT JOIN project_ingest_keys k ON k.id=o.key_id
    `,
      )
      .all();
    for (const row of production) {
      if (
        !validId(row.project_id) ||
        !/^[a-z][a-z0-9-]{0,62}$/u.test(row.slug) ||
        typeof row.name !== "string" ||
        row.name !== row.name.trim().normalize("NFC") ||
        [...row.name].length < 1 ||
        [...row.name].length > 100 ||
        /[\p{Cc}\p{Cs}]/u.test(row.name) ||
        !hex.test(row.scope_hash) ||
        manifestIds.has(row.project_id) ||
        manifestSlugs.has(row.slug) ||
        manifestSlugs.has(String(row.project_id)) ||
        runtimeProjects.has(row.project_id) ||
        projects.some(
          (p) =>
            p.id !== row.project_id &&
            (p.slug === row.slug || p.slug === String(row.project_id)),
        )
      )
        throw failure();
      if (row.state === "reserved") {
        if (
          row.project_slug !== null ||
          row.key_count !== 0 ||
          row.key_id !== null ||
          row.active_hash !== null ||
          row.operation_id !== null
        )
          throw failure();
        continue;
      }
      if (
        !["active", "disabled"].includes(row.state) ||
        !uuid4.test(row.operation_id ?? "") ||
        row.project_slug !== row.slug ||
        row.project_name !== row.name ||
        row.enabled !== (row.state === "active" ? 1 : 0) ||
        row.key_count !== 1 ||
        !validId(row.key_id) ||
        row.key_project_id !== row.project_id ||
        row.environment !== "prod" ||
        row.cors_origins_json !== "[]" ||
        row.forwarding_mode !== "disabled" ||
        row.forwarding_secret_ref !== null ||
        row.webhook_mode !== "disabled" ||
        row.webhook_target_url !== null ||
        row.webhook_secret_ref !== null ||
        row.enabled_at !== null ||
        !keyHash(row.active_hash) ||
        !keyHash(row.public_key_hash) ||
        !row.active_hash.equals(row.public_key_hash) ||
        runtimeKeys.has(row.key_id)
      )
        throw failure();
      runtimeProjects.add(row.project_id);
      runtimeKeys.add(row.key_id);
    }
  }
  return { runtimeProjects, runtimeKeys };
}
