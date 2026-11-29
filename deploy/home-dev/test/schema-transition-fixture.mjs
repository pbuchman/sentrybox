// Evaluated on stdin inside each image so imports resolve to that runtime.
import assert from "node:assert/strict";
import { openDatabase } from "./dist/src/storage/database.js";
import {
  CURRENT_MIGRATION_VERSION,
  migrateDatabase,
} from "./dist/src/storage/migrate.js";

const db = openDatabase("/data/error-hub.sqlite");
const now = new Date().toISOString();
const fingerprint = "1".repeat(64);
try {
  switch (process.argv[2]) {
    case "seed":
      migrateDatabase(db);
      db.prepare(
        "INSERT INTO projects VALUES (1, 'fixture', 'Fixture', 1, ?, ?)",
      ).run(now, now);
      db.prepare(
        `INSERT INTO project_ingest_keys(project_id,environment,public_key_hash,cors_origins_json,
        forwarding_mode,webhook_mode,created_at,updated_at) VALUES (1,'fixture',?,?,'disabled','disabled',?,?)`,
      ).run(Buffer.alloc(32, 17), '["https://fixture.invalid"]', now, now);
      db.prepare(
        `INSERT INTO issues(project_id,fingerprint_version,fingerprint,fingerprint_explanation_json,
        title,status,generation,occurrence_count,first_seen,last_seen,last_received_at,highest_level,created_at,updated_at)
        VALUES (1,1,?,'[]','checkpoint issue','unresolved',1,1,?,?,?,'error',?,?)`,
      ).run(fingerprint, now, now, now, now, now);
      db.prepare(
        `INSERT INTO events(event_id,issue_id,project_id,issue_generation,environment,level,title,occurred_at,
        received_at,fingerprint_version,fingerprint,payload_gzip,payload_bytes,compressed_payload_bytes,truncated)
        VALUES ('original',1,1,1,'fixture','error','checkpoint event',?,?,1,?,X'01',1,1,0)`,
      ).run(now, now, fingerprint);
      break;
    case "post-upgrade":
      db.prepare(
        "UPDATE events SET title = 'written after upgrade' WHERE event_id = 'original'",
      ).run();
      assert.equal(
        db.prepare("SELECT title FROM events").pluck().get(),
        "written after upgrade",
      );
      break;
    case "inspect":
      assert.equal(
        db.pragma("user_version", { simple: true }),
        CURRENT_MIGRATION_VERSION,
      );
      assert.deepEqual(
        db.prepare("SELECT title,status,occurrence_count FROM issues").all(),
        [
          {
            title: "checkpoint issue",
            status: "unresolved",
            occurrence_count: 1,
          },
        ],
      );
      assert.deepEqual(db.prepare("SELECT event_id,title FROM events").all(), [
        { event_id: "original", title: "checkpoint event" },
      ]);
      assert.deepEqual(
        db
          .prepare(
            "SELECT environment,hex(public_key_hash) AS key,cors_origins_json,webhook_mode FROM project_ingest_keys",
          )
          .all(),
        [
          {
            environment: "fixture",
            key: "11".repeat(32),
            cors_origins_json: '["https://fixture.invalid"]',
            webhook_mode: "disabled",
          },
        ],
      );
      console.log(CURRENT_MIGRATION_VERSION);
      break;
    default:
      throw new Error("unknown fixture operation");
  }
} finally {
  db.close();
}
