import { expect, it, vi } from "vitest";
import { parseDashboard } from "../../src/api/dashboard.js";
import { operatorParams } from "../../src/issue-query.js";
import { readAndroidArchive, archiveKey } from "../../src/local-archive.js";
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
it("seeds the quiet V21 dashboard and saved scopes independently of the host clock", async () => {
  seedScenario("V21");
  const { api, profile, library } = createScenario("V21", now);
  const hidden = await api.getOperatorIssue(317, signal);
  expect(readAndroidArchive(profile.accountKey)).toEqual([
    archiveKey(hidden.issue),
  ]);
  expect(readScope(profile.accountKey).lastSet).toEqual(["A", "C", "D"]);
  const saved = await library.loadLibrary();
  expect(saved.favourites).toEqual(["A"]);
  expect(saved.views).toHaveLength(2);
  const scope = new URLSearchParams("scope=all");
  const board = await api.getDashboard(scope, signal);
  expect(board.asOf).toBe("2026-12-25T23:52:05.087Z");
  expect(board.rows).toEqual([
    {
      project: "C",
      environment: "prod",
      events: 0,
      previousEvents: 21,
      created: 0,
      regressed: 0,
      open: 3,
    },
  ]);
  for (const [index, count] of [3, 0].entries()) {
    const page = await api.operatorIssues(
      operatorParams(new URLSearchParams(saved.views[index]!.params)),
      signal,
    );
    expect(page.items).toHaveLength(count);
  }
});
it.each([
  ["V21-list", 2],
  ["V21-history", 128],
] as const)(
  "%s keeps inline source tied to the latest occurrence of #319",
  async (id, count) => {
    const api = createScenario(id, now).api;
    const target = { project: "C", issueId: 319 };
    const current = await openOccurrence(api, target, "", signal);
    expect(current.history.retainedCount).toBe(count);
    expect(current.history.newerId).toBeNull();
    const frames = current.event?.normalized.exception?.frames;
    expect(frames).toHaveLength(10);
    expect(frames?.at(-1)).toMatchObject({
      function: "generateTitle",
      lineno: 142,
      context_line: "  throw new Error(message)",
    });
    const previous = await openOccurrence(
      api,
      { ...target, eventId: current.history.olderId! },
      "",
      signal,
    );
    expect(
      previous.event?.normalized.exception?.frames?.at(-1),
    ).not.toHaveProperty("context_line");
  },
);
it("keeps V21 assignments and resolutions local to one running scenario", async () => {
  const api = createScenario("V21-list", now).api;
  const list = async () =>
    (
      await api.operatorIssues(
        new URLSearchParams("scope=all&status=unresolved&window=all"),
        signal,
      )
    ).items;
  const items = await list();
  expect(items.map((i) => i.id)).toEqual([317, 319, 318]);
  expect(items[2]?.dot?.status).toBe("assigned");
  const { group, event } = await openOccurrence(
    api,
    { project: "C", issueId: 319 },
    "",
    signal,
  );
  const assign = () =>
    api.dotmail!.assignDot(319, group.groupValidator, {
      id: "00000000-0000-4000-8000-000000000001",
      projectId: 3,
      eventId: event!.eventId,
      bindingVersion: 1,
      environment: "prod",
      instructions: "Test",
    });
  await expect(assign()).resolves.toMatchObject({ outcome: "accepted" });
  await expect(assign()).rejects.toThrow();
  expect((await list())[1]?.dot).toEqual({
    id: "00000000-0000-4000-8000-000000000001",
    status: "assigned",
  });
  expect((await api.getOperatorIssue(319, signal)).dot).toMatchObject({
    instructions: "Test",
  });
  expect(await api.mutateIssue("resolve", 319, group.groupValidator)).toBe(
    "confirmed",
  );
  expect(await api.mutateIssue("reopen", 319, group.groupValidator)).toBe(
    "stale",
  );
  expect((await list()).map((i) => i.id)).toEqual([317, 318]);
  const fresh = await createScenario("V21-list", now).api.getOperatorIssue(
    319,
    signal,
  );
  expect(fresh.dot).toBeUndefined();
  expect(fresh.issue.status).toBe("unresolved");
  const assigned = await createScenario(
    "V21-assigned",
    now,
  ).api.getOperatorIssue(319, signal);
  expect(assigned.dot?.status).toBe("assigned");
});

it("offers synthetic notification choices but never enrolls a device", async () => {
  const ordinary = createScenario("V21", now);
  expect((await ordinary.native.pushStatus()).configured).toBe(false);
  const { native, request } = createScenario("V21-notifications", now);
  expect(await native.pushStatus()).toMatchObject({
    configured: true,
    registered: false,
    optedIn: false,
  });
  const path = "/api/mobile/subscriptions";
  expect(await (await request(path)).json()).toMatchObject({
    enabled: true,
    selected: [],
    available: expect.arrayContaining([{ project: "C", environment: "prod" }]),
  });
  await expect(request(path, { method: "PUT" })).rejects.toThrow(
    "Unavailable in offline QA",
  );
  expect(() => native.configurePush({ enabled: true })).toThrow(
    "Unavailable in offline QA",
  );
});

it("offers an offline update preview without downloading or installing", async () => {
  const { native } = createScenario("V21-updates", now);
  expect(await native.checkUpdate({ manual: false })).toMatchObject({
    configured: true,
    currentVersion: "0.1.5",
    candidate: { version: "0.1.6", versionCode: 7, size: 2_097_152 },
  });
  expect(() => native.downloadUpdate()).toThrow("Unavailable in offline QA");
  expect(() => native.installUpdate()).toThrow("Unavailable in offline QA");
});
