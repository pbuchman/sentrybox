import assert from "node:assert/strict";
import { readFileSync, mkdtempSync, rmSync } from "node:fs";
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
  const a = new (openAdminDatabase(":memory:").constructor)(dbPath);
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
