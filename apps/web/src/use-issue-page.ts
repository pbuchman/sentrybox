import { useDotmail } from "./components/dotmail-context.js";
import { useCallback, useLayoutEffect, useRef, useState } from "react";
import { ApiRequestError, type OperatorApi } from "./api/client.js";
import type { IssuePage } from "./api/operator-contract.js";
import type { ObserveArchive } from "./local-archive.js";
import { usePreferences } from "./preferences.js";
import { operatorParams } from "./issue-query.js";

import type { ReturnPoint } from "./return-point.js";
type Empty = "retention" | "resolved" | "filtered";
interface Snapshot extends IssuePage {
  readonly first: IssuePage;
  readonly archiveRead: {
    readonly from: number;
    readonly observe: ObserveArchive;
  };
  readonly depth: number;
  readonly seen: ReadonlySet<string>;
  readonly updates: boolean;
  readonly empty: Empty | null;
}

async function classifyEmpty(
  api: OperatorApi,
  applied: URLSearchParams,
  page: IssuePage,
  signal: AbortSignal,
): Promise<Empty> {
  const scope = new URLSearchParams();
  let filtered = false;
  for (const [key, value] of applied) {
    if (key === "scope" || key === "project") scope.append(key, value);
    else if (
      !["status", "sort"].includes(key) &&
      !(key === "window" && value === "all")
    )
      filtered = true;
  }
  const status = applied.get("status");
  if (!filtered && status === "all") return "retention";
  scope.set("limit", "1");
  scope.set("asOf", page.asOf);
  const sample = await api.operatorIssues(scope, signal);
  if (sample.asOf !== page.asOf) throw new Error("Inconsistent queue snapshot");
  if (!sample.items.length) return "retention";
  return !filtered &&
    (status === "unresolved" || status === "archived") &&
    sample.items[0]?.status === "resolved"
    ? "resolved"
    : "filtered";
}

type PagePosition = Pick<ReturnPoint, "asOf" | "depth">;
type Operation = "initial" | "more" | "refresh";
type Failure = Operation | "restart";
export type Queue = ReturnType<typeof useIssuePage>;

export function useIssuePage(
  api: OperatorApi,
  applied: URLSearchParams,
  restore: ReturnPoint | undefined,
  onRefresh: () => void,
) {
  const key = applied.toString();
  const recheck = useDotmail()?.recheck;
  const { beginArchiveRead } = usePreferences();
  const [page, setPage] = useState<Snapshot | null>(null);
  const [busy, setBusy] = useState<Operation | null>(null);
  const [failure, setFailure] = useState<Failure | null>(null);
  const current = useRef<Snapshot | null>(null);
  const entered = useRef(false);
  const request = useRef<AbortController | null>(null);

  const cancel = useCallback(() => {
    request.current?.abort();
    request.current = null;
    setBusy(null);
    setFailure(null);
  }, []);
  const publish = useCallback((snapshot: Snapshot | null) => {
    current.current = snapshot;
    setPage(snapshot);
  }, []);
  const load = useCallback(
    async (
      operation: Operation,
      point?: PagePosition,
      poll?: { page: IssuePage; observe: ObserveArchive },
    ): Promise<Snapshot | null> => {
      const previous = current.current;
      const more = operation === "more";
      if (!key || (more && (request.current || !previous?.nextCursor)))
        return null;
      request.current?.abort();
      const controller = new AbortController();
      request.current = controller;
      const signal = controller.signal;
      setBusy(operation);
      setFailure(null);
      const params = new URLSearchParams(key);
      const projects = params.getAll("project");
      const depth =
        point?.depth ?? (operation === "refresh" ? previous?.depth : 0) ?? 0;
      const rows = new Map(
        (more ? previous?.items : [])?.map((item) => [item.id, item]),
      );
      const archiveRead = {
        from: rows.size,
        observe: poll?.observe ?? beginArchiveRead(),
      };
      let header = more ? previous : null;
      let serverTime: string;
      let cursor = header?.nextCursor ?? null;
      const seen = new Set(header?.seen);
      let updates = header?.updates ?? false;
      try {
        do {
          const query = operatorParams(params, header?.asOf ?? point?.asOf);
          if (cursor) {
            seen.add(cursor);
            query.set("cursor", cursor);
          }
          const incoming =
            poll && !header
              ? poll.page
              : await api.operatorIssues(query, signal);
          if (signal.aborted) return null;
          if (
            (query.has("asOf") && query.get("asOf") !== incoming.asOf) ||
            (incoming.nextCursor && seen.has(incoming.nextCursor))
          ) {
            setFailure("restart");
            return null;
          }
          for (const item of incoming.items) {
            if (
              params.get("scope") !== "all" &&
              !projects.includes(item.project.slug)
            )
              continue;
            if (rows.has(item.id)) updates = true;
            else rows.set(item.id, item);
          }
          header ??= {
            ...incoming,
            first: incoming,
            archiveRead,
            seen,
            updates,
            empty: null,
            depth: 0,
          };
          serverTime = incoming.serverTime;
          cursor = incoming.nextCursor;
          // A user-initiated append reads exactly one page. Recovery accounts for overlaps.
        } while (!more && cursor && rows.size < depth);
        const empty =
          !rows.size && !cursor
            ? await classifyEmpty(api, params, header, signal)
            : null;
        // Screen entry and grant-triggered pinned rereads already checked
        // access. Other refreshes, filter changes and appends must check it.
        if (entered.current && !poll && !point) await recheck?.(signal);
        if (signal.aborted) return null;
        const snapshot = {
          ...header,
          archiveRead,
          serverTime,
          items: [...rows.values()],
          nextCursor: cursor,
          seen,
          updates,
          empty,
          depth: rows.size,
        };
        entered.current = true;
        publish(snapshot);
        if (poll) onRefresh();
        return snapshot;
      } catch (error) {
        if (!signal.aborted)
          setFailure(
            cursor && error instanceof ApiRequestError && error.status === 400
              ? "restart"
              : operation,
          );
        return null;
      } finally {
        if (request.current === controller) {
          request.current = null;
          setBusy(null);
        }
      }
    },
    [api, key, publish, beginArchiveRead, onRefresh, recheck],
  );
  useLayoutEffect(() => {
    publish(null);
    cancel();
    if (key) void load("initial", restore);
    return () => {
      request.current?.abort();
      request.current = null;
    };
  }, [key, load, publish, cancel, restore]);

  const reconcile = useCallback(
    (hidden: ReadonlySet<number>, resolved: ReadonlySet<number>) => {
      const value = current.current;
      if (value)
        publish({
          ...value,
          items: value.items
            .filter((item) => !hidden.has(item.id))
            .map((item) =>
              resolved.has(item.id)
                ? { ...item, status: "resolved" as const }
                : item,
            ),
        });
    },
    [publish],
  );
  // An empty snapshot has no rows or reading position to preserve. Capture
  // archive changes before polling and reuse the result only for that snapshot.
  const beginEmptyPoll = useCallback(
    (first: IssuePage) => {
      const snapshot = current.current;
      if (!snapshot?.empty || snapshot.first !== first || request.current)
        return null;
      const observe = beginArchiveRead();
      return async (page: IssuePage, signal: AbortSignal) => {
        if (current.current !== snapshot || request.current) return false;
        if (page.revision !== first.revision) {
          void load("refresh", undefined, { page, observe });
          return true;
        }
        // The revision covers only matching rows. A first issue may already
        // exist outside the filters. Keep the current guide mounted while
        // checking the unfiltered scope at this poll's asOf.
        if (
          snapshot.empty !== "retention" ||
          page.items.length ||
          page.nextCursor
        )
          return false;
        const empty = await classifyEmpty(
          api,
          new URLSearchParams(key),
          page,
          signal,
        );
        if (
          signal.aborted ||
          current.current !== snapshot ||
          request.current ||
          empty === snapshot.empty
        )
          return false;
        publish({ ...snapshot, ...page, first: page, empty });
        onRefresh();
        return true;
      };
    },
    [api, beginArchiveRead, key, load, onRefresh, publish],
  );

  const refresh = useCallback(
    (position?: PagePosition) => load("refresh", position),
    [load],
  );
  const loadMore = useCallback(() => load("more"), [load]);
  const restart = useCallback(async () => {
    const snapshot = await load("initial");
    if (snapshot) onRefresh();
    return snapshot;
  }, [load, onRefresh]);
  return {
    page,
    busy,
    failure,
    beginEmptyPoll,
    refresh,
    loadMore,
    restart,
    cancel,
    reconcile,
    applied,
  };
}
