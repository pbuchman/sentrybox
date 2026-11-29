import { describe, expect, it } from "vitest";
import { createFixtureApi } from "./fixture-api.js";

describe("fixture occurrence filters", () => {
  it.each([
    ["service", "worker-service", 48, "fixture-41-1"],
    ["release", "2026.07.29-b", 48, "fixture-41-1"],
    ["release", "~v1:n", 47, "fixture-41-2"],
    ["environment", "staging", 48, "fixture-41-1"],
    ["from", "2026-07-30T11:31:00.000Z", 2, "fixture-41-0"],
    ["to", "2026-07-30T11:31:00.000Z", 142, "fixture-41-1"],
  ])(
    "applies %s=%s to stored occurrences and facet counts",
    async (key, value, count, eventId) => {
      const api = createFixtureApi();
      const result = await api.listIssues(
        new URLSearchParams({
          project: "intexuraos",
          query: "undefined",
          [key]: value,
        }),
      );
      expect(result.items).toEqual([
        expect.objectContaining({
          id: 41,
          matchingCount: count,
          matchingEventId: eventId,
        }),
      ]);
      expect(result.facets.project[0]?.count).toBe(count);
    },
  );

  it("combines selected releases with OR and different facets on the same occurrence with AND", async () => {
    const api = createFixtureApi();
    const filters = new URLSearchParams([
      ["project", "intexuraos"],
      ["query", "undefined"],
      ["release", "2026.07.29-b"],
      ["release", "~v1:n"],
      ["environment", "production"],
    ]);
    const result = await api.listIssues(filters);
    expect(result.items[0]?.matchingCount).toBe(47);
    filters.append("service", "worker-service");
    expect((await api.listIssues(filters)).items).toEqual([]);
  });
});
