import { createRoot } from "react-dom/client";
import { App } from "./app.js";
import { createApiClient, createReadOnlyApi } from "./api/client.js";
import { viewParams } from "./issue-query.js";
import { createSessionFetch, type SessionEnd } from "./api/session.js";

const root = document.getElementById("root");
if (root === null) throw new Error("SentryBox root element is missing");
const consoleRoot = createRoot(root);
let expired = false;
void start().catch(() => {
  if (!expired)
    consoleRoot.render(
      <main className="standalone-state">
        <p role="alert">Cannot verify your session</p>
        <a href={consolePath(window.location)}>Try again</a>
      </main>,
    );
});

function consolePath({ pathname, search }: Location): string {
  if (
    !/^\/(?:organizations\/[a-z0-9][a-z0-9_-]*\/issues\/[1-9]\d*\/(?:events\/[\w-]+\/)?)?$/u.test(
      pathname,
    )
  )
    return "/";
  const params = new URLSearchParams(search);
  const filters = viewParams(params, true);
  for (const key of [...params.keys()]) {
    if (!filters.has(key) && !["issue", "event", "asOf"].includes(key))
      params.delete(key);
  }
  const next = params.size ? pathname + "?" + params.toString() : pathname;
  // Match consoleDestination on the server, including nested escapes.
  return next.length > 4096 || /%(?:25)*(?:2f|5c|0a|0d)/iu.test(next)
    ? "/"
    : next;
}

function loginTarget(reason: SessionEnd, location: Location): string {
  if (reason === "logout") return "/login";
  const params = new URLSearchParams({ state: "expired" });
  const next = consolePath(location);
  if (next !== "/") params.set("next", next);
  return "/login?" + params.toString();
}

async function start(): Promise<void> {
  if (import.meta.env.VITE_SENTRYBOX_FIXTURES === "1") {
    const { createFixtureApi } = await import("./api/fixture-api.js");
    consoleRoot.render(<App source="fixture" api={createFixtureApi()} />);
    return;
  }
  if (__SENTRYBOX_READ_ONLY_PROXY__) {
    consoleRoot.render(
      <App api={createReadOnlyApi(createApiClient())} readOnly />,
    );
    return;
  }
  const session = createSessionFetch((reason) => {
    expired = true;
    consoleRoot.unmount();
    window.location.replace(loginTarget(reason, window.location));
  });
  consoleRoot.render(
    <main className="standalone-state">
      <p role="status">Checking your session…</p>
    </main>,
  );
  const mode = await session.bootstrap().catch((error: unknown) => {
    session.dispose();
    throw error;
  });
  if (expired) return;
  if (mode === "google") {
    // Drop private DOM before freezing. A cached page can miss a logout in
    // another tab, so always revalidate through the server on restoration.
    window.addEventListener(
      "pagehide",
      (event) => {
        if (!event.persisted || expired) return;
        session.dispose();
        consoleRoot.unmount();
      },
      { once: true },
    );
    window.addEventListener("pageshow", (event) => {
      if (event.persisted) window.location.reload();
    });
  }
  consoleRoot.render(
    <App
      api={createApiClient(session, mode)}
      {...(mode === "google" ? { logout: session.logout } : {})}
    />,
  );
}
