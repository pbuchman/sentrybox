import { createHash, createHmac, timingSafeEqual } from "node:crypto";
import type { ErrorHubDatabase } from "./database.js";
import { ProjectRepository } from "./project-repository.js";

export interface ProjectCatalogueItem {
  readonly id: string;
  readonly slug: string;
  readonly name: string;
  readonly enabled: boolean;
}

export interface ProvisionedProject {
  readonly created: boolean;
  readonly project: ProjectCatalogueItem;
  readonly ingest: {
    readonly environment: ProjectProvisionEnvironment;
    readonly dsn: string;
    readonly url: string;
  };
}

export type ProjectProvisionEnvironment = "staging" | "prod";

export interface ProjectProvisionRequest {
  readonly operationId: string;
  readonly slug: string;
  readonly name: string;
  readonly environment?: ProjectProvisionEnvironment;
}

export interface ProjectProvisionConfiguration {
  readonly publicOrigin: string;
  readonly reservations: readonly {
    readonly id: number;
    readonly slug: string;
  }[];
}

export type ReceiptDeriver = (binding: string) => string;

type ProvisionFailure = "invalid" | "denied" | "conflict" | "unavailable";
export class ProjectProvisionError extends Error {
  public constructor(public readonly kind: ProvisionFailure) {
    super(`Project provisioning ${kind}`);
  }
}

const slugPattern = /^[a-z][a-z0-9-]{0,62}$/u;
export const provisionOperationPattern =
  /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/u;

export function makeReceiptDeriver(seed: Buffer): ReceiptDeriver {
  if (seed.length !== 32) throw new TypeError("Invalid project receipt seed");
  const secret = Buffer.from(seed);
  return (binding) =>
    createHmac("sha256", secret)
      .update("sentrybox.runtime-project.ingest-key.v1\0")
      .update(binding)
      .digest("hex")
      .slice(0, 32);
}

// A mixed profile can reserve projects before they exist. Once stored, a
// configured ID and slug must refer to the same project and cannot be owned
// by runtime provisioning or the production operator.
export function projectReservationsMatch(
  database: ErrorHubDatabase,
  configuration: ProjectProvisionConfiguration,
): boolean {
  const conflict = database.prepare(`
    SELECT 1 FROM projects
      WHERE (id = @id AND slug <> @slug) OR (slug = @slug AND id <> @id)
    UNION ALL SELECT 1 FROM runtime_project_provisions
      WHERE project_id IN (@id, @numericSlug)
    UNION ALL SELECT 1 FROM operator_production_projects
      WHERE project_id IN (@id, @numericSlug) OR slug = @slug`);
  return configuration.reservations.every(
    ({ id, slug }) =>
      conflict.get({
        id,
        slug,
        numericSlug: /^[1-9][0-9]*$/u.test(slug) ? slug : null,
      }) === undefined,
  );
}

// The first receipt in each environment pins its seed using the original
// hash and origin, even after rotation or revocation of that SDK key.
export function receiptSeedMatches(
  database: ErrorHubDatabase,
  derive: ReceiptDeriver,
  environment: ProjectProvisionEnvironment,
): boolean {
  const prior = database
    .prepare(
      `
    SELECT r.operation_id, r.project_id, r.request_fingerprint, r.receiver_origin_hash,
      r.issued_key_hash FROM runtime_project_provisions r
    JOIN project_ingest_keys k ON k.id = r.key_id
    WHERE k.environment = ? ORDER BY r.project_id LIMIT 1`,
    )
    .get(environment) as
    | {
        operation_id: string;
        project_id: number;
        request_fingerprint: string;
        receiver_origin_hash: string;
        issued_key_hash: Buffer;
      }
    | undefined;
  if (prior === undefined) return true;
  return timingSafeEqual(
    digest(
      deriveKey(
        derive,
        prior.operation_id,
        prior.project_id,
        prior.request_fingerprint,
        prior.receiver_origin_hash,
      ),
    ),
    prior.issued_key_hash,
  );
}

export function readProjectCatalogue(
  database: ErrorHubDatabase,
): ProjectCatalogueItem[] {
  return (
    database
      .prepare(
        `SELECT CAST(id AS TEXT) AS id, slug, name, enabled
        FROM projects ORDER BY name COLLATE NOCASE, name, slug, projects.id`,
      )
      .all() as (Omit<ProjectCatalogueItem, "enabled"> & { enabled: number })[]
  ).map(({ enabled, ...project }) => ({ ...project, enabled: enabled === 1 }));
}

export function provisionProject(
  database: ErrorHubDatabase,
  request: ProjectProvisionRequest,
  configuration: ProjectProvisionConfiguration,
  derive: ReceiptDeriver,
  now: () => Date,
  storageMayAccept: () => boolean = () => true,
  grantMayAuthorize: () => boolean = () => true,
): ProvisionedProject {
  const { operationId, slug, environment = "staging" } = request;
  const name = request.name.trim().normalize("NFC");
  if (
    !provisionOperationPattern.test(operationId) ||
    !slugPattern.test(slug) ||
    (environment !== "staging" && environment !== "prod") ||
    name.length === 0 ||
    [...name].length > 100 ||
    /[\p{Cc}\p{Cs}]/u.test(name)
  ) {
    throw new ProjectProvisionError("invalid");
  }
  if (!storageMayAccept() || database.inTransaction) {
    throw new ProjectProvisionError("unavailable");
  }

  const fingerprint = digest(
    JSON.stringify(
      environment === "staging" ? [slug, name] : [slug, name, environment],
    ),
  ).toString("hex");
  const originHash = digest(configuration.publicOrigin).toString("hex");
  const transaction = database.transaction((): ProvisionedProject => {
    if (!grantMayAuthorize()) throw new ProjectProvisionError("denied");
    if (
      !projectReservationsMatch(database, configuration) ||
      !storageMayAccept() ||
      !receiptSeedMatches(database, derive, environment)
    ) {
      throw new ProjectProvisionError("unavailable");
    }
    const reservedSlugs = new Set(
      configuration.reservations.map((p) => p.slug),
    );
    const productionReservations = database
      .prepare("SELECT project_id, slug FROM operator_production_projects")
      .all() as { project_id: number; slug: string }[];
    for (const reservation of productionReservations)
      reservedSlugs.add(reservation.slug);
    const productionIds = new Set(
      productionReservations.map((reservation) => reservation.project_id),
    );
    if (reservedSlugs.has(slug)) throw new ProjectProvisionError("conflict");

    const saved = existingBinding(database, operationId, environment);
    if (saved !== undefined) {
      if (
        saved.request_fingerprint !== fingerprint ||
        saved.receiver_origin_hash !== originHash ||
        saved.derivation_version !== 1 ||
        saved.key_revision !== 0 ||
        saved.key_state !== "active" ||
        saved.project_enabled !== 1 ||
        saved.project_slug !== slug ||
        saved.project_name !== name ||
        configuration.reservations.some((p) => p.id === saved.project_id) ||
        productionIds.has(saved.project_id) ||
        !saved.pristine
      ) {
        throw new ProjectProvisionError("conflict");
      }
      const key = deriveKey(
        derive,
        operationId,
        saved.project_id,
        fingerprint,
        originHash,
      );
      if (!timingSafeEqual(digest(key), saved.issued_key_hash)) {
        throw new ProjectProvisionError("conflict");
      }
      return result(
        false,
        saved.project_id,
        slug,
        name,
        key,
        configuration.publicOrigin,
        environment,
      );
    }
    const slugExists = database.prepare(
      "SELECT 1 FROM projects WHERE slug = ?",
    );
    if (slugExists.get(slug) !== undefined) {
      throw new ProjectProvisionError("conflict");
    }
    const maxId = database
      .prepare("SELECT COALESCE(MAX(id), 0) FROM projects")
      .safeIntegers()
      .pluck()
      .get() as bigint;
    let highWater = maxId;
    for (const { id } of configuration.reservations) {
      const reservedId = BigInt(id);
      if (reservedId > highWater) highWater = reservedId;
    }
    let next = highWater + 1n;
    while (
      next <= BigInt(Number.MAX_SAFE_INTEGER) &&
      (productionIds.has(Number(next)) ||
        reservedSlugs.has(next.toString()) ||
        slugExists.get(next.toString()) !== undefined)
    )
      next += 1n;
    if (next > BigInt(Number.MAX_SAFE_INTEGER)) {
      throw new ProjectProvisionError("unavailable");
    }
    const projectId = Number(next);
    const key = deriveKey(
      derive,
      operationId,
      projectId,
      fingerprint,
      originHash,
    );
    const keyHash = digest(key);
    const createdAt = now().toISOString();
    new ProjectRepository(database).create({
      id: projectId,
      slug,
      name,
      enabled: true,
      createdAt,
    });
    const insertKey = database.prepare(`INSERT INTO project_ingest_keys
      (project_id, environment, public_key_hash, cors_origins_json,
       forwarding_mode, webhook_mode, created_at, updated_at)
      VALUES (?, ?, ?, '[]', 'disabled', 'disabled', ?, ?)`);
    const keyId = insertKey
      .safeIntegers()
      .run(
        projectId,
        environment,
        keyHash,
        createdAt,
        createdAt,
      ).lastInsertRowid;
    database
      .prepare(
        `INSERT INTO runtime_project_provisions
      (operation_id, project_id, key_id, request_fingerprint, derivation_version,
       issued_key_hash, receiver_origin_hash, created_at, current_key_hash)
      VALUES (?, ?, ?, ?, 1, ?, ?, ?, ?)`,
      )
      .run(
        operationId,
        projectId,
        keyId,
        fingerprint,
        keyHash,
        originHash,
        createdAt,
        keyHash,
      );
    return result(
      true,
      projectId,
      slug,
      name,
      key,
      configuration.publicOrigin,
      environment,
    );
  });

  // Provisioning is rare. Preserve the existing ingest setting, but require one
  // WAL fsync for the credential and its idempotency evidence before replying.
  const previous = database.pragma("synchronous", { simple: true });
  if (typeof previous !== "number")
    throw new ProjectProvisionError("unavailable");
  if (previous < 2) database.pragma("synchronous = FULL");
  try {
    return transaction.immediate();
  } finally {
    if (previous < 2) database.pragma(`synchronous = ${String(previous)}`);
  }
}

interface ExistingBinding {
  readonly project_id: number;
  readonly project_slug: string;
  readonly project_name: string;
  readonly project_enabled: number;
  readonly request_fingerprint: string;
  readonly receiver_origin_hash: string;
  readonly derivation_version: number;
  readonly issued_key_hash: Buffer;
  readonly key_revision: number;
  readonly key_state: string;
  readonly pristine: number;
}

function existingBinding(
  database: ErrorHubDatabase,
  operationId: string,
  environment: ProjectProvisionEnvironment,
): ExistingBinding | undefined {
  return database
    .prepare(
      `
    SELECT r.project_id, p.slug AS project_slug, p.name AS project_name,
      p.enabled AS project_enabled, r.request_fingerprint, r.receiver_origin_hash,
      r.derivation_version, r.issued_key_hash, r.key_revision, r.key_state,
      (k.id IS NOT NULL AND k.project_id = r.project_id
        AND k.environment = ? AND k.public_key_hash = r.issued_key_hash
        AND r.current_key_hash = r.issued_key_hash AND k.cors_origins_json = '[]'
        AND k.forwarding_mode = 'disabled' AND k.forwarding_secret_ref IS NULL
        AND k.webhook_mode = 'disabled' AND k.webhook_target_url IS NULL
        AND k.webhook_secret_ref IS NULL AND k.enabled_at IS NULL
        AND NOT EXISTS (SELECT 1 FROM project_ingest_keys extra
          WHERE extra.project_id = r.project_id AND extra.id <> r.key_id)) AS pristine
    FROM runtime_project_provisions r
    LEFT JOIN projects p ON p.id = r.project_id
    LEFT JOIN project_ingest_keys k ON k.id = r.key_id WHERE r.operation_id = ?`,
    )
    .get(environment, operationId) as ExistingBinding | undefined;
}

function digest(value: string): Buffer {
  return createHash("sha256").update(value, "utf8").digest();
}

function deriveKey(
  derive: ReceiptDeriver,
  operationId: string,
  projectId: number,
  fingerprint: string,
  originHash: string,
): string {
  const key = derive(
    JSON.stringify([operationId, projectId, fingerprint, originHash]),
  );
  if (!/^[0-9a-f]{32}$/u.test(key))
    throw new ProjectProvisionError("unavailable");
  return key;
}

function result(
  created: boolean,
  projectId: number,
  slug: string,
  name: string,
  key: string,
  publicOrigin: string,
  environment: ProjectProvisionEnvironment,
): ProvisionedProject {
  const id = String(projectId);
  const dsn = new URL(`/${id}`, publicOrigin);
  dsn.username = key;
  return {
    created,
    project: { id, slug, name, enabled: true },
    ingest: {
      environment,
      dsn: dsn.href,
      url: new URL(`/api/${id}/envelope/`, publicOrigin).href,
    },
  };
}
