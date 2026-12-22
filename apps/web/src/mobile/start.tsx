import { useEffect, useRef, useState } from "react";
import { createRoot } from "react-dom/client";
import "./mobile.css";

type Bridge = { probe(): Promise<void> };
function bridge(): Bridge {
  const capacitor = (
    window as Window & {
      Capacitor?: { Plugins?: { SentryboxOperator?: Bridge } };
    }
  ).Capacitor;
  const plugin = capacitor?.Plugins?.SentryboxOperator;
  if (!plugin) throw new Error("SentryBox Android bridge unavailable");
  return plugin;
}

export function MobileStart({ probe }: { probe: () => Promise<void> }) {
  const [status, setStatus] = useState<"checking" | "offline" | "ready">(
    "checking",
  );
  const epoch = useRef(0);
  async function check() {
    const request = ++epoch.current;
    setStatus("checking");
    try {
      await probe();
      if (request === epoch.current) setStatus("ready");
    } catch {
      if (request === epoch.current) setStatus("offline");
    }
  }
  useEffect(() => {
    void check();
    return () => {
      epoch.current++;
    };
    // Initial check only; explicit retries are user initiated.
  }, []);
  return (
    <main className="sb-mobile sb-start">
      <h1>SentryBox</h1>
      {status === "offline" ? (
        <>
          <p role="alert">
            Cannot reach SentryBox. Check your connection and Tailscale.
          </p>
          <button type="button" onClick={() => void check()}>
            Retry
          </button>
        </>
      ) : (
        <p role="status">
          {status === "checking"
            ? "Checking connection…"
            : "Server is reachable."}
        </p>
      )}
    </main>
  );
}

export async function startMobile(root: HTMLElement): Promise<void> {
  createRoot(root).render(<MobileStart probe={async () => bridge().probe()} />);
}
