import { useEffect, useRef, useState } from "react";
import { createRoot } from "react-dom/client";
import "./mobile.css";
import { AccountGate } from "./account.js";
import { MobileShell } from "./shell.js";
import { mobileBridge } from "./transport.js";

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
  const client = createRoot(root);
  try {
    const bridge = mobileBridge();
    client.render(
      <AccountGate
        bridge={bridge}
        renderOperator={(state) => (
          <MobileShell key={state.profile.accountKey} {...state} />
        )}
      />,
    );
  } catch {
    client.render(<MobileStart probe={async () => mobileBridge().probe()} />);
  }
}
