import { beforeEach, afterEach, it, expect } from "vitest";
import { openDatabase, type ErrorHubDatabase } from "../storage/database.js";
import {
  seedClock,
  seedOperatorDatabase,
  type SeedFacts,
} from "../../test/operator-seed.fixture.js";
import { parseOperatorQuery } from "./operator-query.js";
import { readOperatorPage } from "./operator-list.js";
import { readProjectCounts } from "./operator-aggregates.js";

let db: ErrorHubDatabase;
let facts: SeedFacts;
beforeEach(() => {
  db = openDatabase(":memory:");
  facts = seedOperatorDatabase(db, seedClock, "queue");
});
afterEach(() => db.close());
const page = (filters: Record<string, unknown>, now = seedClock) =>
  readOperatorPage(
    db,
    parseOperatorQuery({ project: "shop-api", ...filters }, now),
  );
it("counts exact UTC boundaries once, even across a one-millisecond or zero duration", () => {
  const group = facts.groups[8]!;
  const set = db.prepare(
    "UPDATE events SET occurred_at=? WHERE issue_id=? AND event_id=?",
  );
  const from = "2026-07-29T12:00:00.000Z",
    to = seedClock.toISOString();
  [from, "2026-07-29T13:00:00.000Z", to, "2026-07-30T12:00:00.001Z"].forEach(
    (time, i) => set.run(time, group.id, group.events[i]!.id),
  );
  const issueId = String(group.id);
  const bins = page({ from, to, issueId }).items[0]!.bins;
  expect(bins).toHaveLength(24);
  expect([bins[0], bins[1], bins[23]]).toEqual([1, 1, 1]);
  expect(bins.reduce((a, b) => a + b, 0)).toBe(3);
  expect(page({ from: to, to, issueId }).items[0]!.bins[23]).toBe(1);
  const short = page({ from: to, to: "2026-07-30T12:00:00.001Z", issueId })
    .items[0]!.bins;
  expect([short[0], short[23]]).toEqual([1, 1]);
  const before = page({ issueId, window: "24h" });
  const after = page(
    { issueId, window: "24h" },
    new Date(seedClock.getTime() + 1),
  );
  expect(before.items[0]!.matchingCount).toBe(after.items[0]!.matchingCount);
  expect(before.revision).not.toBe(after.revision);
});
it("omits only the current facet, retains project and issue predicates and counts events", () => {
  const { items, facets } = page({
    release: "rev-0",
    issueId: String(facts.webhookId),
  });
  expect(items[0]!.bins.reduce((a, b) => a + b, 0)).toBe(48);
  expect(facets!.release.map((x) => [x.value, x.count])).toEqual([
    ["later", 95],
    ["rev-0", 48],
  ]);
  expect(facets!.environment.map((x) => [x.value, x.count])).toEqual([
    ["staging", 48],
  ]);
  expect(facets!.service.map((x) => [x.value, x.count])).toEqual([
    ["whatsapp-service", 48],
  ]);
  expect(facets!.project.map((x) => [x.value, x.count])).toEqual([
    ["shop-api", 48],
  ]);
  expect(readProjectCounts(db)).toEqual({
    "shop-api": 13,
    billing: 1,
    done: 0,
    disabled: 1,
    empty: 0,
  });
});
it("round trips a literal null token independently of missing values", () => {
  for (const key of ["service", "release"] as const) {
    const list = page({ [key]: "~v1:n" });
    expect(list.items.map((x) => x.id)).toEqual([facts.groups[9]!.id]);
    const literal = list.facets![key].find((x) => x.value === "~v1:n")!;
    expect(literal.queryValue).not.toBe("~v1:n");
    expect(page({ [key]: literal.queryValue }).items.map((x) => x.id)).toEqual([
      facts.groups[10]!.id,
    ]);
  }
});
it("keeps page identity when only chart time and cursors change", () => {
  const first = page({ limit: "5" });
  const later = new Date(seedClock.getTime() + 5000);
  const next = page(
    { limit: "5", cursor: first.nextCursor, asOf: first.asOf },
    later,
  );
  expect(next.facets).toBeNull();
  expect(next.chartFrom).toBe(first.chartFrom);
  expect(next.serverTime).toBe(later.toISOString());
  const fresh = page({ limit: "5" }, later);
  expect(fresh.nextCursor).not.toBe(first.nextCursor);
  expect(fresh.revision).toBe(first.revision);
  expect(fresh.chartFrom).not.toBe(first.chartFrom);
  const muchLater = page({ limit: "5" }, new Date("2026-09-01T00:00:00.000Z"));
  expect(muchLater.items[0]!.matchingCount).toBeGreaterThan(0);
  expect(muchLater.items[0]!.bins.every((x) => x === 0)).toBe(true);
});
