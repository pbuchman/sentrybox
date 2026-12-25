import { flushSync } from "react-dom";
import { createRoot } from "react-dom/client";
import { App } from "./app.js";
import { createApiClient, createReadOnlyApi } from "./api/client.js";
import { createLibraryPort } from "./api/library.js";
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
  if (pathname === "/" && search === "?settings=dot") return "/?settings=dot";
  // Decode keys for the allowlist, but preserve each original field. For
  // example, a literal slash in a filter is allowed while %2F is rejected.
  const filters = viewParams(new URLSearchParams(search), true);
  const fields = search
    .slice(1)
    .split("&")
    .filter((field) => {
      const key = new URLSearchParams(field).keys().next().value;
      return (
        key !== undefined &&
        (filters.has(key) || ["issue", "event", "asOf"].includes(key))
      );
    });
  const next = fields.length ? pathname + "?" + fields.join("&") : pathname;
  // Match consoleDestination on the server, including nested escapes.
  return next.length > 4096 || /[^!-~]|\\|%(?:25)*(?:2f|5c|0a|0d)/iu.test(next)
    ? "/"
    : next;
}

function loginTarget(reason: SessionEnd, location: Location): string {
  if (reason === "changed") return "/";
  if (reason === "renewed") return consolePath(location);
  if (reason === "logout") return "/login";
  const params = new URLSearchParams({ state: "expired" });
  const next = consolePath(location);
  if (next !== "/") params.set("next", next);
  return "/login?" + params.toString();
}

async function start(): Promise<void> {
  if (import.meta.env.VITE_SENTRYBOX_FIXTURES === "1") {
    const { createFixtureApi } = await import("./api/fixture-api.js");
    consoleRoot.render(
      <App
        source="fixture"
        api={createFixtureApi()}
        viewer={{ email: "alex@example.com", name: "Alex", picture: null }}
        logout={async () => window.location.reload()}
      />,
    );
    return;
  }
  if (__SENTRYBOX_READ_ONLY_PROXY__) {
    consoleRoot.render(
      <App api={createReadOnlyApi(createApiClient())} readOnly />,
    );
    return;
  }
  const checking = (
    <main className="standalone-state">
      <p role="status">Checking your session…</p>
    </main>
  );
  const session = createSessionFetch((reason) => {
    consoleRoot.unmount();
    window.location.replace(loginTarget(reason, window.location));
  });
  // Hide private content immediately, even when another tab is still
  // waiting for the server to confirm logout.
  session.invalidated.addEventListener(
    "abort",
    () => {
      expired = true;
      flushSync(() => consoleRoot.render(checking));
    },
    { once: true },
  );
  consoleRoot.render(checking);
  const mode = await session.bootstrap().catch((error: unknown) => {
    if (!expired) session.dispose();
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
  const accountKey = session.accountKey();
  consoleRoot.render(
    <App
      api={createApiClient(session, mode)}
      {...(mode === "google"
        ? {
            logout: session.logout,
            viewer: session.viewer(),
            accountPreferences: {
              initial: session.preferences(),
              ...(accountKey
                ? {
                    accountKey,
                    library: createLibraryPort(session),
                    legacyOwnerVerified: session.legacyOwnerVerified(),
                  }
                : {}),
              browserStorage: session.browserStorage,
              savePreferences: session.savePreferences,
            },
          }
        : {})}
    />,
  );
}
