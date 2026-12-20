import { createRoot } from "react-dom/client";
import { App } from "./app.js";
import { createApiClient, createReadOnlyApi } from "./api/client.js";
import { createSessionFetch } from "./api/session.js";

const root = document.getElementById("root");
if (root === null) throw new Error("SentryBox root element is missing");
const consoleRoot = createRoot(root);
let expired = false;
void start().catch(() => {
  if (!expired)
    consoleRoot.render(
      <p role="alert">
        Cannot verify your session. <a href="/">Try again</a>
      </p>,
    );
});

async function start() {
  if (import.meta.env.VITE_SENTRYBOX_FIXTURES === "1") {
    const { createFixtureApi } = await import("./api/fixture-api.js");
    consoleRoot.render(<App source="fixture" api={createFixtureApi()} />);
    return;
  }
  const readOnly =
    import.meta.env.DEV &&
    (__SENTRYBOX_READ_ONLY_PROXY__ ||
      import.meta.env.VITE_SENTRYBOX_ALLOW_MUTATIONS !== "1");
  if (readOnly) {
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
  const mode = await session.bootstrap();
  if (!expired)
    consoleRoot.render(
      <App
        api={createApiClient(session, mode)}
        {...(mode === "google" ? { logout: session.logout } : {})}
      />,
    );
}
