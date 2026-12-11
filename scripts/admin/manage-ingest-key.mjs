import { Buffer } from "node:buffer";
import { randomBytes } from "node:crypto";
import { readFileSync, writeFileSync } from "node:fs";
import { parseArgs } from "node:util";
import { resolve } from "node:path";
import { pathToFileURL } from "node:url";
import process from "node:process";
import {
  buildDsn,
  hashPublicKey,
  openAdminDatabase,
  validateStoredProjectConfiguration,
} from "./generate-project-config.mjs";
import {
  runCreateRuntimeProject,
  writeProtectedRuntimeReceipt,
} from "./create-runtime-project.mjs";
import {
  applyRuntimeKeyChange,
  prepareRuntimeKeyChange,
} from "./runtime-project-key-change.mjs";
import { validateProjectConfiguration } from "./validate-project-config.mjs";

function target(configuration, keyId) {
  const config = validateProjectConfiguration(configuration);
  const key = config.ingestKeys.find(({ id }) => id === keyId);
  if (key === undefined) throw new Error("unknown ingest key id");
  const project = config.projects.find(({ id }) => id === key.projectId);
  return {
    project,
    key,
    publicBaseUrl: config.publicBaseUrl,
    version: config.version,
  };
}

function storedKey(database, projectId, environment) {
  return database
    .prepare(
      "SELECT public_key_hash FROM project_ingest_keys WHERE project_id = ? AND environment = ?",
    )
    .get(projectId, environment);
}

export function prepareKeyChange(database, configuration, keyId, action) {
  const { project, key, publicBaseUrl, version } = target(configuration, keyId);
  const current = storedKey(database, project.id, key.environment);
  if (action === "revoke") {
    if (version !== 3 || key.codeAgent !== null)
      throw new Error("revocation requires a mixed-profile custom key");
    if (current === undefined) throw new Error("ingest key does not exist");
    return {
      keyId,
      projectId: project.id,
      environment: key.environment,
      previousHash: current.public_key_hash.toString("hex"),
      // Store opaque random hash bytes, not a hash of any issued credential.
      revokedHash: randomBytes(32).toString("hex"),
    };
  }
  if (action !== "add" && action !== "rotate")
    throw new Error("expected add, rotate or revoke");
  if (action === "add" && current !== undefined)
    throw new Error("ingest key already exists");
  if (action === "rotate" && current === undefined)
    throw new Error("ingest key does not exist");
  if (action === "add" && key.forwarding.mode !== "disabled")
    throw new Error("new keys require disabled forwarding");
  return {
    keyId,
    projectId: project.id,
    environment: key.environment,
    previousHash: current?.public_key_hash.toString("hex") ?? null,
    dsn: buildDsn(publicBaseUrl, project.id, randomBytes(16).toString("hex")),
  };
}

export function applyKeyChange(database, configuration, receipt) {
  const { project, key, publicBaseUrl, version } = target(
    configuration,
    receipt.keyId,
  );
  const revoking = receipt.revokedHash !== undefined;
  let nextHash;
  if (revoking) {
    if (
      version !== 3 ||
      key.codeAgent !== null ||
      receipt.dsn !== undefined ||
      !/^[a-f0-9]{64}$/u.test(receipt.revokedHash) ||
      receipt.previousHash === null
    ) {
      throw new Error("invalid mixed-profile custom key revocation");
    }
    nextHash = Buffer.from(receipt.revokedHash, "hex");
  } else {
    let dsn;
    try {
      dsn = new URL(receipt.dsn);
    } catch {
      throw new Error("invalid prepared DSN");
    }
    if (
      !/^[a-f0-9]{32}$/u.test(dsn.username) ||
      dsn.href !== buildDsn(publicBaseUrl, project.id, dsn.username)
    ) {
      throw new Error("prepared key does not match the configured target");
    }
    nextHash = hashPublicKey(dsn.username);
  }
  if (
    project.id !== receipt.projectId ||
    key.environment !== receipt.environment ||
    (receipt.previousHash !== null &&
      !/^[a-f0-9]{64}$/u.test(receipt.previousHash))
  ) {
    throw new Error("prepared key does not match the configured target");
  }
  database
    .transaction(() => {
      if (version === 3) {
        validateStoredProjectConfiguration({
          database,
          configuration,
          expectedWebhookMode: "disabled",
          incrementalMixed: true,
        });
      }
      const now = new Date().toISOString();
      const existingProject = database
        .prepare("SELECT slug, name, enabled FROM projects WHERE id = ?")
        .get(project.id);
      if (
        existingProject &&
        (existingProject.slug !== project.slug ||
          existingProject.name !== project.name ||
          !existingProject.enabled)
      ) {
        throw new Error("stored project differs from the selected project");
      }
      const current = storedKey(database, project.id, key.environment);
      if (current?.public_key_hash.equals(nextHash)) return;
      if (
        (current?.public_key_hash.toString("hex") ?? null) !==
        receipt.previousHash
      ) {
        throw new Error("ingest key changed after preparation");
      }
      if (current) {
        database
          .prepare(
            "UPDATE project_ingest_keys SET public_key_hash = ?, updated_at = ? WHERE project_id = ? AND environment = ?",
          )
          .run(nextHash, now, project.id, key.environment);
        return;
      }
      if (key.forwarding.mode !== "disabled")
        throw new Error("new keys require disabled forwarding");
      if (!existingProject)
        database
          .prepare(
            "INSERT INTO projects(id,slug,name,enabled,created_at,updated_at) VALUES(?,?,?,1,?,?)",
          )
          .run(project.id, project.slug, project.name, now, now);
      database
        .prepare(
          `INSERT INTO project_ingest_keys(project_id,environment,public_key_hash,cors_origins_json,
      forwarding_mode,webhook_mode,created_at,updated_at) VALUES(?,?,?,?,'disabled','disabled',?,?)`,
        )
        .run(
          project.id,
          key.environment,
          nextHash,
          JSON.stringify(key.allowedOrigins),
          now,
          now,
        );
    })
    .immediate();
}

// docker exec connects stdin asynchronously. A synchronous read on fd 0 may
// see EAGAIN before the preparation process (or protected file) has arrived.
export async function readPreparedReceipt(input) {
  try {
    let count = 0;
    const chunks = [];
    for await (const chunk of input) {
      const bytes = Buffer.from(chunk);
      count += bytes.length;
      if (count > 16_384) throw new Error();
      chunks.push(bytes);
    }
    const receipt = JSON.parse(Buffer.concat(chunks).toString("utf8"));
    if (
      receipt === null ||
      typeof receipt !== "object" ||
      Array.isArray(receipt)
    )
      throw new Error();
    return receipt;
  } catch {
    throw new Error("invalid prepared key file");
  }
}

if (
  process.argv[1] &&
  pathToFileURL(resolve(process.argv[1])).href === import.meta.url
) {
  try {
    if (process.argv[2] === "create-project") {
      await runCreateRuntimeProject(process.argv.slice(3));
    } else if (
      ["prepare-runtime-key", "apply-runtime-key"].includes(process.argv[2])
    ) {
      await runRuntimeKeyCommand(process.argv[2], process.argv.slice(3));
    } else await runExistingCommand();
  } catch (error) {
    process.stderr.write(
      `${error instanceof Error ? error.message : "Key change failed"}\n`,
    );
    process.exitCode = 1;
  }
}

async function runExistingCommand() {
  const { values, positionals } = parseArgs({
    allowPositionals: true,
    options: {
      database: { type: "string" },
      config: { type: "string" },
      key: { type: "string" },
    },
  });
  const [command] = positionals;
  if (
    positionals.length !== 1 ||
    !values.database ||
    !values.config ||
    !["add", "rotate", "revoke", "apply"].includes(command) ||
    (command === "apply" ? values.key !== undefined : !values.key)
  ) {
    throw new Error(
      "expected add|rotate|revoke --key ID, or apply, with --database and --config",
    );
  }
  const config = JSON.parse(readFileSync(values.config, "utf8"));
  const database = openAdminDatabase(values.database);
  try {
    if (command === "apply") {
      const receipt = await readPreparedReceipt(process.stdin);
      applyKeyChange(database, config, receipt);
      process.stdout.write(
        receipt.revokedHash === undefined
          ? "Prepared ingest key is active.\n"
          : "Ingest key revoked.\n",
      );
    } else {
      const receipt = prepareKeyChange(database, config, values.key, command);
      writeFileSync(process.stdout.fd, JSON.stringify(receipt) + "\n");
    }
  } finally {
    database.close();
  }
}

async function runRuntimeKeyCommand(command, args) {
  try {
    const { values } = parseArgs({
      args,
      options: {
        database: { type: "string" },
        config: { type: "string" },
        "project-id": { type: "string" },
        action: { type: "string" },
        out: { type: "string" },
      },
    });
    if (!values.database || !values.config) throw new Error();
    const configuration = JSON.parse(readFileSync(values.config, "utf8"));
    const database = openAdminDatabase(values.database);
    try {
      if (command === "prepare-runtime-key") {
        if (!values["project-id"] || !values.action || !values.out)
          throw new Error();
        const receipt = prepareRuntimeKeyChange(
          database,
          configuration,
          values["project-id"],
          values.action,
        );
        await writeProtectedRuntimeReceipt(values.out, receipt);
      } else {
        if (values["project-id"] || values.action || values.out)
          throw new Error();
        applyRuntimeKeyChange(
          database,
          configuration,
          await readPreparedReceipt(process.stdin),
        );
      }
    } finally {
      database.close();
    }
  } catch {
    throw new Error("Runtime staging key authority or receipt does not match.");
  }
  process.stdout.write("Protected runtime staging key operation completed.\n");
}
