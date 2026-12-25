import { environmentFingerprintV2 } from "@sentrybox/domain";
import { mkdtempSync, readFileSync, readdirSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, expect, it } from "vitest";
import { openDatabase, type ErrorHubDatabase } from "./database.js";
import {
  type DotDecision,
  finishDecision,
  reserveDecision,
} from "./dot-assignments.js";

const input: DotDecision = {
  assignmentId: "10000000-0000-4000-8000-000000000001",
  id: "00000000-0000-4000-8000-000000000001",
  ownerKey: "a".repeat(43),
  bindingVersion: 1,
  recipientVersion: 1,
  projectId: 1,
  environment: "dev",
  issueId: 1,
  generation: 1,
  eventRowId: 1,
  eventId: "occurrence",
  instructions: null,
  createdAt: "2026-12-25T10:00:00.000Z",
};
const next = {
  ...input,
  assignmentId: "10000000-0000-4000-8000-000000000002",
  id: "00000000-0000-4000-8000-000000000002",
};
const later = "2026-12-25T10:01:00.000Z";
const directory = new URL("./migrations/", import.meta.url);
const databases: ErrorHubDatabase[] = [];
let temp: string;

function connect() {
  const db = openDatabase(join(temp, "events.sqlite"));
  databases.push(db);
  return db;
}

afterEach(() => {
  for (const db of databases.splice(0)) if (db.open) db.close();
  rmSync(temp, { recursive: true, force: true });
});

function legacy() {
  temp = mkdtempSync(join(tmpdir(), "dot-assignments-"));
  const db = connect();
  db.function("environment_fingerprint_v2", environmentFingerprintV2);
  for (const name of readdirSync(directory).sort()) {
    if (name.endsWith(".sql") && name < "016") {
      db.exec(readFileSync(new URL(name, directory), "utf8"));
    }
  }
  db.exec(`
    INSERT INTO projects(id, slug, name, created_at, updated_at) VALUES (1, 'api', 'API', 'now', 'now');
    INSERT INTO issues(project_id, fingerprint_version, fingerprint, fingerprint_explanation_json,
      title, status, generation, occurrence_count, first_seen, last_seen, last_received_at, highest_level, created_at, updated_at)
    VALUES(1, 2, hex(zeroblob(32)), '[]', 'Issue', 'unresolved', 1, 1, 'now', 'now', 'now', 'error', 'now', 'now');
    INSERT INTO events(event_id, issue_id, project_id, issue_generation, environment, level, title,
      occurred_at, received_at, fingerprint_version, fingerprint, payload_gzip, payload_bytes, compressed_payload_bytes, truncated)
    VALUES('occurrence', 1, 1, 1, 'dev', 'error', 'Issue', 'now', 'now', 2, hex(zeroblob(32)), X'00', 1, 1, 0);
  `);
  return db;
}

function upgrade(db = legacy()) {
  const sql = readFileSync(
    new URL("016_dot_assignments.sql", directory),
    "utf8",
  );
  db.transaction(() => db.exec(sql)).exclusive();
  return db;
}

it("archives every legacy record, including orphaned task history, without importing decisions", () => {
  const db = legacy();
  db.exec(`
    INSERT INTO agent_tasks(project_id, environment, issue_id, generation, event_row_id, event_id,
      status, requested_by, requested_at, updated_at, instructions, installation, claim_digest, lease_until)
    VALUES(1, 'dev', 1, 1, 1, 'occurrence', 'queued', 'operator', 'now', 'now', 'Inspect', NULL, NULL, NULL),
          (1, 'dev', 2, 1, 2, 'expired', 'in_progress', 'operator', 'now', 'now', NULL, 'worker', zeroblob(32), 'later');
    INSERT INTO agent_mail_deliveries(delivery_id, task_id, task_revision, owner_key, binding_version,
      occurrence_count, previewed_at, template_version, digest, status, gmail_id, sent_at, next_attempt_at)
    VALUES('${input.id}', 1, 1, '${input.ownerKey}', 1, 1, 'now', 1, hex(zeroblob(32)), 'accepted', 'receipt', 'now', NULL),
          ('${next.id}', 2, 1, '${input.ownerKey}', 1, 1, 'now', 1, hex(zeroblob(32)), 'pending', NULL, NULL, 'later');
  `);
  upgrade(db);
  expect(db.prepare("SELECT * FROM dot_assignments").all()).toEqual([]);
  expect(
    db
      .prepare("SELECT name FROM sqlite_schema WHERE name LIKE '%agent_%'")
      .all(),
  ).toEqual([]);
  const rows = db
    .prepare(
      `SELECT kind, original_id, issue_id, history_json
    FROM dot_legacy_archive ORDER BY kind, original_id`,
    )
    .all();
  expect(rows).toMatchObject([
    {
      kind: "delivery",
      original_id: 1,
      issue_id: 1,
      history_json: expect.stringContaining("accepted"),
    },
    {
      kind: "delivery",
      original_id: 2,
      issue_id: 2,
      history_json: expect.stringContaining("pending"),
    },
    {
      kind: "task",
      original_id: 1,
      issue_id: 1,
      history_json: expect.stringContaining("Inspect"),
    },
    {
      kind: "task",
      original_id: 2,
      issue_id: 2,
      history_json: expect.stringContaining("in_progress"),
    },
  ]);
  expect(JSON.stringify(rows)).not.toMatch(
    /worker|lease|digest|later|next_attempt/,
  );
  expect(db.pragma("foreign_key_check")).toEqual([]);
  expect(db.pragma("integrity_check", { simple: true })).toBe("ok");
});

it("deduplicates across devices without scheduling work and compares the client decision independently of server time and mail ID", () => {
  const web = upgrade();
  const phone = connect();
  expect(reserveDecision(web, input)).toBe("new");
  expect(
    reserveDecision(phone, {
      ...input,
      assignmentId: next.assignmentId,
      createdAt: later,
    }),
  ).toBe("duplicate");
  expect(reserveDecision(phone, next)).toBe("conflict");
  for (const changed of [
    { ownerKey: "b".repeat(43) },
    { bindingVersion: 2 },
    { recipientVersion: 2 },
    { projectId: 2 },
    { issueId: 2 },
    { generation: 2 },
    { environment: "prod" },
    { eventRowId: 2 },
    { eventId: "other" },
    { instructions: "Changed" },
  ]) {
    expect(reserveDecision(phone, { ...input, ...changed })).toBe("conflict");
  }
  web.close();
  phone.close();
  expect(reserveDecision(connect(), next)).toBe("conflict");
});

it("keeps an uncertain result locked and permits a fresh decision for a new generation", () => {
  const db = upgrade();
  reserveDecision(db, input);
  finishDecision(db, input, "unknown", null);
  expect(reserveDecision(db, next)).toBe("conflict");
  db.exec("UPDATE issues SET generation=2");
  expect(reserveDecision(db, { ...next, generation: 2 })).toBe("new");
});

it("finalizes only the original issue and generation of a decision", () => {
  const db = upgrade();
  expect(reserveDecision(db, input)).toBe("new");
  for (const mismatch of [
    { assignmentId: next.assignmentId },
    { issueId: 2 },
    { generation: 2 },
  ]) {
    finishDecision(db, { ...input, ...mismatch }, "accepted", later);
    expect(
      db.prepare("SELECT outcome,sent_at FROM dot_assignments").get(),
    ).toEqual({ outcome: "unknown", sent_at: null });
  }
  finishDecision(db, input, "rejected", null);
  expect(db.prepare("SELECT outcome FROM dot_assignments").pluck().get()).toBe(
    "rejected",
  );
});

it("requires a fresh UUID after rejection and never overwrites acceptance", () => {
  const db = upgrade();
  reserveDecision(db, input);
  finishDecision(db, input, "rejected", null);
  expect(reserveDecision(db, input)).toBe("duplicate");
  expect(
    reserveDecision(db, { ...next, assignmentId: input.assignmentId }),
  ).toBe("conflict");
  expect(reserveDecision(db, next)).toBe("new");
  finishDecision(db, next, "accepted", later);
  finishDecision(db, next, "rejected", null);
  expect(
    db
      .prepare("SELECT outcome, sent_at FROM dot_assignments WHERE id=?")
      .get(next.id),
  ).toEqual({ outcome: "accepted", sent_at: later });
});

it("refuses expired evidence but preserves an existing decision across retention", () => {
  const db = upgrade();
  expect(reserveDecision(db, { ...input, eventRowId: 2 })).toBe("conflict");
  expect(reserveDecision(db, input)).toBe("new");
  db.exec("DELETE FROM events");
  expect(reserveDecision(db, input)).toBe("duplicate");
  finishDecision(db, input, "rejected", null);
  expect(reserveDecision(db, next)).toBe("conflict");
});

it("rolls back before dropping either table if a delivery cannot be archived", () => {
  const db = legacy();
  // Simulate an inconsistent historical database with a missing parent task.
  db.pragma("foreign_keys = OFF");
  db.prepare(
    `INSERT INTO agent_mail_deliveries(delivery_id, task_id, task_revision, owner_key, binding_version,
    occurrence_count, previewed_at, template_version, digest, status)
    VALUES(?, 1, 1, ?, 1, 1, 'now', 1, hex(zeroblob(32)), 'unknown')`,
  ).run(input.id, input.ownerKey);
  db.pragma("foreign_keys = ON");
  expect(() => upgrade(db)).toThrow(/complete = 1/);
  expect(
    db.prepare("SELECT delivery_id FROM agent_mail_deliveries").pluck().all(),
  ).toEqual([input.id]);
  expect(db.prepare("SELECT * FROM agent_tasks").all()).toEqual([]);
  expect(
    db.prepare("SELECT name FROM sqlite_schema WHERE name LIKE 'dot_%'").all(),
  ).toEqual([]);
});
