import { createHash, createHmac, randomBytes } from "node:crypto";
import {
  constants,
  closeSync,
  fstatSync,
  openSync,
  readFileSync,
  writeFileSync,
  fsyncSync,
  linkSync,
  unlinkSync,
} from "node:fs";
import { resolve } from "node:path";
import { pathToFileURL } from "node:url";
import { parseArgs } from "node:util";
import { buildDsn, openAdminDatabase } from "./generate-project-config.mjs";
import { getProvisionControl } from "./project-provision-control.mjs";
import { verifyRuntimeProjectPartition } from "./runtime-project-bindings.mjs";
import { validateProjectConfiguration } from "./validate-project-config.mjs";

const digest = (value) => createHash("sha256").update(value).digest();
const hex = /^[a-f0-9]{64}$/u;
const uuid4 =
  /^[a-f0-9]{8}-[a-f0-9]{4}-4[a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}$/u;
const slugPattern = /^[a-z][a-z0-9-]{0,62}$/u;
const stop = () =>
  new Error("Production project authority or state does not match.");

export function requireProductionScope(value, manifest, config) {
  if (
    !value ||
    Array.isArray(value) ||
    typeof value !== "object" ||
    Object.keys(value).sort().join(",") !==
      "id,manifestSha256,name,publicOrigin,seed,slug" ||
    !Number.isSafeInteger(value.id) ||
    value.id < 1 ||
    typeof value.slug !== "string" ||
    !slugPattern.test(value.slug) ||
    typeof value.name !== "string" ||
    value.name !== value.name.trim().normalize("NFC") ||
    [...value.name].length < 1 ||
    [...value.name].length > 100 ||
    /[\p{Cc}\p{Cs}]/u.test(value.name) ||
    typeof value.seed !== "string" ||
    !hex.test(value.seed) ||
    value.manifestSha256 !== manifest ||
    value.publicOrigin !== config.publicBaseUrl ||
    config.projects.some(
      ({ id, slug }) =>
        id === value.id || slug === value.slug || slug === String(value.id),
    )
  )
    throw stop();
  return value;
}

export function productionProject(
  database,
  configuration,
  manifest,
  scope,
  command,
  operationId,
) {
  const config = validateProjectConfiguration(configuration);
  const a = requireProductionScope(scope, manifest, config);
  if (
    !["reserve", "issue", "disable"].includes(command) ||
    (command === "reserve"
      ? operationId !== undefined
      : typeof operationId !== "string" || !uuid4.test(operationId))
  )
    throw stop();
  const scopeHash = digest(
    JSON.stringify([
      a.id,
      a.slug,
      a.name,
      a.publicOrigin,
      digest(Buffer.from(a.seed, "hex")).toString("hex"),
    ]),
  ).toString("hex");
  database.pragma("synchronous = FULL");
  return database
    .transaction(() => {
      const control = getProvisionControl(database);
      if (control?.state !== "ready" || control.manifest_sha256 !== manifest)
        throw stop();
      verifyRuntimeProjectPartition(database, config);
      const row = database
        .prepare(
          "SELECT * FROM operator_production_projects WHERE project_id=?",
        )
        .get(a.id);
      if (
        row &&
        (row.scope_hash !== scopeHash ||
          row.slug !== a.slug ||
          row.name !== a.name)
      )
        throw stop();
      if (command === "reserve" && row) return { state: row.state };
      if (!row || row.state === "reserved") {
        const collisions = database
          .prepare("SELECT 1 FROM projects WHERE id=? OR slug IN (?,?)")
          .get(a.id, a.slug, String(a.id));
        if (collisions) throw stop();
      }
      if (command === "reserve") {
        database
          .prepare(
            "INSERT INTO operator_production_projects (project_id,slug,name,scope_hash,state) VALUES (?,?,?,?,'reserved')",
          )
          .run(a.id, a.slug, a.name, scopeHash);
        return { state: "reserved" };
      }
      if (
        !row ||
        (row.operation_id !== null && row.operation_id !== operationId)
      )
        throw stop();
      const key = createHmac("sha256", Buffer.from(a.seed, "hex"))
        .update("sentrybox.operator-production.key.v1\0")
        .update(scopeHash)
        .update("\0")
        .update(operationId)
        .digest("hex")
        .slice(0, 32);
      const keyHash = digest(key);
      if (command === "disable") {
        if (row.state === "disabled") return { state: "disabled" };
        if (row.state !== "active" || !row.active_hash.equals(keyHash))
          throw stop();
        const revokedHash = randomBytes(32);
        const stamp = new Date().toISOString();
        if (
          database
            .prepare(
              "UPDATE project_ingest_keys SET public_key_hash=?,updated_at=? WHERE id=? AND project_id=? AND environment='prod' AND public_key_hash=?",
            )
            .run(revokedHash, stamp, row.key_id, a.id, keyHash).changes !== 1
        )
          throw stop();
        if (
          database
            .prepare(
              "UPDATE projects SET enabled=0,updated_at=? WHERE id=? AND slug=? AND enabled=1",
            )
            .run(stamp, a.id, a.slug).changes !== 1
        )
          throw stop();
        database
          .prepare(
            "UPDATE operator_production_projects SET state='disabled',active_hash=? WHERE project_id=?",
          )
          .run(revokedHash, a.id);
        return { state: "disabled" };
      }
      if (row.state === "disabled") throw stop();
      if (row.state === "active") {
        if (
          !row.active_hash.equals(keyHash) ||
          !database
            .prepare(
              "SELECT 1 FROM project_ingest_keys k JOIN projects p ON p.id=k.project_id WHERE k.id=? AND k.project_id=? AND k.environment='prod' AND k.public_key_hash=? AND p.slug=? AND p.name=? AND p.enabled=1",
            )
            .get(row.key_id, a.id, keyHash, a.slug, a.name)
        )
          throw stop();
      } else {
        const stamp = new Date().toISOString();
        database
          .prepare(
            "INSERT INTO projects (id,slug,name,enabled,created_at,updated_at) VALUES (?,?,?,1,?,?)",
          )
          .run(a.id, a.slug, a.name, stamp, stamp);
        const keyId = database
          .prepare(
            "INSERT INTO project_ingest_keys (project_id,environment,public_key_hash,cors_origins_json,forwarding_mode,webhook_mode,created_at,updated_at) VALUES (?,'prod',?,'[]','disabled','disabled',?,?)",
          )
          .run(a.id, keyHash, stamp, stamp).lastInsertRowid;
        database
          .prepare(
            "UPDATE operator_production_projects SET operation_id=?,key_id=?,active_hash=?,state='active' WHERE project_id=? AND state='reserved'",
          )
          .run(operationId, keyId, keyHash, a.id);
      }
      return {
        state: "active",
        projectId: String(a.id),
        environment: "prod",
        dsn: buildDsn(a.publicOrigin, a.id, key),
      };
    })
    .immediate();
}

function readAuthority(path) {
  const fd = openSync(path, constants.O_RDONLY | constants.O_NOFOLLOW);
  try {
    const st = fstatSync(fd);
    if (
      !st.isFile() ||
      st.uid !== 0 ||
      ![0o600, 0o640].includes(st.mode & 0o777) ||
      st.nlink !== 1 ||
      st.size > 4096
    )
      throw stop();
    return JSON.parse(readFileSync(fd, "utf8"));
  } finally {
    closeSync(fd);
  }
}

const databasePath = "/data/error-hub.sqlite";
const configPath = "/run/config/sentrybox-projects.json";
const authorityPath = "/run/operator-authority/production-project.json";
const receiptDirectory = "/run/operator-receipts";

function writeReceipt(folder, name, result) {
  // Resolve both paths beneath an already opened directory to prevent a path swap.
  const path = `/proc/self/fd/${folder}/${name}`;
  const temporary = `/proc/self/fd/${folder}/.receipt-${randomBytes(16).toString("hex")}`;
  const fd = openSync(
    temporary,
    constants.O_WRONLY |
      constants.O_CREAT |
      constants.O_EXCL |
      constants.O_NOFOLLOW,
    0o600,
  );
  try {
    try {
      writeFileSync(fd, JSON.stringify(result) + "\n");
      fsyncSync(fd);
    } finally {
      closeSync(fd);
    }
    // A hard link publishes one complete file and refuses any overwrite.
    linkSync(temporary, path);
  } finally {
    unlinkSync(temporary);
    fsyncSync(folder);
  }
}

if (
  process.argv[1] &&
  pathToFileURL(resolve(process.argv[1])).href === import.meta.url
) {
  try {
    const [command, ...args] = process.argv.slice(2);
    const { values } = parseArgs({
      args,
      options: { "operation-id": { type: "string" }, out: { type: "string" } },
    });
    const uid = process.getuid?.();
    if (
      !uid ||
      (command === "issue"
        ? !values.out || !/^[a-z0-9][a-z0-9-]{0,62}\.json$/u.test(values.out)
        : values.out !== undefined)
    )
      throw stop();
    const scope = readAuthority(authorityPath);
    const bytes = readFileSync(configPath);
    const folder =
      command === "issue"
        ? openSync(
            receiptDirectory,
            constants.O_RDONLY | constants.O_DIRECTORY | constants.O_NOFOLLOW,
          )
        : undefined;
    try {
      if (folder !== undefined) {
        const owner = fstatSync(folder);
        if (
          !owner.isDirectory() ||
          owner.uid !== uid ||
          (owner.mode & 0o777) !== 0o700
        )
          throw stop();
      }
      const database = openAdminDatabase(databasePath);
      try {
        const result = productionProject(
          database,
          JSON.parse(bytes.toString("utf8")),
          digest(bytes).toString("hex"),
          scope,
          command,
          values["operation-id"],
        );
        if (folder !== undefined) writeReceipt(folder, values.out, result);
        process.stdout.write(
          "Approved production project operation finished.\n",
        );
      } finally {
        database.close();
      }
    } finally {
      if (folder !== undefined) closeSync(folder);
    }
  } catch {
    process.stderr.write(
      "Production project operation refused or incomplete; reconcile the same approved operation.\n",
    );
    process.exitCode = 1;
  }
}
