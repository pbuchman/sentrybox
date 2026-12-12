import { randomBytes } from "node:crypto";
import { buildDsn, hashPublicKey } from "./generate-project-config.mjs";
import { validateProjectConfiguration } from "./validate-project-config.mjs";
import { verifyRuntimeProjectPartition } from "./runtime-project-bindings.mjs";

const hex = /^[a-f0-9]{64}$/u;
const conflict = () =>
  new Error("Runtime project key authority or receipt does not match.");
function select(database, configuration, id) {
  if (
    typeof id !== "string" ||
    !/^[1-9][0-9]*$/u.test(id) ||
    !Number.isSafeInteger(Number(id))
  )
    throw conflict();
  const config = validateProjectConfiguration(configuration);
  if (
    !verifyRuntimeProjectPartition(database, config).runtimeProjects.has(
      Number(id),
    )
  )
    throw conflict();
  const row = database
    .prepare(
      `SELECT r.key_id, r.key_revision, r.key_state, r.current_key_hash,
              r.issued_key_hash, k.environment
       FROM runtime_project_provisions r JOIN project_ingest_keys k ON k.id=r.key_id
       WHERE r.project_id=?`,
    )
    .get(Number(id));
  if (!row || (row.environment !== "staging" && row.environment !== "prod"))
    throw conflict();
  return {
    row,
    publicBaseUrl: config.publicBaseUrl,
    authority:
      row.environment === "prod" ? "runtime-prod-v1" : "runtime-staging-v1",
  };
}
export function prepareRuntimeKeyChange(
  database,
  configuration,
  projectId,
  action,
) {
  const { row, publicBaseUrl, authority } = select(
    database,
    configuration,
    projectId,
  );
  if (
    !["rotate", "revoke"].includes(action) ||
    (action === "revoke" && row.key_state !== "active") ||
    row.key_revision >= Number.MAX_SAFE_INTEGER
  )
    throw conflict();
  return {
    authority,
    projectId,
    keyId: row.key_id,
    keyRevision: row.key_revision,
    priorHash: row.current_key_hash.toString("hex"),
    action,
    ...(action === "rotate"
      ? {
          dsn: buildDsn(
            publicBaseUrl,
            Number(projectId),
            randomBytes(16).toString("hex"),
          ),
        }
      : {}),
  };
}
export function applyRuntimeKeyChange(database, configuration, receipt) {
  database.pragma("synchronous = FULL");
  database
    .transaction(() => {
      if (
        !["rotate", "revoke"].includes(receipt?.action) ||
        Object.keys(receipt).length !== (receipt.action === "revoke" ? 6 : 7) ||
        !hex.test(receipt.priorHash ?? "")
      )
        throw conflict();
      const { row, publicBaseUrl, authority } = select(
        database,
        configuration,
        receipt.projectId,
      );
      if (
        receipt.authority !== authority ||
        row.key_id !== receipt.keyId ||
        row.key_revision !== receipt.keyRevision ||
        row.key_revision >= Number.MAX_SAFE_INTEGER ||
        !row.current_key_hash.equals(Buffer.from(receipt.priorHash, "hex"))
      )
        throw conflict();
      const revoking = receipt.action === "revoke";
      let next;
      if (revoking) {
        if (
          row.key_state !== "active" ||
          "revokedHash" in receipt ||
          "dsn" in receipt
        )
          throw conflict();
        // The ingress verifier only knows this digest. Never accept it from a receipt.
        next = randomBytes(32);
      } else {
        if (typeof receipt.dsn !== "string" || "revokedHash" in receipt)
          throw conflict();
        const dsn = new URL(receipt.dsn);
        if (
          !/^[a-f0-9]{32}$/u.test(dsn.username) ||
          receipt.dsn !==
            buildDsn(publicBaseUrl, Number(receipt.projectId), dsn.username)
        )
          throw conflict();
        next = hashPublicKey(dsn.username);
      }
      if (next.equals(row.current_key_hash) || next.equals(row.issued_key_hash))
        throw conflict();
      const stamp = new Date().toISOString();
      if (
        database
          .prepare(
            "UPDATE project_ingest_keys SET public_key_hash=?,updated_at=? WHERE id=? AND project_id=? AND environment=? AND public_key_hash=?",
          )
          .run(
            next,
            stamp,
            row.key_id,
            Number(receipt.projectId),
            row.environment,
            row.current_key_hash,
          ).changes !== 1
      )
        throw conflict();
      if (
        database
          .prepare(
            "UPDATE runtime_project_provisions SET current_key_hash=?,key_revision=key_revision+1,key_state=? WHERE key_id=? AND project_id=? AND key_revision=? AND current_key_hash=?",
          )
          .run(
            next,
            revoking ? "revoked" : "active",
            row.key_id,
            Number(receipt.projectId),
            row.key_revision,
            row.current_key_hash,
          ).changes !== 1
      )
        throw conflict();
    })
    .immediate();
}
