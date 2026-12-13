import { expect, it, vi } from "vitest";
import { ApiRequestError } from "./api/client.js";
import { createFixtureApi } from "./api/fixture-api.js";
import {
  archiveKey,
  visibleRows,
  pruneArchive,
  resolvedMarkers,
} from "./local-archive.js";
it("keeps markers specific to project, group, creation and generation, including when filters omit a row", async () => {
  const api = createFixtureApi();
  const rows = (
    await api.operatorIssues(
      new URLSearchParams("project=intexuraos"),
      new AbortController().signal,
    )
  ).items;
  const row = rows[0]!;
  const hidden = new Set([archiveKey(row)]);
  expect(visibleRows([row], hidden, "open")).toEqual([]);
  expect(visibleRows([row], hidden, "archived")).toEqual([row]);
  expect(visibleRows([row], hidden, "all")).toEqual([row]);
  expect(pruneArchive([...hidden], rows.slice(1))).toEqual([...hidden]);
  for (const next of [
    { ...row, generation: 2 },
    { ...row, createdAt: row.lastSeen },
    { ...row, status: "resolved" as const },
  ]) {
    expect(visibleRows([next], hidden, "archived")).toEqual([]);
    expect(pruneArchive([...hidden], [next])).toEqual([]);
  }
  expect(visibleRows([{ ...row, generation: 2 }], hidden, "open")).toHaveLength(
    1,
  );
  expect(
    archiveKey({ ...row, project: { ...row.project, slug: "other" } }),
  ).not.toBe(archiveKey(row));
  expect(pruneArchive([...hidden], [], [row])).toEqual([]);
});
it("keeps later generations and creation times when an older row arrives", async () => {
  const api = createFixtureApi();
  const page = await api.operatorIssues(
    new URLSearchParams("project=intexuraos"),
    new AbortController().signal,
  );
  const first = page.items.find((row) => row.id === 41)!;
  const old = { ...first, generation: 9 };
  const next = { ...first, generation: 10 };
  const replacement = { ...first, createdAt: first.lastSeen };
  const keys = [
    archiveKey(first),
    archiveKey(old),
    archiveKey(next),
    archiveKey(replacement),
  ];
  expect(pruneArchive(keys, [old])).toEqual(keys.slice(1));
  expect(pruneArchive(keys, [{ ...old, status: "resolved" }])).toEqual(
    keys.slice(2),
  );
  expect(pruneArchive(keys, [next])).toEqual(keys.slice(2));
  expect(pruneArchive(keys, [replacement])).toEqual(keys.slice(3));
});
it("bounds disputed reads and distinguishes a missing group from an unverified one", async () => {
  const api = createFixtureApi();
  const signal = new AbortController().signal;
  const { items } = await api.operatorIssues(
    new URLSearchParams("project=intexuraos&status=unresolved"),
    signal,
  );
  expect(items).toHaveLength(4);
  const resolved = items.find((row) => row.id === 41)!;
  expect(
    await api.mutateIssue("resolve", resolved.id, resolved.validator),
  ).toBe("confirmed");
  const held = Promise.withResolvers<void>();
  const getIssue = vi.fn<typeof api.getIssue>(async (id, signal) => {
    await held.promise;
    if (id === 42) throw new ApiRequestError(404, "Issue not found");
    if (id === 43) throw new ApiRequestError(404, "Read unavailable");
    return api.getIssue(id, signal);
  });
  const check = resolvedMarkers(
    { getIssue },
    items,
    new Set(),
    new Set(items.map(archiveKey)),
    signal,
  );
  expect(getIssue).toHaveBeenCalledTimes(3);
  held.resolve();
  const { expired, unverified } = await check;
  expect(getIssue.mock.calls.map(([id]) => id)).toEqual(
    items.map((row) => row.id),
  );
  expect(expired.map((row) => row.id).sort()).toEqual([41, 42]);
  expect(unverified).toBe(true);
});
