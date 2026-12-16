import { it, expect } from "vitest";
import { openDatabase } from "../storage/database.js";
import { migrateDatabase } from "../storage/migrate.js";
import {
  issueValidator,
  validatorFromFacts,
  withIssueMatch,
} from "./issue-validator.js";
const now = "2026-07-30T12:00:00.000Z";
it("compares strong opaque tags against every group fact even at unchanged retention and receipt time", () => {
  const facts = {
    projectId: 1,
    id: 41,
    generation: 1,
    status: "unresolved" as const,
    updatedAt: now,
    occurrenceCount: 5,
    maxEventRowId: 100,
  };
  const original = validatorFromFacts(facts);
  expect(original).toMatch(/^"[a-zA-Z0-9_-]{43}"$/);
  const changes = [
    { projectId: 2 },
    { id: 22 },
    { generation: 2 },
    { status: "resolved" as const },
    { updatedAt: "2026-07-30T12:00:00.001Z" },
    { occurrenceCount: 4 },
    { maxEventRowId: 101 },
  ];
  for (const update of changes)
    expect(validatorFromFacts({ ...facts, ...update })).not.toBe(original);
});
it("rejects weak, wildcard, duplicate and malformed tags without executing the operation", () => {
  const db = openDatabase(":memory:");
  try {
    migrateDatabase(db, now);
    expect(issueValidator(db, 41)).toBeNull();
    const valid = '"' + "a".repeat(43) + '"';
    const change = () => {
      throw new Error("Unexpected change");
    };
    for (const header of ["*", "W/" + valid, valid + ", " + valid, "", "bad"])
      expect(() => withIssueMatch(db, 41, header, change)).toThrow(
        expect.objectContaining({ statusCode: 400 }),
      );
    expect(() => withIssueMatch(db, 41, valid, change)).toThrow(
      expect.objectContaining({ statusCode: 404, code: "not_found" }),
    );
    expect(withIssueMatch(db, 41, undefined, () => 42)).toBe(42);
  } finally {
    db.close();
  }
});
