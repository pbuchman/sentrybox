import { createHash } from "node:crypto";
import {
  constants,
  closeSync,
  fstatSync,
  openSync,
  readFileSync,
} from "node:fs";
import { isAbsolute, resolve } from "node:path";
import { pathToFileURL } from "node:url";
import { parseArgs } from "node:util";
import {
  openAdminDatabase,
  validateStoredProjectConfiguration,
} from "./generate-project-config.mjs";

const digest = /^[a-f0-9]{64}$/u;
const nonce = /^[a-zA-Z0-9_-]{16,128}$/u;
const rejected = () =>
  new Error("Project provisioning control proof was not accepted.");

export function getProvisionControl(database) {
  const hasTable = database
    .prepare(
      "SELECT 1 FROM sqlite_schema WHERE type='table' AND name='runtime_project_provision_control'",
    )
    .get();
  if (!hasTable) {
    if (
      database
        .prepare("SELECT 1 FROM schema_migrations WHERE version >= 9")
        .get()
    )
      throw rejected();
    return null;
  }
  const row = database
    .prepare(
      "SELECT state,manifest_sha256,transition_id FROM runtime_project_provision_control WHERE singleton=1",
    )
    .get();
  if (!row) return null;
  if (
    !digest.test(row.manifest_sha256) ||
    !(
      (row.state === "ready" && row.transition_id === null) ||
      (row.state === "paused" && nonce.test(row.transition_id ?? ""))
    )
  )
    throw rejected();
  return row;
}
function durableWrite(database) {
  database.pragma("synchronous = FULL");
  if (database.pragma("synchronous", { simple: true }) !== 2) throw rejected();
  return database;
}
export function initializeProvisionControl(
  database,
  expected,
  mounted,
  verify,
) {
  if (!digest.test(expected) || expected !== mounted) throw rejected();
  durableWrite(database)
    .transaction(() => {
      if (getProvisionControl(database) !== null) throw rejected();
      // Init is first activation, not recovery of a missing control row.
      if (
        database
          .prepare("SELECT 1 FROM runtime_project_provisions LIMIT 1")
          .get()
      )
        throw rejected();
      verify();
      if (
        database
          .prepare(
            "INSERT INTO runtime_project_provision_control(singleton,state,manifest_sha256,transition_id) VALUES(1,'ready',?,NULL)",
          )
          .run(expected).changes !== 1
      )
        throw rejected();
    })
    .immediate();
}
export function pauseProvisionControl(database, expected, transition) {
  if (!digest.test(expected) || !nonce.test(transition)) throw rejected();
  durableWrite(database)
    .transaction(() => {
      if (
        database
          .prepare(
            "UPDATE runtime_project_provision_control SET state='paused',transition_id=? WHERE singleton=1 AND state='ready' AND manifest_sha256=? AND transition_id IS NULL",
          )
          .run(transition, expected).changes !== 1
      )
        throw rejected();
    })
    .immediate();
}
export function reopenProvisionControl(
  database,
  previous,
  transition,
  expected,
  mounted,
  verify,
) {
  if (
    !digest.test(previous) ||
    !digest.test(expected) ||
    expected !== mounted ||
    !nonce.test(transition)
  )
    throw rejected();
  durableWrite(database)
    .transaction(() => {
      const row = getProvisionControl(database);
      if (
        row?.state !== "paused" ||
        row.manifest_sha256 !== previous ||
        row.transition_id !== transition
      )
        throw rejected();
      verify();
      if (
        database
          .prepare(
            "UPDATE runtime_project_provision_control SET state='ready',manifest_sha256=?,transition_id=NULL WHERE singleton=1 AND state='paused' AND manifest_sha256=? AND transition_id=?",
          )
          .run(expected, previous, transition).changes !== 1
      )
        throw rejected();
    })
    .immediate();
}

function mountedManifest(path) {
  if (!path || !isAbsolute(path) || path !== resolve(path)) throw rejected();
  const fd = openSync(
    path,
    constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK,
  );
  try {
    const info = fstatSync(fd);
    if (
      !info.isFile() ||
      info.nlink !== 1 ||
      info.size < 1 ||
      info.size > 262144
    )
      throw rejected();
    const raw = readFileSync(fd);
    if (raw.length !== info.size) throw rejected();
    return {
      configuration: JSON.parse(
        new TextDecoder("utf-8", { fatal: true }).decode(raw),
      ),
      sha: createHash("sha256").update(raw).digest("hex"),
    };
  } finally {
    closeSync(fd);
  }
}

export function runProvisionControl(argv) {
  const [command, ...args] = argv;
  const { values } = parseArgs({
    args,
    options: {
      database: { type: "string" },
      config: { type: "string" },
      "mounted-sha256": { type: "string" },
      "previous-sha256": { type: "string" },
      "transition-id": { type: "string" },
    },
  });
  if (
    !values.database ||
    !isAbsolute(values.database) ||
    values.database !== resolve(values.database)
  )
    throw rejected();
  const database = openAdminDatabase(values.database);
  try {
    if (command === "inspect") {
      const row = getProvisionControl(database);
      return row === null
        ? "absent"
        : [
            row.state,
            row.manifest_sha256,
            ...(row.transition_id ? [row.transition_id] : []),
          ].join(" ");
    }
    if (command === "pause") {
      pauseProvisionControl(
        database,
        values["previous-sha256"],
        values["transition-id"],
      );
      return "paused";
    }
    if (command !== "init" && command !== "reopen") throw rejected();
    const expected = values["mounted-sha256"];
    const { configuration, sha } = mountedManifest(values.config);
    const verify = () =>
      validateStoredProjectConfiguration({
        database,
        configuration,
        expectedWebhookMode: "disabled",
        incrementalMixed: configuration.version === 3,
        allowCurrentDelivery: configuration.version !== 2,
      });
    if (command === "init")
      initializeProvisionControl(database, expected, sha, verify);
    else
      reopenProvisionControl(
        database,
        values["previous-sha256"],
        values["transition-id"],
        expected,
        sha,
        verify,
      );
    return "ready";
  } finally {
    database.close();
  }
}

if (
  process.argv[1] &&
  pathToFileURL(resolve(process.argv[1])).href === import.meta.url
) {
  try {
    process.stdout.write(runProvisionControl(process.argv.slice(2)) + "\n");
  } catch {
    process.stderr.write(
      "Project provisioning control proof was not accepted.\n",
    );
    process.exitCode = 1;
  }
}
