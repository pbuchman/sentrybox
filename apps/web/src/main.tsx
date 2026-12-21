import { createRoot } from "react-dom/client";
import { App } from "./app.js";
import { createApiClient, createReadOnlyApi } from "./api/client.js";
import { viewParams } from "./issue-query.js";
import { createSessionFetch } from "./api/session.js";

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
  const current = new URLSearchParams(search);
  const params = viewParams(current, true);
  for (const key of ["issue", "event"])
    for (const value of current.getAll(key)) params.append(key, value);
  return params.size ? pathname + "?" + params.toString() : pathname;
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
  const session = createSessionFetch(() => {
    expired = true;
    consoleRoot.unmount();
    window.location.replace("/login");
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
  if (!expired)
    consoleRoot.render(
      <App
        api={createApiClient(session, mode)}
        {...(mode === "google" ? { logout: session.logout } : {})}
      />,
    );
}
