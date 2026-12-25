import { useDotmail } from "./components/dotmail-context.js";
import {
  useCallback,
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
} from "react";
import type { OperatorApi } from "./api/client.js";
import type { IssuePage } from "./api/operator-contract.js";
import { operatorParams } from "./issue-query.js";
import type { Refresh } from "./preferences.js";
import type { Queue } from "./use-issue-page.js";

interface SignalState {
  readonly first: IssuePage;
  readonly serverTime: string;
  readonly updates: boolean;
  readonly stale: boolean;
}
export interface RefreshState {
  readonly serverTime: string | undefined;
  readonly updates: boolean;
  readonly stale: boolean;
  readonly offline: boolean;
  check(): Promise<void>;
}

export function useQueueRefresh(
  api: OperatorApi,
  queue: Queue,
  paused: boolean,
  seconds: Refresh,
): RefreshState {
  const [hidden, setHidden] = useState(
    () => document.visibilityState === "hidden",
  );
  const [offline, setOffline] = useState(() => navigator.onLine === false);
  const [status, setStatus] = useState<SignalState | null>(null);
  const flight = useRef<AbortController | null>(null);
  const recheck = useDotmail()?.recheck;
  const first = queue.page?.first;
  const { beginEmptyPoll } = queue;
  const key = queue.applied.toString();
  const suspended = paused || hidden || offline;
  const idle = queue.busy === null && queue.failure === null;
  const previous = useRef({ first, suspended });

  useEffect(() => {
    const visibility = () => setHidden(document.visibilityState === "hidden");
    const unavailable = () => setOffline(true);
    const available = () => setOffline(false);
    document.addEventListener("visibilitychange", visibility);
    window.addEventListener("offline", unavailable);
    window.addEventListener("online", available);
    return () => {
      document.removeEventListener("visibilitychange", visibility);
      window.removeEventListener("offline", unavailable);
      window.removeEventListener("online", available);
    };
  }, []);

  const check = useCallback(async () => {
    if (
      !first ||
      flight.current ||
      suspended ||
      !idle ||
      document.visibilityState === "hidden"
    )
      return;
    const controller = new AbortController();
    flight.current = controller;
    try {
      // Preserve absolute endpoints. Rolling periods are evaluated at the new
      // server time, independently of the immutable displayed bounds.
      const replaceEmpty = beginEmptyPoll(first);
      const incoming = await api.operatorIssues(
        operatorParams(new URLSearchParams(key)),
        controller.signal,
      );
      await recheck?.(controller.signal);
      if (controller.signal.aborted) return;
      const updates = incoming.revision !== first.revision;
      if (replaceEmpty && (await replaceEmpty(incoming, controller.signal)))
        return;
      if (controller.signal.aborted) return;
      setStatus({
        first,
        serverTime: incoming.serverTime,
        updates,
        stale: false,
      });
    } catch {
      if (!controller.signal.aborted)
        setStatus((old) => ({
          first,
          serverTime: old?.first === first ? old.serverTime : first.serverTime,
          updates: old?.first === first && old.updates,
          stale: true,
        }));
    } finally {
      if (flight.current === controller) flight.current = null;
    }
  }, [api, beginEmptyPoll, first, idle, key, suspended, recheck]);

  useLayoutEffect(() => {
    const resumed =
      previous.current.first === first &&
      previous.current.suspended &&
      !suspended;
    previous.current = { first, suspended };
    let timer: number | undefined;
    if (first && !suspended && idle && seconds) {
      if (resumed) void check();
      timer = window.setInterval(() => void check(), seconds * 1000);
    }
    return () => {
      window.clearInterval(timer);
      flight.current?.abort();
      flight.current = null;
    };
  }, [check, seconds, first, idle, suspended]);

  // A poll and a later page can advance the display clock independently.
  // Keep both scoped to the loaded snapshot, without shifting its asOf.
  const observed = status && status.first === first ? status.serverTime : null;
  const loaded = queue.page?.serverTime;
  return {
    serverTime:
      observed && loaded && Date.parse(observed) > Date.parse(loaded)
        ? observed
        : loaded,
    updates: Boolean(
      queue.page?.updates ||
      (status && status.first === first && status.updates),
    ),
    stale: Boolean(status && status.first === first && status.stale),
    offline,
    check,
  };
}
