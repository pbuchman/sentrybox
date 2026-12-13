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
