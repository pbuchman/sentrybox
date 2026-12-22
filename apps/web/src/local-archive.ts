import { ApiRequestError, type OperatorApi } from "./api/client.js";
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

// A manual Reopen preserves generation. The Resolve reply may already be
// older than a marker added by a second tab. Only check those disputed
// identities, never all loaded issues or the current filtered queue.
export async function resolvedMarkers(
  api: Pick<OperatorApi, "getIssue">,
  targets: readonly ArchiveIssue[],
  prior: ReadonlySet<string>,
  current: ReadonlySet<string>,
  scope: AbortSignal,
) {
  const expired = new Set<string>();
  const disputed: ArchiveIssue[] = [];
  for (const target of targets) {
    const key = archiveKey(target);
    if (!current.has(key)) continue;
    if (prior.has(key)) expired.add(key);
    else disputed.push(target);
  }

  let unverified = false;
  if (disputed.length) {
    const signal = AbortSignal.any([scope, AbortSignal.timeout(4000)]);
    const check = async (target: ArchiveIssue) => {
      const key = archiveKey(target);
      if (!current.has(key)) return;
      try {
        signal.throwIfAborted();
        const row = await api.getIssue(target.id, signal);
        signal.throwIfAborted();
        if (
          row.id !== target.id ||
          row.project.id !== target.project.id ||
          row.project.slug !== target.project.slug ||
          row.createdAt !== target.createdAt ||
          row.generation !== target.generation ||
          (row.status !== "unresolved" && row.status !== "resolved")
        )
          unverified = true;
        else if (row.status === "resolved") expired.add(key);
      } catch (error) {
        if (
          !signal.aborted &&
          error instanceof ApiRequestError &&
          error.status === 404 &&
          error.message === "Issue not found"
        )
          expired.add(key);
        else unverified = true;
      }
    };
    for (let i = 0; i < disputed.length; i += 3) {
      await Promise.all(disputed.slice(i, i + 3).map(check));
    }
  }

  // Storage events can invalidate a key again while the reads are pending.
  return {
    expired: targets.filter(
      (row) => current.has(archiveKey(row)) && expired.has(archiveKey(row)),
    ),
    unverified,
  };
}

export type ArchiveFailure = "storage" | "unverified";
export const archiveCheckWarning =
  "Could not verify the local archive. Check the issue before changing it.";

const androidArchiveKey = (account: string) =>
  "sentrybox.android-archive.v1." + account;
export function readAndroidArchive(account: string): readonly string[] {
  try {
    const raw: unknown = JSON.parse(
      localStorage.getItem(androidArchiveKey(account)) ?? "[]",
    );
    return Array.isArray(raw)
      ? raw
          .filter(
            (v: unknown): v is string =>
              typeof v === "string" &&
              /^[\w.-]+#[1-9]\d*@\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d(?:\.\d+)?Z\/\d+$/u.test(
                v,
              ),
          )
          .slice(-1024)
      : [];
  } catch {
    return [];
  }
}
export function saveAndroidArchive(account: string, keys: readonly string[]) {
  try {
    localStorage.setItem(
      androidArchiveKey(account),
      JSON.stringify(keys.slice(-1024)),
    );
    return true;
  } catch {
    return false;
  }
}
