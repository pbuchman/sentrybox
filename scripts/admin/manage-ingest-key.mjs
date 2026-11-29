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
} from "./generate-project-config.mjs";
import { validateProjectConfiguration } from "./validate-project-config.mjs";

function target(configuration, keyId) {
  const config = validateProjectConfiguration(configuration);
  const key = config.ingestKeys.find(({ id }) => id === keyId);
  if (key === undefined) throw new Error("unknown ingest key id");
  const project = config.projects.find(({ id }) => id === key.projectId);
  return { project, key, publicBaseUrl: config.publicBaseUrl };
}

function storedKey(database, projectId, environment) {
  return database
    .prepare(
      "SELECT public_key_hash FROM project_ingest_keys WHERE project_id = ? AND environment = ?",
    )
    .get(projectId, environment);
}

export function prepareKeyChange(database, configuration, keyId, action) {
  const { project, key, publicBaseUrl } = target(configuration, keyId);
  const current = storedKey(database, project.id, key.environment);
  if (action !== "add" && action !== "rotate")
    throw new Error("expected add or rotate");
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
  const { project, key, publicBaseUrl } = target(configuration, receipt.keyId);
  let dsn;
  try {
    dsn = new URL(receipt.dsn);
  } catch {
    throw new Error("invalid prepared DSN");
  }
  if (
    project.id !== receipt.projectId ||
    key.environment !== receipt.environment ||
    !/^[a-f0-9]{32}$/u.test(dsn.username) ||
    dsn.href !== buildDsn(publicBaseUrl, project.id, dsn.username) ||
    (receipt.previousHash !== null &&
      !/^[a-f0-9]{64}$/u.test(receipt.previousHash))
  ) {
    throw new Error("prepared key does not match the configured target");
  }
  const nextHash = hashPublicKey(dsn.username);
  database
    .transaction(() => {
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

if (
  process.argv[1] &&
  pathToFileURL(resolve(process.argv[1])).href === import.meta.url
) {
  try {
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
      !["add", "rotate", "apply"].includes(command) ||
      (command === "apply" ? values.key !== undefined : !values.key)
    ) {
      throw new Error(
        "expected add|rotate --key ID, or apply, with --database and --config",
      );
    }
    const config = JSON.parse(readFileSync(values.config, "utf8"));
    const database = openAdminDatabase(values.database);
    try {
      if (command === "apply") {
        let receipt;
        try {
          receipt = JSON.parse(readFileSync(0, "utf8"));
        } catch {
          throw new Error("invalid prepared key file");
        }
        applyKeyChange(database, config, receipt);
        process.stdout.write("Prepared ingest key is active.\n");
      } else {
        const receipt = prepareKeyChange(database, config, values.key, command);
        writeFileSync(process.stdout.fd, JSON.stringify(receipt) + "\n");
      }
    } finally {
      database.close();
    }
  } catch (error) {
    process.stderr.write(
      `${error instanceof Error ? error.message : "Key change failed"}\n`,
    );
    process.exitCode = 1;
  }
}
