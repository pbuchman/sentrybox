import { it, expect, beforeAll, afterAll, vi } from "vitest";
import { openDatabase } from "../storage/database.js";
import {
  seedClock,
  seedOperatorDatabase,
  type SeedFacts,
} from "../../test/operator-seed.fixture.js";
import { parseHistoryQuery, readOperatorHistory } from "./operator-history.js";
import { issueValidator } from "./issue-validator.js";

const db = openDatabase(":memory:");
let seed: SeedFacts;
let ordered: string[];
beforeAll(() => {
  seed = seedOperatorDatabase(db, seedClock, "queue");
  ordered = seed.groups[0]!.events.map((e) => e.id);
});
afterAll(() => db.close());
const read = (options: Record<string, unknown>, id = seed.webhookId) =>
  readOperatorHistory(
    db,
    id,
    parseHistoryQuery(
      {
        project: "shop-api",
        environment: "staging",
        release: "rev-0",
        ...options,
      },
      seedClock,
      id,
    ),
  );
it.each([1, 31, 75, 140, 143])(
  "opens occurrence %i in one bounded lookup, matching both neighbours and edge IDs",
  (position) => {
    const get = vi.spyOn(db, "prepare");
    const anchor = ordered[position - 1];
    const h = read({ mode: "all", anchor });
    const calls = get.mock.calls.flat().join(" ");
    get.mockRestore();
    expect(calls).not.toContain("payload_gzip");
    expect(calls).not.toMatch(/\bOFFSET\b/iu);
    expect(h.items).toHaveLength(50);
    expect(h.items.find((e) => e.id === anchor)).toMatchObject({
      issueId: seed.webhookId,
      projectSlug: "shop-api",
      projectId: 1,
    });
    expect(h).toMatchObject({
      selectedId: anchor,
      olderId: ordered[position] ?? null,
      newerId: ordered[position - 2] ?? null,
      firstId: ordered.at(-1),
      latestId: ordered[0],
      matchingCount: 48,
      retainedCount: 143,
      validator: issueValidator(db, seed.webhookId),
    });
  },
);
it("matches independently of lifecycle and never substitutes out-of-scope evidence", () => {
  const matching = read({ status: "resolved" });
  expect(matching).toMatchObject({
    selectedId: seed.lastMatchId,
    membership: "matching",
    mode: "matching",
    matchingCount: 48,
    newerId: null,
  });
  expect(
    matching.items.every(
      (e) => e.environment === "staging" && e.release === "rev-0",
    ),
  ).toBe(true);
  expect(read({ anchor: ordered[0] })).toMatchObject({
    selectedId: ordered[0],
    mode: "all",
    membership: "outside",
  });
  expect(read({ anchor: "expired" })).toMatchObject({
    selectedId: null,
    membership: "missing",
    items: [],
    latestId: ordered[0],
  });
  expect(read({ environment: "not-present" })).toMatchObject({
    selectedId: null,
    membership: "empty",
    matchingCount: 0,
    retainedCount: 143,
  });
  expect(() => read({ project: "billing" })).toThrow(
    expect.objectContaining({ statusCode: 404 }),
  );
  expect(() => read({}, 9999)).toThrow(
    expect.objectContaining({ statusCode: 404 }),
  );
  const other = seed.groups.find((g) => g.slug === "billing")!;
  expect(
    read({ project: "billing", mode: "all", anchor: ordered[0] }, other.id)
      .items[0]!.projectId,
  ).toBe(2);
  expect(
    read({ project: "billing", mode: "all", anchor: ordered[1] }, other.id)
      .membership,
  ).toBe("missing");
});
it("seeks both directions until all SDK IDs occur exactly once, including a tie", () => {
  const p = { mode: "all", anchor: ordered[74], limit: "17" };
  const middle = read(p);
  const ids = middle.items.map((e) => e.id);
  for (const direction of ["older", "newer"] as const) {
    let h = middle;
    const key = direction === "older" ? "olderCursor" : "newerCursor";
    for (let i = 0; h[key] && i < 10; i++) {
      h = read({ ...p, direction, cursor: h[key], asOf: middle.asOf });
      expect(h.selectedId).toBe(p.anchor);
      const page = h.items.map((e) => e.id);
      if (direction === "older") ids.push(...page);
      else ids.unshift(...page);
    }
    expect(h[key]).toBeNull();
  }
  expect(ids).toEqual(ordered);
  for (const change of [
    { direction: "newer" },
    { mode: "matching" },
    { anchor: ordered[73] },
    { environment: "production" },
  ]) {
    expect(() =>
      read({ ...p, cursor: middle.olderCursor, direction: "older", ...change }),
    ).toThrow(expect.objectContaining({ statusCode: 400 }));
  }
});
it.each([
  { anchor: "" },
  { anchor: ["foo", "foo"] },
  { scope: "all" },
  { mode: "previous" },
  { direction: "older" },
  { cursor: "invalid" },
  { issueId: "22" },
])("refuses contradictory parameters %#", (p) => {
  expect(() => read(p)).toThrow(expect.objectContaining({ statusCode: 400 }));
});
