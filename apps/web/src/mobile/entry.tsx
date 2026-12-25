import { Action } from "../design-system/controls.js";
import { AuthenticationScreen } from "../design-system/templates.js";
import { MaterialSymbol } from "../design-system/symbols.js";
import { useEffect, useRef, type ReactNode } from "react";
import { SignalMark } from "./mark.js";

const failures: Record<string, string> = {
  DNS_ERROR:
    "Your network couldn’t find the server (DNS). Switch networks or retry in a moment.",
  TLS_ERROR:
    "The server’s identity couldn’t be verified. Check your device’s date and time.",
  TIMEOUT: "The server took too long to respond. Try again in a moment.",
  REDIRECT:
    "The server returned an unexpected address. Check your network connection.",
  SERVER_ERROR:
    "The server couldn’t complete the request. Try again in a moment.",
  NOT_CONFIGURED:
    "This build has no server address. Install a configured version of SentryBox.",
};

export function connectionMessage(code: unknown) {
  if (!navigator.onLine)
    return "We’ll try again automatically when your connection returns.";
  return (
    (typeof code === "string" &&
      Object.hasOwn(failures, code) &&
      failures[code]) ||
    "Check your internet connection and try again."
  );
}

export async function boundedCheck<T>(request: Promise<T>): Promise<T> {
  let timer: number | undefined;
  try {
    return await Promise.race([
      request,
      new Promise<never>((_, reject) => {
        timer = window.setTimeout(() => reject({ code: "TIMEOUT" }), 20000);
      }),
    ]);
  } finally {
    window.clearTimeout(timer);
  }
}

export function Entry({
  title,
  description,
  busy,
  error,
  children,
  retry,
}: {
  title: string;
  description: string;
  busy?: boolean;
  error?: boolean;
  children?: ReactNode;
  retry?: (() => void) | undefined;
}) {
  const recovered = useRef(false);
  useEffect(() => {
    if (!busy && !retry) recovered.current = false;
    const recover = () => {
      if (document.visibilityState === "hidden") return;
      if (busy) recovered.current = true;
      else retry?.();
    };
    if (recovered.current && retry) {
      recovered.current = false;
      recover();
    }
    window.addEventListener("online", recover);
    return () => window.removeEventListener("online", recover);
  }, [busy, retry]);
  return (
    <main className="sb-mobile sb-shell sb-entry">
      <header className="sb-top">
        <SignalMark />
        <strong>SentryBox</strong>
      </header>
      <div className="sb-screen" role={error ? "alert" : "status"}>
        <AuthenticationScreen
          title={title}
          description={description}
          busy={!!busy}
          header={
            <div
              className="sb-entry-icon"
              data-error={!!error}
              aria-hidden="true"
            >
              {busy ? (
                <span />
              ) : (
                <MaterialSymbol
                  name={error ? "warning" : "verified_user"}
                  size={28}
                />
              )}
            </div>
          }
        >
          {children}
          {retry && (
            <Action intent="retry" onClick={retry}>
              Retry
            </Action>
          )}
        </AuthenticationScreen>
      </div>
    </main>
  );
}
