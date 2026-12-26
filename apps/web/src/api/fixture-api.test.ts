import { describe, expect, it } from "vitest";
import { createFixtureApi } from "./fixture-api.js";

describe("fixture occurrence filters", () => {
  const signal = new AbortController().signal;
  it.each([
    ["service", "worker-service", 48, "fixture-41-1"],
    ["release", "2026.07.29-b", 48, "fixture-41-1"],
    ["release", "~v1:n", 47, "fixture-41-2"],
    ["environment", "production", 143, "fixture-41-0"],
    ["from", "2026-07-30T11:31:00.000Z", 2, "fixture-41-0"],
    ["to", "2026-07-30T11:31:00.000Z", 142, "fixture-41-1"],
  ])(
    "applies %s=%s to stored occurrences and facet counts",
    async (key, value, count, eventId) => {
      const api = createFixtureApi();
      const result = await api.operatorIssues(
        new URLSearchParams({
          project: "intexuraos",
          query: "undefined",
          issueId: "41",
          [key]: value,
        }),
        signal,
      );
      expect(result.items).toEqual([
        expect.objectContaining({
          id: 41,
          matchingCount: count,
          matchingEventId: eventId,
        }),
      ]);
      expect(result.facets?.project[0]?.count).toBe(count);
    },
  );

  it("combines selected releases with OR and different facets on the same occurrence with AND", async () => {
    const api = createFixtureApi();
    const filters = new URLSearchParams([
      ["project", "intexuraos"],
      ["query", "undefined"],
      ["release", "2026.07.29-b"],
      ["release", "~v1:n"],
      ["service", "whatsapp-service"],
    ]);
    const result = await api.operatorIssues(filters, signal);
    expect(result.items[0]?.matchingCount).toBe(47);
    filters.append("environment", "staging");
    expect((await api.operatorIssues(filters, signal)).items).toEqual([]);
  });
});
describe("operator demo", () => {
  const signal = new AbortController().signal;
  const scope = "project=intexuraos";
  const p = (suffix = "") => new URLSearchParams(scope + suffix);
  it("pairs matches with one source, separates duplicate titles and uses demo time", async () => {
    const api = createFixtureApi();
    const page = await api.operatorIssues(p(), signal);
    expect(page.serverTime).toBe("2026-07-30T12:00:00.000Z");
    expect(page.from).toBeNull();
    expect(page.chartFrom).toBe("2026-06-30T12:00:00.000Z");
    const [a, b] = page.items;
    expect(a?.id).toBe(41);
    expect(a?.source.service).toBe("whatsapp-service");
    expect(a?.bins.reduce((total, n) => total + n, 0)).toBe(143);
    expect(b).toMatchObject({
      id: 45,
      title: a?.title,
      source: { service: "checkout-worker", culprit: "settleInvoice" },
    });
    expect(
      (
        await api.getIssueEvent(45, b!.matchingEventId)
      )?.normalized.exception?.frames?.at(-1)?.function,
    ).toBe("settleInvoice");
    const release = await api.operatorIssues(
      p("&environment=production&release=2026.07.29-b"),
      signal,
    );
    const staging = await api.operatorIssues(p("&environment=staging"), signal);
    expect(staging.items).toMatchObject([
      { id: 45, matchingCount: 21, occurrenceCount: 21 },
    ]);
    expect(release.items).toMatchObject([
      {
        id: 41,
        matchingCount: 48,
        occurrenceCount: 143,
        matchingEventId: "fixture-41-1",
        source: { service: "worker-service" },
      },
    ]);
    expect(release.items[0]!.bins).toHaveLength(24);
    expect(release.items[0]!.bins.reduce((total, n) => total + n, 0)).toBe(48);
    expect(staging.facets?.environment.map((i) => i.value)).toContain(
      "production",
    );
    expect(
      (
        await api.operatorIssues(
          p("&environment=staging&service=worker-service"),
          signal,
        )
      ).items,
    ).toEqual([]);
    expect(await api.projectCounts(signal)).toMatchObject({
      intexuraos: 4,
      "empty-fixture": 0,
    });
    await expect(api.mutateIssue("resolve", 41, a!.validator)).resolves.toBe(
      "confirmed",
    );
    expect((await api.projectCounts(signal)).intexuraos).toBe(3);
    expect(
      (await api.operatorIssues(p("&issueId=41"), signal)).items[0]?.validator,
    ).not.toBe(a?.validator);
  });
  it("checks the frozen validator, including parallel gestures, before changing the fixture", async () => {
    const api = createFixtureApi();
    const read = async () =>
      (await api.operatorIssues(p("&issueId=41"), signal)).items[0]!;
    const first = await read();
    const results = await Promise.all([
      api.mutateIssue("resolve", 41, first.validator),
      api.mutateIssue("resolve", 41, first.validator),
    ]);
    expect(results.sort()).toEqual(["confirmed", "stale"]);
    const second = await read();
    expect(second.status).toBe("resolved");
    expect(await api.mutateIssue("delete", 41, first.validator)).toBe("stale");
    expect(await api.mutateIssue("reopen", 41, second.validator)).toBe(
      "confirmed",
    );
    const third = await read();
    expect(third.status).toBe("unresolved");
    expect(await api.mutateIssue("delete", 41, third.validator)).toBe(
      "confirmed",
    );
    expect(await api.mutateIssue("delete", 41, third.validator)).toBe(
      "missing",
    );
    await expect(api.getIssue(41)).rejects.toMatchObject({ status: 404 });
  });
  it("moves the clock only on a fresh read and binds cursors to their ordering", async () => {
    let time = Date.parse("2026-07-30T12:00:00.000Z");
    const api = createFixtureApi(() => new Date(time));
    const first = p("&window=15m&limit=1");
    const page = await api.operatorIssues(first, signal);
    expect(page.nextCursor).toBeTruthy();
    time += 3600000;
    expect((await api.operatorIssues(first, signal)).items).toEqual([]);
    first.set("cursor", page.nextCursor!);
    first.set("asOf", page.asOf);
    expect((await api.operatorIssues(first, signal)).items[0]?.id).toBe(45);
    first.set("sort", "events-asc");
    await expect(api.operatorIssues(first, signal)).rejects.toThrow();
    expect(
      (
        await api.operatorIssues(
          new URLSearchParams(
            "scope=set&project=website&project=intexuraos&sort=severity-desc",
          ),
          signal,
        )
      ).items[0]?.id,
    ).toBe(42);
    await expect(
      api.operatorIssues(new URLSearchParams(), signal),
    ).rejects.toThrow();
    await expect(
      api.operatorIssues(p(), AbortSignal.abort()),
    ).rejects.toThrow();
  });
  it("seeks directly to a retained event and pages either way without changing selection", async () => {
    const api = createFixtureApi();
    const params = p(
      "&environment=production&release=2026.07.29-b&anchor=fixture-41-80&limit=3",
    );
    const page = await api.operatorHistory(41, params, signal);
    expect(page).toMatchObject({
      mode: "all",
      membership: "outside",
      selectedId: "fixture-41-80",
      matchingCount: 48,
      retainedCount: 143,
      olderId: "fixture-41-81",
      newerId: "fixture-41-79",
    });
    expect(page.items.map((i) => i.id)).toEqual([
      "fixture-41-79",
      "fixture-41-80",
      "fixture-41-81",
    ]);
    for (const direction of ["older", "newer"] as const) {
      const next = new URLSearchParams(params);
      next.set("asOf", page.asOf);
      next.set("mode", "all");
      next.set("direction", direction);
      next.set(
        "cursor",
        page[direction === "older" ? "olderCursor" : "newerCursor"]!,
      );
      const more = await api.operatorHistory(41, next, signal);
      expect(more.items.map((i) => i.id)).toEqual(
        (direction === "older" ? [82, 83, 84] : [76, 77, 78]).map(
          (i) => "fixture-41-" + String(i),
        ),
      );
      expect(more.selectedId).toBe(page.selectedId);
    }
    params.set("anchor", "expired");
    expect(await api.operatorHistory(41, params, signal)).toMatchObject({
      membership: "missing",
      selectedId: null,
      items: [],
      latestId: "fixture-41-0",
    });
    params.delete("anchor");
    expect(await api.operatorHistory(41, params, signal)).toMatchObject({
      membership: "matching",
      selectedId: "fixture-41-1",
      olderId: "fixture-41-4",
    });
  });
});
it.each([
  "status=all",
  "window=custom",
  "from=bad",
  "issueId=-1",
  "limit=0",
  "level=oops",
  "window=wrong",
  "sort=oops",
  "cursor=",
  "extra=something",
  "query=a&query=b",
])("rejects invalid demo operator input %s", async (invalid) => {
  const params = new URLSearchParams("project=intexuraos&" + invalid);
  await expect(
    createFixtureApi().operatorIssues(params, new AbortController().signal),
  ).rejects.toThrow();
});
it("models one pending redrive on the original fixture entry per session", async () => {
  const api = createFixtureApi();
  await expect(api.retryDelivery(77)).rejects.toMatchObject({ status: 404 });
  const attempts = await Promise.allSettled([
    api.retryDelivery(7042),
    api.retryDelivery(7042),
  ]);
  expect(attempts[0]).toMatchObject({
    status: "fulfilled",
    value: { originalOutboxId: 7042, state: "pending", attempts: 0 },
  });
  expect(attempts[1]).toMatchObject({
    status: "rejected",
    reason: { status: 409 },
  });
  expect((await api.getIssue(42)).deliveries[0]?.redrives).toHaveLength(1);
  expect(
    (await createFixtureApi().getIssue(42)).deliveries[0]?.redrives,
  ).toHaveLength(0);
});

it("keeps instructions in the original address detail and prevents a second submission", async () => {
  const api = createFixtureApi();
  const signal = new AbortController().signal;
  const dot = api.dotmail;
  expect(dot).toBeDefined();
  const initial = await dot!.status(signal);
  await dot!.connect(initial!.bindingVersion);
  const connected = await dot!.status(signal);
  const saved = await dot!.update(connected!.bindingVersion, {
    recipient: "demo@dotmail.com",
    enabled: true,
  });
  const { groupValidator } = await api.getOperatorIssue(41);
  const input = {
    id: crypto.randomUUID(),
    bindingVersion: saved!.bindingVersion,
    projectId: 1,
    environment: "production",
    eventId: "fixture-41-1",
    instructions: "demo",
  };
  await expect(
    dot!.assignDot(41, groupValidator, {
      ...input,
      bindingVersion: connected!.bindingVersion,
    }),
  ).rejects.toThrow();
  await dot!.assignDot(41, groupValidator, input);
  await expect(
    dot!.assignDot(41, groupValidator, { ...input, id: crypto.randomUUID() }),
  ).rejects.toThrow();
  const rows = await api.operatorIssues(
    new URLSearchParams("scope=all"),
    signal,
  );
  expect(rows.items.find((item) => item.id === 41)?.dot).toEqual({
    id: input.id,
    status: "assigned",
  });
  expect((await api.getOperatorIssue(41)).dot?.instructions).toBe("demo");
  const next = await dot!.update(saved!.bindingVersion, {
    recipient: "second@dotmail.com",
    enabled: true,
  });
  expect((await api.getOperatorIssue(41)).dot?.instructions).toBeNull();
  expect(next!.lastSentAt).toBeNull();
  await dot!.update(next!.bindingVersion, "disconnect");
  expect((await api.getOperatorIssue(41)).dot).toBeUndefined();
});
