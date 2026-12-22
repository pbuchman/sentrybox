import { Entry, boundedCheck, connectionMessage } from "./entry.js";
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
      await boundedCheck(probe());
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
  }, []);
  const failed = status === "offline";
  return (
    <Entry
      busy={status === "checking"}
      error={failed}
      title={
        failed
          ? navigator.onLine
            ? "Can’t reach SentryBox"
            : "No internet connection"
          : "Connecting…"
      }
      description={
        failed
          ? connectionMessage(null)
          : status === "checking"
            ? "Checking connection…"
            : "Server is reachable."
      }
      retry={failed ? check : undefined}
    />
  );
}

export async function startMobile(root: HTMLElement): Promise<void> {
  const client = createRoot(root);
  const mount = (bridge: ReturnType<typeof mobileBridge>) =>
    client.render(
      <AccountGate
        bridge={bridge}
        renderOperator={(state) => (
          <MobileShell key={state.profile.accountKey} {...state} />
        )}
      />,
    );
  try {
    mount(mobileBridge());
  } catch {
    client.render(
      <MobileStart
        probe={async () => {
          const bridge = mobileBridge();
          await boundedCheck(bridge.probe());
          mount(bridge);
        }}
      />,
    );
  }
}
