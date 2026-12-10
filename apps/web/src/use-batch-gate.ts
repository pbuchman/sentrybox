import { useCallback, useMemo, useRef, useState } from "react";

interface BatchLease {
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
  const active = useRef<{ valid: boolean } | null>(null);
  const [busy, setBusy] = useState(false);
  const [abandonedDrains, setAbandonedDrains] = useState(0);
  const invalidate = useCallback(() => {
    if (active.current !== null) active.current.valid = false;
  }, []);
  return useMemo(
    () => ({
      busy,
      abandonedDrains,
      acquire() {
        if (active.current !== null) return null;
        const lease = { valid: true };
        active.current = lease;
        setBusy(true);
        return {
          isCurrent: () => lease.valid,
          release() {
            if (active.current !== lease) return;
            active.current = null;
            setBusy(false);
            if (!lease.valid) setAbandonedDrains((revision) => revision + 1);
          },
        };
      },
      invalidate,
    }),
    [abandonedDrains, busy, invalidate],
  );
}
