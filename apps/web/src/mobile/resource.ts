import { useCallback, useEffect, useRef, useState } from "react";
import { useDotRefresh, useDotmail } from "../components/dotmail-context.js";
import { createReadLane } from "./navigation.js";
interface View<T> {
  key: string;
  value: T | null;
  failed: boolean;
  busy: boolean;
  checked: number | null;
}
export function useMobileResource<T>(
  key: string,
  load: (signal: AbortSignal) => Promise<T>,
) {
  const [snapshot, setSnapshot] = useState<View<T>>({
    key,
    value: null,
    failed: false,
    busy: false,
    checked: null,
  });
  const access = useDotmail();
  const [dotReady, setDotReady] = useState(false);
  const lane = useRef(createReadLane());
  const busy = useRef(false);
  const run = useCallback(
    async (task = load) => {
      if (busy.current || document.visibilityState === "hidden") return;
      busy.current = true;
      const flight = lane.current.begin();
      const update = (old: View<T>) =>
        old.key === key
          ? old
          : { key, value: null, failed: false, busy: false, checked: null };
      setSnapshot((old) => ({ ...update(old), busy: true }));
      try {
        const value = await task(flight.signal);
        if (flight.current()) {
          if (task === load) setDotReady(true);
          setSnapshot({
            key,
            value,
            failed: false,
            busy: false,
            checked: Date.now(),
          });
        }
      } catch {
        if (flight.current())
          setSnapshot((old) => ({ ...update(old), failed: true, busy: false }));
      } finally {
        if (flight.current()) busy.current = false;
      }
    },
    [key, load],
  );
  const activeRun = useRef<typeof run | null>(null);
  useEffect(() => {
    activeRun.current = run;
    const active = lane.current;
    const read = () => {
      void run();
    };
    const visibility = () => {
      if (document.visibilityState === "hidden") {
        active.cancel();
        busy.current = false;
      } else read();
    };
    document.addEventListener("visibilitychange", visibility);
    read();
    const timer = window.setInterval(read, 30_000);
    return () => {
      activeRun.current = null;
      active.cancel();
      busy.current = false;
      window.clearInterval(timer);
      document.removeEventListener("visibilitychange", visibility);
    };
  }, [run]);
  function refreshAfterChange() {
    if (activeRun.current !== run) return;
    // A prior read, including a poll or page, can predate the decision or
    // grant. Keep diagnostics visible but suppress Dot until a full read.
    setDotReady(false);
    lane.current.cancel();
    busy.current = false;
    void run();
  }
  useDotRefresh(refreshAfterChange);
  return {
    value: snapshot.key === key ? snapshot.value : null,
    dotReady: snapshot.key === key && !snapshot.failed && dotReady,
    failed: snapshot.key === key && snapshot.failed,
    busy: snapshot.key !== key || snapshot.busy,
    lastChecked: snapshot.key === key ? snapshot.checked : null,
    refresh(task?: typeof load) {
      if (!task) access?.refresh();
      return run(task);
    },
    refreshAfterChange,
  };
}
export function usePullRefresh(refresh: () => void) {
  const start = useRef<number | null>(null);
  return {
    onTouchStart(event: React.TouchEvent) {
      start.current =
        window.scrollY === 0 ? (event.touches[0]?.clientY ?? null) : null;
    },
    onTouchCancel() {
      start.current = null;
    },
    onTouchEnd(event: React.TouchEvent) {
      const y = start.current;
      start.current = null;
      if (
        y !== null &&
        window.scrollY === 0 &&
        (event.changedTouches[0]?.clientY ?? 0) - y > 80
      )
        refresh();
    },
  };
}
