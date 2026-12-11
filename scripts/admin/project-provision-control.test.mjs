import assert from "node:assert/strict";
import { readFileSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { test } from "node:test";
import { openAdminDatabase } from "./generate-project-config.mjs";
import {
  getProvisionControl,
  initializeProvisionControl,
  pauseProvisionControl,
  reopenProvisionControl,
} from "./project-provision-control.mjs";

const old = "a".repeat(64),
  proposed = "b".repeat(64);
const transition = "00000000-0000-4000-8000-000000000001";
const wrong = "00000000-0000-4000-8000-000000000002";
const setup = (t) => {
  const box = mkdtempSync(join(tmpdir(), "sentrybox-fence-")),
    dbPath = join(box, "fixture.sqlite");
  writeFileSync(dbPath, "", { flag: "wx", mode: 0o600 });
  const a = openAdminDatabase(dbPath);
  a.exec(
    readFileSync(
      new URL(
        "../../apps/server/src/storage/migrations/001_initial.sql",
        import.meta.url,
      ),
      "utf8",
    ),
  );
  a.exec(
    readFileSync(
      new URL(
        "../../apps/server/src/storage/migrations/009_runtime_project_provisions.sql",
        import.meta.url,
      ),
      "utf8",
    ),
  );
  const b = openAdminDatabase(dbPath);
  a.pragma("busy_timeout = 25");
  b.pragma("busy_timeout = 25");
  t.after(() => {
    a.close();
    b.close();
    rmSync(box, { recursive: true, force: true });
  });
  return { a, b };
};
test("shared SQLite writer lock and exact mounted digest + nonce govern reopening", (t) => {
  const { a, b } = setup(t);
  assert.equal(getProvisionControl(a), null);
  assert.throws(() => initializeProvisionControl(a, old, proposed, () => {}));
  initializeProvisionControl(a, old, old, () => {});
  assert.throws(() => initializeProvisionControl(a, old, old, () => {}));
  a.exec("BEGIN IMMEDIATE");
  assert.throws(() => pauseProvisionControl(b, old, transition), /locked/u);
  a.exec("COMMIT");
  pauseProvisionControl(b, old, transition);
  assert.equal(getProvisionControl(a).state, "paused");
  assert.throws(() =>
    reopenProvisionControl(a, old, wrong, proposed, proposed, () => {}),
  );
  assert.throws(() =>
    reopenProvisionControl(a, old, transition, proposed, old, () => {}),
  );
  assert.throws(() =>
    reopenProvisionControl(a, old, transition, proposed, proposed, () => {
      throw new Error("invalid bindings");
    }),
  );
  assert.equal(getProvisionControl(b).state, "paused");
  reopenProvisionControl(a, old, transition, proposed, proposed, () => {});
  assert.deepEqual(getProvisionControl(b), {
    state: "ready",
    manifest_sha256: proposed,
    transition_id: null,
  });
  assert.throws(() => pauseProvisionControl(b, old, transition));
});

test("first admission rejects missing control with historical receipts and preserves ingest", (t) => {
  const { a, b } = setup(t);
  a.exec(`
    INSERT INTO projects(id,slug,name,created_at,updated_at)
      VALUES(9,'historical','Historical','2026-12-11T00:00:00.000Z','2026-12-11T00:00:00.000Z');
    INSERT INTO project_ingest_keys(id,project_id,environment,public_key_hash,cors_origins_json,forwarding_mode,webhook_mode,created_at,updated_at)
      VALUES(3,9,'staging',zeroblob(32),'[]','disabled','disabled','2026-12-11T00:00:00.000Z','2026-12-11T00:00:00.000Z');
    INSERT INTO runtime_project_provisions(operation_id,project_id,key_id,request_fingerprint,derivation_version,issued_key_hash,receiver_origin_hash,created_at,current_key_hash)
      VALUES('00000000-0000-4000-8000-000000000003',9,3,'${old}',1,zeroblob(32),'${old}','2026-12-11T00:00:00.000Z',zeroblob(32));
  `);
  assert.equal(getProvisionControl(a), null);
  const receipts = b.prepare("SELECT * FROM runtime_project_provisions").all();
  const keys = b.prepare("SELECT * FROM project_ingest_keys").all();
  assert.throws(() => initializeProvisionControl(a, old, old, () => {}));
  assert.equal(getProvisionControl(b), null);
  assert.deepEqual(
    b.prepare("SELECT * FROM runtime_project_provisions").all(),
    receipts,
  );
  assert.deepEqual(b.prepare("SELECT * FROM project_ingest_keys").all(), keys);
});
