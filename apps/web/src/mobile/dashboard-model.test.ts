import { expect, it } from "vitest";
import { createScenario } from "../../test/mobile-ux/scenarios.js";
import {
  ageText,
  cardTitle,
  comparisonText,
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
