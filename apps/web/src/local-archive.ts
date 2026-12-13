import type { OperatorRow } from "./api/operator-contract.js";

export type ArchiveIssue = Pick<
  OperatorRow,
  "id" | "project" | "createdAt" | "generation" | "status"
>;

export type LocalView = "open" | "archived" | "all" | "resolved";

// The enclosing preferences key is specific to this origin and data source.
export function archiveKey(row: ArchiveIssue): string {
  return (
    row.project.slug +
    "#" +
    String(row.id) +
    "@" +
    row.createdAt +
    "/" +
    String(row.generation)
  );
}

export function visibleRows(
  rows: readonly OperatorRow[],
  archived: ReadonlySet<string>,
  view: LocalView,
): readonly OperatorRow[] {
  if (view === "all") return rows;
  return rows.filter((row) =>
    view === "resolved"
      ? row.status === "resolved"
      : row.status === "unresolved" &&
        archived.has(archiveKey(row)) === (view === "archived"),
  );
}

export function pruneArchive(
  keys: readonly string[],
  observed: readonly ArchiveIssue[],
  removed: readonly ArchiveIssue[] = [],
  candidates?: ReadonlySet<string>,
): readonly string[] {
  const rows = new Map(
    observed.map((row) => [row.project.slug + "#" + String(row.id), row]),
  );
  const deleted = new Set(removed.map(archiveKey));
  return keys.filter((key) => {
    if (deleted.has(key)) return false;
    if (candidates && !candidates.has(key)) return true;
    const [group, version] = key.split("@");
    const row = group && rows.get(group);
    if (!row || !version) return true;
    const [createdAt, generation] = version.split("/");
    if (!createdAt || !generation) return true;
    if (createdAt !== row.createdAt)
      return Date.parse(createdAt) > Date.parse(row.createdAt);
    const current = Number(generation);
    return (
      current > row.generation ||
      (current === row.generation && row.status === "unresolved")
    );
  });
}

export type ObserveArchive = (rows: readonly ArchiveIssue[]) => boolean;
