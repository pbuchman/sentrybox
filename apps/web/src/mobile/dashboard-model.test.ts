import { expect, it } from "vitest";
import { createScenario } from "../../test/mobile-ux/scenarios.js";
import {
  ageText,
  cardTitle,
  comparisonText,
  rankSections,
  summarize,
  utcText,
} from "./dashboard-model.js";

it("open_is_all_time_events_are_occurrences", async () => {
  const b = await createScenario(
    "S3",
    Date.UTC(2026, 11, 23, 12),
  ).api.getDashboard(
    new URLSearchParams("scope=set&project=A&project=B"),
    new AbortController().signal,
  );
  expect(summarize(b.rows)).toMatchObject({
    open: 3,
    created: 1,
    regressed: 1,
    events: 14,
  });
  expect(b.recent).toHaveLength(5);
  expect(summarize([]).previousEvents).toBeNull();
  const [first, ...rest] = b.rows;
  const legacy = { ...first! };
  delete legacy.previousEvents;
  expect(summarize([legacy, ...rest]).previousEvents).toBeNull();
  expect(
    summarize([{ ...legacy, events: 12345, previousEvents: 0 }]),
  ).toMatchObject({
    events: 12345,
    previousEvents: 0,
  });
});

it("comparison_distinguishes_zero_from_missing", () => {
  expect(comparisonText(0)).toBe("0 in previous 24h");
  expect(comparisonText(null)).toBe("Previous 24h unavailable");
});

it("relative_age_boundaries", () => {
  const stamp = "2026-12-23T04:00:00.000Z";
  expect(ageText(stamp, Date.parse("2026-12-23T05:59:00Z"))).toBe("1h 59m ago");
  expect(ageText(stamp, Date.parse("2026-12-23T04:00:59Z"))).toBe("just now");
  expect(ageText(stamp, Date.parse("2026-12-23T04:01:00Z"))).toBe("1m ago");
  expect(ageText(stamp, Date.parse("2026-12-24T04:00:00Z"))).toBe("1d ago");
  expect(
    ageText("2026-12-23T23:59:00Z", Date.parse("2026-12-24T00:01:00Z")),
  ).toBe("2m ago");
  expect(ageText(stamp, Date.parse("2026-12-23T03:59:59Z"))).toBe(
    "2026-12-23 04:00 UTC",
  );
  expect(utcText("2026-12-23T05:00:00+01:00")).toBe("2026-12-23 04:00 UTC");
});

it("keep_diagnostic_suffix", () => {
  expect(cardTitle("Timeout — upstream 503")).toBe("Timeout — upstream 503");
  expect(cardTitle("Librus Connection FAILED — Connection Failure")).toBe(
    "Librus Connection FAILED",
  );
  expect(cardTitle("Connection failed — connection failure in staging")).toBe(
    "Connection failed — connection failure in staging",
  );
  expect(cardTitle("")).toBe("Untitled error");
});

function scenarioBoard(id: string, scope = "project=A") {
  return createScenario(id, Date.UTC(2026, 11, 23, 12)).api.getDashboard(
    new URLSearchParams(scope),
    new AbortController().signal,
  );
}

it("one_card_per_project_issue_generation", async () => {
  const r = rankSections(await scenarioBoard("S1"));
  expect([r.priority?.length, r.frequent?.length, r.recent.length]).toEqual([
    1, 0, 0,
  ]);

  const board = await scenarioBoard("S3", "scope=set&project=A&project=B");
  const ranked = rankSections(board);
  expect(ranked.priority?.map((row) => row.id)).toEqual([41, 42]);
  expect(ranked.frequent?.map((row) => row.id)).toEqual([44, 45, 46]);
  expect(ranked.frequent?.map((row) => row.matchingCount)).toEqual([7, 2, 1]);
  expect(ranked.priority?.[0]?.title).toBe(ranked.priority?.[1]?.title);
});

it("keeps the winning event and treats different generations as distinct", async () => {
  const board = await scenarioBoard("S1");
  const recent = board.recent[0]!;
  const ranked = rankSections({
    ...board,
    recent: [
      { ...recent, matchingEventId: "another-event" },
      { ...recent, generation: recent.generation + 1 },
    ],
  });
  expect(ranked.priority?.[0]).toEqual(board.priority?.[0]);
  expect(ranked.recent.map((row) => row.generation)).toEqual([
    recent.generation + 1,
  ]);
});

it("legacy_and_suppressed_ranking_keep_activity", async () => {
  const legacy = rankSections(await scenarioBoard("S4-legacy"));
  expect(legacy.priority).toBeNull();
  expect(legacy.frequent).toBeNull();
  expect(legacy.recent.length).toBeGreaterThan(0);

  const short = rankSections(await scenarioBoard("S4-one"));
  expect(short.frequent).toEqual([]);
  expect(short.recent.map((row) => row.id)).toContain(57);
  const singles = rankSections(await scenarioBoard("S4-singles"));
  expect(singles.frequent).toEqual([]);
  expect(singles.recent.map((row) => row.id)).toContain(57);
});

it("reads age units in full without silent zeroes or ambiguous abbreviations", () => {
  const iso = "2026-12-23T00:00:00Z";
  const spoken = (minutes: number) =>
    ageText(iso, Date.parse(iso) + minutes * 60000, "spoken");
  expect(spoken(0)).toBe("just now");
  expect(spoken(1)).toBe("1 minute ago");
  expect(spoken(61)).toBe("1 hour 1 minute ago");
  expect(spoken(120)).toBe("2 hours ago");
  expect(spoken(1440)).toBe("1 day ago");
  expect(spoken(2880)).toBe("2 days ago");
});
