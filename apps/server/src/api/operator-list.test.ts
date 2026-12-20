import { beforeAll, afterAll, it, expect, vi } from "vitest";
import { openDatabase } from "../storage/database.js";
import {
  seedClock,
  seedOperatorDatabase,
  type SeedFacts,
} from "../../test/operator-seed.fixture.js";
import { issueValidator } from "./issue-validator.js";
import { parseOperatorQuery, sorts } from "./operator-query.js";
import { readOperatorPage } from "./operator-list.js";

const db = openDatabase(":memory:");
let seed: SeedFacts;
beforeAll(() => {
  seed = seedOperatorDatabase(db, seedClock, "large");
});
afterAll(() => db.close());
const read = (filters: Record<string, unknown>) =>
  readOperatorPage(
    db,
    parseOperatorQuery({ project: "shop-api", ...filters }, seedClock),
  );
it("identifies the same event on every dimension without counting unrelated evidence", () => {
  const row = read({
    environment: "staging",
    release: "rev-0",
    issueId: String(seed.webhookId),
  }).items[0]!;
  expect(row).toMatchObject({
    matchingCount: 48,
    occurrenceCount: 143,
    matchingEventId: seed.lastMatchId,
    matchingLevel: "error",
    highestLevel: "fatal",
    validator: issueValidator(db, row.id),
    source: {
      environment: "staging",
      release: "rev-0",
      service: "whatsapp-service",
      exceptionType: "TypeError",
      culprit: "handleWebhook",
    },
  });
  expect(row.firstMatchingAt).toBe("2026-07-30T11:57:38.000Z");
  expect(row.lastMatchingAt).toBe("2026-07-30T11:59:59.000Z");
  expect(
    read({ issueId: String(seed.webhookId), level: "fatal", release: "rev-0" })
      .items,
  ).toEqual([]);
  expect(read({ query: "%_" }).items.map((r) => r.id)).toEqual([
    seed.groups[8]!.id,
  ]);
});
it.each(sorts)(
  "pages a complete static %s order including ties and backdated arrivals",
  (sort) => {
    const eligible = seed.groups.filter((g) => g.slug === "shop-api");
    const expected = eligible
      .map((g) => ({
        id: g.id,
        count: g.events.length,
        latest: g.events[0]!.occurredAt,
        first: g.events.at(-1)!.occurredAt,
        level: Math.max(
          ...g.events.map((e) => ["warn", "error", "fatal"].indexOf(e.level)),
        ),
      }))
      .sort((a, b) => {
        const difference = sort.startsWith("first")
          ? a.first.localeCompare(b.first)
          : sort.startsWith("events")
            ? a.count - b.count
            : sort === "severity-desc"
              ? a.level - b.level
              : a.latest.localeCompare(b.latest);
        return (
          (sort.endsWith("asc") ? difference : -difference) ||
          (sort.startsWith("events") || sort === "severity-desc"
            ? b.latest.localeCompare(a.latest)
            : 0) ||
          b.id - a.id
        );
      });
    const first = read({ sort });
    const second = read({ sort, cursor: first.nextCursor, asOf: first.asOf });
    const last = read({ sort, cursor: second.nextCursor, asOf: first.asOf });
    expect([
      first.items.length,
      second.items.length,
      last.items.length,
      last.nextCursor,
    ]).toEqual([50, 50, 13, null]);
    expect(
      [...first.items, ...second.items, ...last.items].map((r) => r.id),
    ).toEqual(expected.map((x) => x.id));
  },
);
it("requires every exact slug, even in mixed scopes and reads disabled evidence", () => {
  for (const project of ["missing", "1"])
    expect(() => read({ project })).toThrow(
      expect.objectContaining({ statusCode: 400 }),
    );
  expect(() =>
    read({ scope: "set", project: ["shop-api", "missing"] }),
  ).toThrow();
  expect(
    read({ scope: "set", project: ["disabled", "billing"] })
      .items.map((r) => r.project.slug)
      .sort(),
  ).toEqual(["billing", "disabled"]);
  expect(read({ project: "empty" }).items).toHaveLength(0);
});
it("bounds read statement count independently of page size and avoids payload columns", () => {
  const queries = vi.spyOn(db, "prepare");
  try {
    read({ limit: "1" });
    const count = queries.mock.calls.length;
    queries.mockClear();
    read({ limit: "100" });
    expect(queries.mock.calls).toHaveLength(count);
    expect(queries.mock.calls.flat().join(" ")).not.toContain("payload_gzip");
  } finally {
    queries.mockRestore();
  }
});
