import { useEffect, useRef, type ReactNode } from "react";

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
  menu,
  retry,
}: {
  title: string;
  description: string;
  busy?: boolean;
  error?: boolean;
  children?: ReactNode;
  menu?: ReactNode;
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
        <svg aria-hidden="true" width="30" height="30" viewBox="0 0 32 32">
          <rect width="32" height="32" rx="6" fill="#29263d" />
          <path fill="#edeaff" d="M16 3 29 10 16 17 3 10Z" />
          <path fill="#b7acff" d="M3 12 15 19V30L3 23Z" />
          <path fill="#8f7eff" d="M29 12 17 19V30L29 23Z" />
        </svg>
        <strong>SentryBox</strong>
        {menu}
      </header>
      <div className="sb-screen">
        <section className="sb-card">
          <div
            className="sb-entry-icon"
            data-error={!!error}
            aria-hidden="true"
          >
            {busy ? (
              <span />
            ) : (
              <svg
                width="28"
                height="28"
                viewBox="0 0 24 24"
                fill="none"
                stroke="currentColor"
                strokeWidth="1.8"
                strokeLinecap="round"
                strokeLinejoin="round"
              >
                {error ? (
                  <path d="M12 8v5m0 3v.2M10.3 4a2 2 0 0 1 3.4 0l8 14a2 2 0 0 1-1.7 3H4a2 2 0 0 1-1.7-3Z" />
                ) : (
                  <path d="M12 2 3.5 5.5V11c0 5 4 9 8.5 11 4.5-2 8.5-6 8.5-11V5.5ZM8 12l3 3 5-6" />
                )}
              </svg>
            )}
          </div>
          <div role={error ? "alert" : "status"}>
            <h1>{title}</h1>
            <p>{description}</p>
          </div>
          {children}
          {retry && (
            <button type="button" onClick={retry}>
              Retry
            </button>
          )}
        </section>
      </div>
    </main>
  );
}
