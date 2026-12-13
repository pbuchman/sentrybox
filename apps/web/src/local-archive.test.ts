import { expect, it } from "vitest";
import { createFixtureApi } from "./api/fixture-api.js";
import { archiveKey, visibleRows, pruneArchive } from "./local-archive.js";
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
