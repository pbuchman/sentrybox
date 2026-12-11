// Evaluated on stdin inside each image so imports resolve to that runtime.
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { fingerprintEvent } from "@sentrybox/domain";
import { normalizeEvent } from "@sentrybox/protocol";
import { openDatabase } from "./dist/src/storage/database.js";
import { EventRepository } from "./dist/src/storage/event-repository.js";
import { IssueRepository } from "./dist/src/storage/issue-repository.js";
import { ProjectRepository } from "./dist/src/storage/project-repository.js";
import {
  CURRENT_MIGRATION_VERSION,
  migrateDatabase,
} from "./dist/src/storage/migrate.js";

const db = openDatabase("/data/error-hub.sqlite");
const projects = new ProjectRepository(db);
const issues = new IssueRepository(db);
const events = new EventRepository(db);
const now = new Date().toISOString();
const key = "schema-rehearsal-fixture";
const origin = "https://fixture.invalid";
const message = "checkpoint event";
const eventId = (sequence) => sequence.toString(16).padStart(32, "0");
const accounting =
  CURRENT_MIGRATION_VERSION >= 6
    ? await import("./dist/src/retention/accounting.js")
    : null;

function recordEvent(sequence) {
  const input = {
    event_id: eventId(sequence),
    timestamp: now,
    environment: "fixture",
    level: "error",
    message,
    exception: { values: [{ type: "Error", value: message }] },
  };
  const normalized = normalizeEvent(input, now);
  assert(normalized.accepted);
  const result = issues.recordOccurrence({
    projectId: 1,
    event: normalized.event,
    fingerprint: fingerprintEvent(input),
    buildOutbox: () => ({
      mode: "disabled",
      deliveryId: randomUUID(),
      targetUrl: null,
      secretRef: null,
      signature: null,
      body: Buffer.from("{}"),
    }),
  });
  assert.equal(result.issueId, 1);
  assert.equal(result.duplicate, false);
}

function verifyRows(expectedCount) {
  assert.equal(
    db.pragma("user_version", { simple: true }),
    CURRENT_MIGRATION_VERSION,
  );
  const issue = issues.getById(1);
  assert.equal(issue.title, message);
  assert.equal(issue.status, "unresolved");
  assert.equal(issue.occurrenceCount, expectedCount);
  assert.equal(
    db.prepare("SELECT COUNT(*) FROM events").pluck().get(),
    expectedCount,
  );

  let compressedBytes = 0;
  for (let sequence = 1; sequence <= expectedCount; sequence++) {
    const event = events.getByProjectAndEventId(1, eventId(sequence));
    assert.equal(event.issueId, issue.id);
    assert.equal(event.payload.id, eventId(sequence));
    assert.equal(event.payload.exception?.value, message);
    assert.equal(event.payload.environment, "fixture");
    compressedBytes += event.compressedPayloadBytes;
  }
  if (accounting !== null) {
    assert.equal(
      accounting.readRetentionStorageAccounting(db).logicalPayloadBytes,
      compressedBytes,
    );
  }
  const credential = projects.verifyIngestKey(1, key);
  assert.equal(credential.projectSlug, "fixture");
  assert.equal(credential.environment, "fixture");
  assert.deepEqual(credential.allowedOrigins, [origin]);
  assert.equal(credential.forwardingMode, "disabled");
  assert.equal(credential.webhookMode, "disabled");
}

try {
  switch (process.argv[2]) {
    case "seed":
      migrateDatabase(db);
      projects.create({
        id: 1,
        slug: "fixture",
        name: "Fixture",
        enabled: true,
        createdAt: now,
      });
      projects.setIngestKey({
        projectId: 1,
        environment: "fixture",
        publicKey: key,
        allowedOrigins: [origin],
        forwardingMode: "disabled",
        forwardingSecretRef: null,
        webhookMode: "disabled",
        webhookTargetUrl: null,
        webhookSecretRef: null,
        enabledAt: null,
      });
      recordEvent(1);
      recordEvent(2);
      if (accounting !== null) {
        assert.equal(
          accounting.reconcileRetentionAccountingStep(db, 1).complete,
          false,
        );
      }
      break;
    case "post-upgrade": {
      if (Number(process.env.REHEARSAL_PREVIOUS_SCHEMA) >= 6) {
        const progress = db
          .prepare(
            "SELECT reconciliation_cursor_id, reconciliation_max_event_id FROM retention_accounting WHERE singleton = 1",
          )
          .get();
        assert.deepEqual(progress, {
          reconciliation_cursor_id: 1,
          reconciliation_max_event_id: 2,
        });
      }
      recordEvent(3);
      verifyRows(3);
      if (accounting !== null) {
        let step;
        for (let i = 0; i < 3 && !step?.complete; i++) {
          step = accounting.reconcileRetentionAccountingStep(db, 1);
        }
        assert(
          step.complete,
          "interrupted retention reconciliation must converge",
        );
      }
      break;
    }
    case "inspect-preserved":
      verifyRows(3);
      console.log(CURRENT_MIGRATION_VERSION);
      break;
    case "inspect":
      verifyRows(2);
      assert.equal(events.getByProjectAndEventId(1, eventId(3)), null);
      console.log(CURRENT_MIGRATION_VERSION);
      break;
    default:
      throw new Error("unknown fixture operation");
  }
} finally {
  db.close();
}
