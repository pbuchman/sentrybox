import { readFile } from "node:fs/promises";
import { createServer } from "node:http";
import { gunzipSync } from "node:zlib";
import { expect, test } from "@playwright/test";
import { openSessions } from "../../server/src/auth/sessions.js";
import { createOperationsContext } from "../../server/src/operations.js";
import { createPrivateApp } from "../../server/src/private-app.js";
import { openDatabase } from "../../server/src/storage/database.js";
import {
  seedClock,
  seedOperatorDatabase,
} from "../../server/test/operator-seed.fixture.js";

test.use({ trace: "off", screenshot: "off", video: "off" });

test("Google session saves a JSON occurrence and a decompressible issue archive", async ({
  page,
  baseURL,
}) => {
  const database = openDatabase(":memory:");
  const facts = seedOperatorDatabase(database, seedClock, "queue");
  const sessions = openSessions(":memory:", Date.now);
  const server = createServer();
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  const address = server.address();
  if (!address || typeof address === "string")
    throw new Error("Missing test listener");
  const host = "127.0.0.1:" + String(address.port);
  const origin = "http://" + host;
  const app = createPrivateApp({
    auth: {
      mode: "google",
      sessions,
      registry: { verify: () => null, reload: () => {} },
      google: {
        async begin() {
          throw new Error();
        },
        async finish() {
          throw new Error();
        },
      },
    },
    database,
    operations: createOperationsContext(),
    privateOrigin: new URL("https://" + host),
    organizationSlug: "demo",
    allowedHosts: [host],
    allowedOrigins: [origin],
    publicIngestHosts: ["ingest.test"],
    now: () => seedClock,
  });
  try {
    await app.ready();
    server.on("request", app.routing);
    // Model a returning session in a clean browser. The HTTPS session tests
    // cover the initial cleanup POST with the real private origin.
    expect((await page.context().storageState()).origins.length).toBe(0);
    const session = sessions.issue("issuer", "subject");
    expect(sessions.confirmBrowserReady(session)).toBe(true);
    await page.context().addCookies([
      {
        name: "__Host-sentrybox",
        value: session,
        url: "https://" + host,
        secure: true,
        httpOnly: true,
        sameSite: "Lax",
      },
    ]);
    // Serve only the frontend from Vite. Fetch reaches the unmodified private
    // routes over HTTP so that the browser applies actual Content-Encoding.
    await page.route(
      (url) =>
        !url.pathname.startsWith("/api/") && !url.pathname.startsWith("/auth/"),
      async (route) => {
        const url = new URL(route.request().url());
        await route.fulfill({
          response: await route.fetch({
            url: new URL(url.pathname + url.search, baseURL).href,
          }),
        });
      },
    );
    await page.route("**/auth/activity", (route) =>
      route.fulfill({ status: 204 }),
    );
    await page.goto(origin + "/?project=shop-api&issue=1");
    await expect(
      page.getByRole("button", { name: "Account menu", exact: true }),
    ).toBeVisible();

    const occurrence = page.waitForEvent("download");
    await page.getByRole("link", { name: /Download occurrence/ }).click();
    const event = await occurrence;
    expect(event.suggestedFilename()).toMatch(/\.json$/u);
    const parsed = JSON.parse(await readFile(await event.path(), "utf8"));
    expect(parsed.id).toBe(facts.groups[0]!.events[0]!.id);

    await page.getByLabel("More issue actions").click();
    const archive = page.waitForEvent("download");
    const headers = page.waitForResponse((response) =>
      response.url().includes("/api/issues/1/download"),
    );
    await page.getByRole("link", { name: "Download issue" }).click();
    const response = await headers;
    expect(response.headers()["content-type"]).toBe("application/gzip");
    expect(response.headers()["content-encoding"]).toBeUndefined();
    const saved = await archive;
    expect(saved.suggestedFilename()).toBe("issue-1.ndjson.gz");
    const rows = gunzipSync(await readFile(await saved.path()))
      .toString("utf8")
      .trimEnd()
      .split("\n");
    expect(rows).toHaveLength(143);
    expect(rows.map((line) => JSON.parse(line).id).sort()).toEqual(
      facts.groups[0]!.events.map((e) => e.id).sort(),
    );
  } finally {
    server.closeAllConnections();
    server.close();
    await app.close();
    sessions.close();
    database.close();
  }
});
