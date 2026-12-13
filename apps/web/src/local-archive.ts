import type { OperatorRow } from "./api/operator-contract.js";

export type LocalView = "open" | "archived" | "all" | "resolved";

// The enclosing preferences key is specific to this origin and data source.
export function archiveKey(row: OperatorRow): string {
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
  observed: readonly OperatorRow[],
  removed: readonly OperatorRow[] = [],
): readonly string[] {
  const keep = new Map(
    observed.map((row) => [
      row.project.slug + "#" + String(row.id),
      row.status === "resolved" ? null : archiveKey(row),
    ]),
  );
  const deleted = new Set(removed.map(archiveKey));
  return keys.filter((key) => {
    const current = keep.get(key.split("@")[0]!);
    return !deleted.has(key) && (current === undefined || current === key);
  });
}
