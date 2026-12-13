import { useCallback, useMemo, useRef, useState } from "react";

interface BatchLease {
  readonly signal: AbortSignal;
  readonly isCurrent: () => boolean;
  readonly release: () => void;
}

export interface BatchGate {
  readonly busy: boolean;
  readonly abandonedDrains: number;
  readonly acquire: () => BatchLease | null;
  readonly invalidate: () => void;
}

/** One gate per app instance, independent of keyed route mounts. */
export function useBatchGate(): BatchGate {
  const active = useRef<AbortController | null>(null);
  const [busy, setBusy] = useState(false);
  const [abandonedDrains, setAbandonedDrains] = useState(0);
  const invalidate = useCallback(() => {
    active.current?.abort();
  }, []);
  return useMemo(
    () => ({
      busy,
      abandonedDrains,
      acquire() {
        if (active.current !== null) return null;
        const lease = new AbortController();
        active.current = lease;
        setBusy(true);
        return {
          signal: lease.signal,
          isCurrent: () => !lease.signal.aborted,
          release() {
            if (active.current !== lease) return;
            active.current = null;
            setBusy(false);
            if (lease.signal.aborted)
              setAbandonedDrains((revision) => revision + 1);
          },
        };
      },
      invalidate,
    }),
    [abandonedDrains, busy, invalidate],
  );
}
