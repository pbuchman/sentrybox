import { expect, it, vi } from "vitest";
import { parseDashboard } from "../../src/api/dashboard.js";
import { openOccurrence } from "../../src/mobile/targets.js";
import { readScope } from "../../src/mobile/scope.js";
import { createScenario, scenarioIds, seedScenario } from "./scenarios.js";
const signal = new AbortController().signal;
const now = Date.parse("2026-12-23T05:59:00Z");
const single = new URLSearchParams("project=A");
it("same_group_in_three_feeds", async () => {
  const b = await createScenario("S1", now).api.getDashboard(single, signal);
  expect([b.priority?.[0]?.id, b.frequent?.[0]?.id, b.recent[0]?.id]).toEqual([
    309, 309, 309,
  ]);
  expect(b.rows[0]).toMatchObject({
    events: 1,
    previousEvents: 2,
    created: 1,
    open: 1,
    regressed: 0,
  });
});
it("scenario_contracts", async () => {
  vi.useFakeTimers();
  try {
    for (const id of scenarioIds) {
      const { api } = createScenario(id, now);
      const params = new URLSearchParams("scope=all");
      if (id === "S5-first")
        await expect(api.getDashboard(params, signal)).rejects.toThrow();
      const result = api.getDashboard(params, signal);
      await vi.advanceTimersByTimeAsync(8000);
      const b = parseDashboard(await result, params);
      expect(b.bins.reduce((a, n) => a + n, 0)).toBe(
        b.rows.reduce((a, r) => a + r.events, 0),
      );
    }
  } finally {
    vi.useRealTimers();
  }
});
it("keeps all S3 groups in drilldowns including old and resolved events", async () => {
  const api = createScenario("S3", now).api;
  const params = new URLSearchParams("scope=set&project=A&project=B");
  const b = await api.getDashboard(params, signal);
  expect(b.rows.reduce((a, r) => a + r.events, 0)).toBe(14);
  expect(b.rows.reduce((a, r) => a + r.open, 0)).toBe(3);
  expect(b.frequent?.map((i) => i.id)).toEqual([44, 41, 45, 42, 46]);
  expect(b.recent.map((i) => i.id)).toEqual([42, 44, 41, 45, 46]);
  expect(b.priority?.map((i) => i.id)).toEqual([41, 42]);
  for (const [filters, ids] of [
    ["window=all&status=unresolved", [42, 41, 43]],
    ["attention=created&window=24h", [42]],
    ["attention=regressed&window=24h", [41]],
    ["activity=received&window=24h", [42, 44, 41, 45, 46]],
  ] as const) {
    const page = await api.operatorIssues(
      new URLSearchParams(params.toString() + "&" + filters),
      signal,
    );
    expect(page.items.map((row) => row.id)).toEqual(ids);
  }
});
it("keeps the pinned S3 regression after resuming 31 minutes later", async () => {
  vi.useFakeTimers();
  try {
    vi.setSystemTime(now);
    seedScenario("S3");
    const scope = new URLSearchParams("scope=set&project=A&project=B");
    const board = await createScenario("S3", Date.now()).api.getDashboard(
      scope,
      signal,
    );
    const pinned = new URLSearchParams(scope);
    pinned.set("attention", "regressed");
    pinned.set("window", "24h");
    pinned.set("asOf", board.asOf);

    vi.setSystemTime(now + 31 * 60_000);
    const resumed = createScenario("S3", Date.now());
    const page = await resumed.api.operatorIssues(pinned, signal);
    expect(page.items.map((row) => row.id)).toEqual([41]);
  } finally {
    localStorage.clear();
    vi.useRealTimers();
  }
});
it("opens S6 e309 even if e310 has arrived", async () => {
  const api = createScenario("S6-newer", now).api;
  const board = await api.getDashboard(single, signal);
  const occurrence = await openOccurrence(
    api,
    { project: "A", issueId: 309, eventId: board.recent[0]!.matchingEventId },
    "",
    signal,
  );
  expect(occurrence.event?.eventId).toBe("e309");
  expect(occurrence.history.latestId).toBe("e310");
});
it("resets only the selected account and keeps its theme", async () => {
  const a = createScenario("S2", now);
  seedScenario("S2");
  expect(readScope(a.profile.accountKey).lastSingle).toBe("C");
  const key = "sentrybox.android-theme.v1." + a.profile.accountKey;
  localStorage.setItem(key, "dark");
  await a.library.saveLibrary({ revision: 0, views: [], favourites: ["D"] });
  seedScenario("S1");
  expect(
    (await createScenario("S2", now).library.loadLibrary()).favourites,
  ).toEqual(["D"]);
  seedScenario("S2");
  expect((await a.library.loadLibrary()).favourites).toEqual([]);
  expect(localStorage.getItem(key)).toBe("dark");
});
it("keeps a single frequent remainder distinct from a list of single occurrences", async () => {
  for (const id of ["S4-one", "S4-singles"]) {
    const api = createScenario(id, now).api;
    const b = await api.getDashboard(single, signal);
    const remaining = b.frequent!.filter(
      (row) => !b.priority!.some((p) => p.id === row.id),
    );
    if (id === "S4-one") expect(remaining).toHaveLength(1);
    else {
      expect(remaining.length).toBeGreaterThan(1);
      expect(remaining.every((row) => row.matchingCount === 1)).toBe(true);
    }
  }
});
it("retries catalogue and library failures independently and opens the new project", async () => {
  vi.useFakeTimers();
  try {
    for (const id of ["S5-catalogue", "S5-library"]) {
      const { api, library } = createScenario(id, now);
      const read = () =>
        Promise.allSettled([api.listProjects(signal), library.loadLibrary()]);
      await read();
      const second = read();
      await vi.advanceTimersByTimeAsync(2000);
      expect((await second).map((r) => r.status)).toEqual(
        id === "S5-catalogue"
          ? ["rejected", "fulfilled"]
          : ["fulfilled", "rejected"],
      );
      const added = (await api.listProjects(signal)).items.at(-1)!;
      expect(added.slug).toBe("G");
      expect((await library.loadLibrary()).favourites).toContain("D");
      expect(
        (await api.getDashboard(new URLSearchParams("project=G"), signal)).rows,
      ).toEqual([]);
    }
  } finally {
    vi.useRealTimers();
  }
});
it("pins dashboard rows to the read before e310", async () => {
  const b = await createScenario("S6", now).api.getDashboard(single, signal);
  expect(b.recent[0]!.lastReceivedAt).toBe("2026-12-23T04:00:00.000Z");
  expect(b.recent[0]!.occurrenceCount).toBe(1);
});
it("crosses midnight in two minutes", async () => {
  const t = Date.parse("2026-12-24T00:01:00Z");
  const b = await createScenario("S6-midnight", t).api.getDashboard(
    single,
    signal,
  );
  expect(b.recent[0]!.lastReceivedAt).toBe("2026-12-23T23:59:00.000Z");
});
it.each(["S6", "S6-newer"])(
  "%s never exposes e310 before its delivery",
  async (id) => {
    const api = createScenario(id, now).api;
    const b = await api.getDashboard(single, signal);
    const current = await api.operatorHistory(309, single, signal);
    expect(current.latestId).toBe("e310");
    expect(Date.parse(current.asOf)).toBeGreaterThan(
      Date.parse(current.items[0]!.receivedAt),
    );
    const pinned = new URLSearchParams(single);
    pinned.set("mode", "all");
    pinned.set("asOf", b.asOf);
    const original = await api.operatorHistory(309, pinned, signal);
    expect(original.items.map((e) => e.id)).toEqual(["e309"]);
  },
);
it("opens a pinned e309 against the current group validator", async () => {
  const api = createScenario("S6", now).api;
  const occurrence = await openOccurrence(
    api,
    { project: "A", issueId: 309, eventId: "e309" },
    "asOf=" + new Date(now).toISOString() + "&activity=received",
    signal,
  );
  expect(occurrence.event?.eventId).toBe("e309");
  expect(occurrence.history.latestId).toBe("e309");
});
