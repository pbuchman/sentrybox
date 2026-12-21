import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import {
  chmodSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  realpathSync,
  rmSync,
  statSync,
  symlinkSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import process from "node:process";
import { test } from "node:test";
import { fileURLToPath, URL } from "node:url";

const script = fileURLToPath(new URL("./issue-machine.mjs", import.meta.url));

function run(...args) {
  return spawnSync(process.execPath, [script, ...args], { encoding: "utf8" });
}

function fixture(t) {
  const directory = mkdtempSync(
    join(realpathSync(tmpdir()), "sentrybox-issuer-"),
  );
  t.after(() => rmSync(directory, { recursive: true, force: true }));
  return directory;
}

function readEntries(path) {
  return JSON.parse(readFileSync(path, "utf8"));
}

function assertProtected(path) {
  const file = statSync(path);
  assert.equal(file.mode & 0o7777, 0o600);
  assert.equal(file.uid, process.getuid());
}

function assertToken(token, output) {
  assert.match(token, /^[A-Za-z0-9_-]{43}$/u);
  assert.equal(output.stdout.includes(token), false);
  assert.equal(output.stderr.includes(token), false);
}

test("issues independent credentials and atomically stages rotation", (t) => {
  const directory = fixture(t);
  const registry = join(directory, "machines.json");
  const oldPath = join(directory, "old");
  const newPath = join(directory, "new");
  const args = ["--registry", registry, "--id", "mac", "--client", "skill"];
  const first = run(...args, "--output", oldPath);
  assert.equal(first.status, 0, first.stderr);
  const previous = statSync(registry);
  const second = run(...args, "--output", newPath);
  assert.equal(second.status, 0, second.stderr);
  assert.notEqual(statSync(registry).ino, previous.ino);

  const oldToken = readFileSync(oldPath, "utf8").trimEnd();
  const newToken = readFileSync(newPath, "utf8").trimEnd();
  assertToken(oldToken, first);
  assertToken(newToken, second);
  assert.notEqual(oldToken, newToken);
  assert.deepEqual(
    readEntries(registry),
    [oldToken, newToken].map((token) => ({
      id: "mac",
      client: "skill",
      digest: createHash("sha256").update(token).digest("hex"),
    })),
  );
  for (const path of [oldPath, newPath, registry]) assertProtected(path);
});

test("merges and retires protected records without the client token", (t) => {
  const hostDir = fixture(t);
  const macDir = fixture(t);
  const tokenPath = join(macDir, "token");
  const record = join(macDir, "mac.json");
  const copiedRecord = join(hostDir, "mac.json");
  const registry = join(hostDir, "machines.json");
  const issue = run(
    "--record",
    record,
    "--id",
    "mac",
    "--client",
    "skill",
    "--output",
    tokenPath,
  );
  assert.equal(issue.status, 0, issue.stderr);
  assertProtected(record);
  writeFileSync(copiedRecord, readFileSync(record), { mode: 0o600 });
  const merge = run("--registry", registry, "--import-record", copiedRecord);
  assert.equal(merge.status, 0, merge.stderr);
  assert.deepEqual(readEntries(registry), readEntries(record));

  const retry = run("--registry", registry, "--import-record", copiedRecord);
  assert.notEqual(retry.status, 0);
  assert.deepEqual(readEntries(registry), readEntries(record));

  const retire = run("--registry", registry, "--remove-record", copiedRecord);
  assert.equal(retire.status, 0, retire.stderr);
  assert.deepEqual(readEntries(registry), []);
});

test("writes a curl header for a dedicated probe", (t) => {
  const directory = fixture(t);
  const header = join(directory, "header");
  const registry = join(directory, "machines.json");
  const result = run(
    "--registry",
    registry,
    "--id",
    "probe-worker",
    "--client",
    "probe",
    "--output",
    header,
    "--format",
    "header",
  );
  assert.equal(result.status, 0, result.stderr);
  assertProtected(header);
  const [line, end] = readFileSync(header, "utf8").split("\n");
  assert.equal(end, "");
  const prefix = "Authorization: Bearer ";
  assert.equal(line.startsWith(prefix), true);
  assertToken(line.slice(prefix.length), result);
  assert.equal(readEntries(registry)[0].id, "probe-worker");
});

test("rejects unsafe output and registry files without leaking input", (t) => {
  const directory = fixture(t);
  const registry = join(directory, "machines.json");
  const token = join(directory, "token");
  const existing = join(directory, "existing");
  writeFileSync(existing, "fictional-test-value", { mode: 0o600 });
  symlinkSync(existing, token);
  const args = ["--registry", registry, "--id", "mac", "--client", "skill"];
  const failure = run(...args, "--output", token);
  assert.equal(failure.status, 1);
  assert.equal(existsSync(registry), false);
  assert.equal(readFileSync(token, "utf8"), "fictional-test-value");

  writeFileSync(registry, '{"fictional-test-value":', { mode: 0o600 });
  const output = join(directory, "new-token");
  const malformed = run(...args, "--output", output);
  assert.equal(malformed.status, 1);
  assert.equal(existsSync(output), false);
  assert.equal(malformed.stdout, "");
  assert.equal(
    malformed.stderr,
    "Could not update SentryBox machine credentials.\n",
  );

  chmodSync(directory, 0o750);
  const insecure = run(...args, "--output", output);
  assert.equal(insecure.status, 1);
  assert.equal(existsSync(output), false);
});

test("preserves the registry and output on conflicting updates", (t) => {
  const directory = fixture(t);
  const registry = join(directory, "machines.json");
  const output = join(directory, "token");
  const record = join(directory, "record");
  const args = ["--id", "mac", "--client", "skill", "--output", output];
  writeFileSync(registry, "[]\n", { mode: 0o600 });
  mkdirSync(`${registry}.lock`, { mode: 0o700 });
  writeFileSync(record, "[]\n", { mode: 0o600 });

  assert.equal(run("--registry", registry, ...args).status, 1);
  assert.equal(readFileSync(registry, "utf8"), "[]\n");
  assert.equal(existsSync(output), false);

  assert.equal(run("--record", record, ...args).status, 1);
  assert.equal(readFileSync(record, "utf8"), "[]\n");
  assert.equal(existsSync(output), false);
});

test("rejects output paths through a symlinked grandparent", (t) => {
  const directory = fixture(t);
  const actual = join(directory, "actual");
  const alias = join(directory, "alias");
  mkdirSync(actual);
  mkdirSync(join(actual, "protected"), { mode: 0o700 });
  symlinkSync(actual, alias);

  const registry = join(directory, "machines.json");
  const result = run(
    "--registry",
    registry,
    "--id",
    "mac",
    "--client",
    "skill",
    "--output",
    join(alias, "protected", "token"),
  );
  assert.equal(result.status, 1);
  assert.equal(existsSync(registry), false);
  assert.equal(existsSync(join(actual, "protected", "token")), false);
});
