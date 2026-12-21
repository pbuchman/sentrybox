import { execFileSync } from "node:child_process";
import { once } from "node:events";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { createServer } from "node:https";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { expect, test } from "@playwright/test";
import { openSessions } from "../../server/src/auth/sessions.js";
import { createOperationsContext } from "../../server/src/operations.js";
import { createPrivateApp } from "../../server/src/private-app.js";
import { registerStaticUi } from "../../server/src/static-ui.js";
import { openDatabase } from "../../server/src/storage/database.js";

test.use({
  ignoreHTTPSErrors: true,
  trace: "off",
  screenshot: "off",
  video: "off",
});

test("the private HTML document preserves Origin on session mutations", async ({
  page,
}) => {
  const root = mkdtempSync(join(tmpdir(), "session-origin-"));
  const server = createServer();
  const database = openDatabase(":memory:");
  const sessions = openSessions(":memory:", Date.now);
  try {
    const key = join(root, "tls.key");
    const cert = join(root, "tls.crt");
    execFileSync(
      "openssl",
      [
        "req",
        "-x509",
        "-newkey",
        "rsa:2048",
        "-nodes",
        "-days",
        "1",
        "-subj",
        "/CN=127.0.0.1",
        "-keyout",
        key,
        "-out",
        cert,
      ],
      { stdio: "ignore" },
    );
    server.setSecureContext({
      cert: readFileSync(cert),
      key: readFileSync(key),
    });
    server.listen(0, "127.0.0.1");
    await once(server, "listening");
    const address = server.address();
    if (!address || typeof address === "string")
      throw new Error("Missing test listener");
    const host = "127.0.0.1:" + String(address.port);
    const origin = "https://" + host;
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
      privateOrigin: new URL(origin),
      organizationSlug: "demo",
      allowedHosts: [host],
      allowedOrigins: [origin],
      publicIngestHosts: ["ingest.test"],
    });
    try {
      writeFileSync(
        join(root, "index.html"),
        "<!doctype html><title>Console</title>",
      );
      registerStaticUi(app, { root, organizationSlug: "demo" });
      await app.ready();
      server.on("request", app.routing);
      await page.context().addCookies([
        {
          name: "__Host-sentrybox",
          value: sessions.issue("issuer", "subject"),
          url: origin,
          secure: true,
          httpOnly: true,
          sameSite: "Lax",
        },
      ]);
      const response = await page.goto(
        origin + "/organizations/demo/issues/1/",
      );
      await expect(page).toHaveTitle("Console");
      const statuses = await page.evaluate(async () => {
        const { csrf } = await (await fetch("/auth/session")).json();
        const post = async (path: string) =>
          (
            await fetch(path, {
              // Match the request policy used by createSessionFetch.
              mode: "same-origin",
              credentials: "same-origin",
              redirect: "error",
              cache: "no-store",
              method: "POST",
              headers: {
                "content-type": "application/json",
                "x-csrf-token": csrf,
              },
              body: "{}",
            })
          ).status;
        return [
          await post("/auth/activity"),
          await post("/auth/logout"),
          (await fetch("/auth/session")).status,
        ];
      });
      expect(statuses).toEqual([204, 204, 401]);
      expect(response?.headers()["referrer-policy"]).toBe("same-origin");
    } finally {
      await app.close();
    }
  } finally {
    server.closeAllConnections();
    server.close();
    sessions.close();
    database.close();
    rmSync(root, { recursive: true, force: true });
  }
});
