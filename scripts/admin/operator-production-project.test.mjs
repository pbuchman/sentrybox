import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { spawnSync } from "node:child_process";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import {
  applyProjectConfiguration,
  openAdminDatabase,
} from "./generate-project-config.mjs";
import { productionProject } from "./operator-production-project.mjs";
import { verifyRuntimeProjectPartition } from "./runtime-project-bindings.mjs";
import { prepareRuntimeKeyChange } from "./runtime-project-key-change.mjs";

const configPath = new URL(
  "../../deploy/home-dev/config.example.json",
  import.meta.url,
);
const bytes = readFileSync(configPath);
const config = JSON.parse(bytes.toString("utf8"));
const sha = createHash("sha256").update(bytes).digest("hex");
const scope = {
  id: 33,
  slug: "example-production-backend",
  name: "Synthetic Backend",
  publicOrigin: config.publicBaseUrl,
  manifestSha256: sha,
  seed: "3a".repeat(32),
};
const operation = "00000000-0000-4000-8000-000000000033";
const otherOp = "00000000-0000-4000-8000-000000000034";
function fixture(t) {
  const d = mkdtempSync(join(tmpdir(), "sentrybox-production-fixture-"));
  const file = join(d, "fixture.sqlite");
  writeFileSync(file, "", { mode: 0o600, flag: "wx" });
  const db = openAdminDatabase(file);
  for (const migration of [
    "001_initial",
    "009_runtime_project_provisions",
    "010_operator_production_projects",
  ]) {
    db.exec(
      readFileSync(
        new URL(
          "../../apps/server/src/storage/migrations/" + migration + ".sql",
          import.meta.url,
        ),
        "utf8",
      ),
    );
  }
  applyProjectConfiguration({
    database: db,
    configuration: config,
    createdAt: "2026-01-01T00:00:00.000Z",
  });
  t.after(() => {
    db.close();
    rmSync(d, { recursive: true, force: true });
  });
  return { db, file };
}
const act = (db, command, op, candidate = scope) =>
  productionProject(db, config, sha, candidate, command, op);

test("production remains unowned without reservation; exact scope owns only one prod key and can disable it", (t) => {
  const { db } = fixture(t);
  const oldProjects = db.prepare("SELECT * FROM projects ORDER BY id").all();
  assert.throws(() => act(db, "issue", operation), /authority/);
  assert.throws(
    () =>
      act(db, "reserve", undefined, {
        ...scope,
        manifestSha256: "a".repeat(64),
      }),
    /authority/,
  );
  assert.deepEqual(act(db, "reserve"), { state: "reserved" });
  assert.deepEqual(
    db.prepare("SELECT * FROM projects ORDER BY id").all(),
    oldProjects,
  );
  assert.throws(
    () => act(db, "issue", operation, { ...scope, seed: "7a".repeat(32) }),
    /authority/,
  );
  const receipt = act(db, "issue", operation);
  assert.deepEqual(act(db, "issue", operation), receipt);
  assert.throws(() => act(db, "issue", otherOp), /authority/);
  assert.equal(receipt.environment, "prod");
  assert.doesNotMatch(
    JSON.stringify(
      db.prepare("SELECT * FROM operator_production_projects").all(),
    ),
    new RegExp(new URL(receipt.dsn).username),
  );
  assert.equal(
    db.prepare("SELECT count(*) FROM runtime_project_provisions").pluck().get(),
    0,
  );
  assert.deepEqual(
    [...verifyRuntimeProjectPartition(db, config).runtimeProjects],
    [scope.id],
  );
  assert.throws(() =>
    prepareRuntimeKeyChange(db, config, String(scope.id), "rotate"),
  );
  assert.deepEqual(act(db, "disable", operation), { state: "disabled" });
  assert.deepEqual(act(db, "disable", operation), { state: "disabled" });
  assert.throws(() => act(db, "issue", operation), /authority/);
  assert.deepEqual(
    db.prepare("SELECT * FROM projects WHERE id<>? ORDER BY id").all(scope.id),
    oldProjects,
  );
  assert.equal(
    db.prepare("SELECT enabled FROM projects WHERE id=?").pluck().get(scope.id),
    0,
  );
  verifyRuntimeProjectPartition(db, config);
  db.prepare(
    "UPDATE project_ingest_keys SET webhook_mode='disabled',webhook_target_url='https://invalid.example' WHERE project_id=?",
  ).run(scope.id);
  assert.throws(() => verifyRuntimeProjectPartition(db, config), /invalid/);
});

test("legacy paused state does not block approved operations or override manifest checks", (t) => {
  const { db } = fixture(t);
  const oldManifest = "b".repeat(64);
  db.prepare(
    "INSERT INTO runtime_project_provision_control VALUES(1,'paused',?,?)",
  ).run(oldManifest, otherOp);
  act(db, "reserve");
  assert.throws(
    () =>
      act(db, "issue", operation, { ...scope, manifestSha256: oldManifest }),
    /authority/,
  );
  assert.equal(act(db, "issue", operation).state, "active");
  assert.equal(act(db, "disable", operation).state, "disabled");
});

test("real abrupt process death before COMMIT rolls back; after COMMIT exact retry returns original key", (t) => {
  const { db, file } = fixture(t);
  act(db, "reserve");
  const code = `
    import {openAdminDatabase} from "./scripts/admin/generate-project-config.mjs";
    import {productionProject} from "./scripts/admin/operator-production-project.mjs";
    import {readFileSync} from "node:fs";
    const [file,configPath,mode,raw]=process.argv.slice(1);
    const [scope,op]=JSON.parse(raw);
    const db=openAdminDatabase(file);
    if (mode==="before") {
      db.function("close_abruptly",()=>process.kill(process.pid,"SIGKILL"));
      db.exec("CREATE TEMP TRIGGER kill_in_txn AFTER INSERT ON main.project_ingest_keys WHEN NEW.environment='prod' BEGIN SELECT close_abruptly(); END");
    }
    productionProject(db,JSON.parse(readFileSync(configPath,"utf8")),scope.manifestSha256,scope,"issue",op);
    process.kill(process.pid,"SIGKILL");
  `;
  for (const phase of ["before", "after"]) {
    const child = spawnSync(
      process.execPath,
      [
        "--input-type=module",
        "-e",
        code,
        file,
        fileURLToPath(configPath),
        phase,
        JSON.stringify([scope, operation]),
      ],
      {
        cwd: fileURLToPath(new URL("../../", import.meta.url)),
        encoding: "utf8",
      },
    );
    assert.equal(child.signal, "SIGKILL", child.stderr);
    const reopened = openAdminDatabase(file);
    try {
      assert.equal(
        reopened
          .prepare("SELECT state FROM operator_production_projects")
          .pluck()
          .get(),
        phase === "before" ? "reserved" : "active",
      );
      assert.equal(
        reopened
          .prepare(
            "SELECT count(*) FROM project_ingest_keys WHERE project_id=?",
          )
          .pluck()
          .get(scope.id),
        phase === "before" ? 0 : 1,
      );
      if (phase === "after") {
        assert.match(act(reopened, "issue", operation).dsn, /^https:/u);
        assert.throws(() => act(reopened, "issue", otherOp), /authority/);
      }
    } finally {
      reopened.close();
    }
  }
});
