import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { randomBytes } from "node:crypto";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";

const source = (path) => readFileSync(new URL(path, import.meta.url), "utf8");

test("keeps probe credentials out of process arguments", (t) => {
  const directory = mkdtempSync(join(tmpdir(), "worker-probe-"));
  t.after(() => rmSync(directory, { recursive: true, force: true }));
  const testToken = randomBytes(32).toString("base64url");
  const header = join(directory, "probe-worker.header");
  writeFileSync(header, `Authorization: Bearer ${testToken}\n`, {
    mode: 0o600,
  });
  writeFileSync(
    join(directory, "curl"),
    `#!/bin/sh
case "$*" in *--output*) printf 401; exit 0;; esac
printf '%s\\n' "$@" > "$CREDENTIALS_DIRECTORY/args"
printf '%s\\n' '{"role":"worker","status":"ready"}' 200
`,
    { mode: 0o700 },
  );
  const run = spawnSync(
    "bash",
    ["wait-worker-endpoint.sh", "relay.example.ts.net:18442"],
    {
      cwd: new URL(".", import.meta.url),
      env: {
        PATH: `${directory}:${process.env.PATH}`,
        CREDENTIALS_DIRECTORY: directory,
      },
      encoding: "utf8",
      timeout: 5000,
    },
  );
  assert.equal(run.status, 0);
  const argv = readFileSync(join(directory, "args"), "utf8")
    .trimEnd()
    .split("\n");
  assert.equal(argv.join(" ").includes(testToken), false);
  assert.equal((run.stderr + run.stdout).includes(testToken), false);
  assert.equal(argv[argv.indexOf("--header") + 1], `@${header}`);
  assert.equal(argv[0], "--disable");
  assert.ok(!argv.includes("--location"));
  assert.match(
    source("sentrybox-worker-relay.service"),
    /^LoadCredential=probe-worker\.header:\/etc\/sentrybox\/probes\/probe-worker\.header$/mu,
  );
});

test("separates authentication state from event backups", () => {
  const backup = source("backup.sh")
    .split("\n")
    .filter((line) => line.includes("--mount"))
    .join("\n");
  assert.match(backup, /src=\$\{error_hub_data_directory\},dst=\/data/u);
  assert.doesNotMatch(
    backup,
    /src=\$\{error_hub_service_root\}|sessions|sentrybox-auth|probes\//u,
  );
  const compose = source("compose.yaml");
  assert.match(compose, /ERROR_HUB_SESSION_PATH: \/sessions\/sessions.sqlite/u);
  assert.match(
    compose,
    /source: \/var\/lib\/sentrybox\/sessions\s+target: \/sessions/u,
  );
});

test("publishes the local starter only on host loopback", () => {
  const starter = source("../standalone/compose.yaml");
  assert.match(starter, /ERROR_HUB_AUTH_MODE: local/u);
  assert.doesNotMatch(starter.split("  proxy:")[0], /ports:/u);
  const ports = starter.match(/    ports:\n((?:      - .*\n)+)/u)?.[1];
  assert.deepEqual(ports?.trim().split(/\n\s*/u), [
    "- 127.0.0.1:${SENTRYBOX_INGEST_PORT:-8443}:8443",
    "- 127.0.0.1:${SENTRYBOX_OPERATOR_PORT:-8444}:8444",
  ]);
});
