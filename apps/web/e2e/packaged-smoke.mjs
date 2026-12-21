import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { once } from "node:events";
import { readFileSync } from "node:fs";
import process from "node:process";
import { URL } from "node:url";
import { connect } from "node:net";
import { join } from "node:path";
import { createServer } from "node:tls";
import { chromium } from "@playwright/test";

const [privateHost, port, temporaryDirectory] = process.argv.slice(2);
if (
  privateHost !== "verify.sentrybox.invalid:8443" ||
  !/^\d{1,5}$/u.test(port)
) {
  throw new Error(
    "Expected the isolated container verifier's host and bound port",
  );
}
// Match the configured HTTPS origin used by the operator listener. Terminate
// TLS on loopback and forward the browser's bytes unchanged to the container.
const cert = join(temporaryDirectory, "browser.crt");
const key = join(temporaryDirectory, "browser.key");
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
    "/CN=verify.sentrybox.invalid",
    "-keyout",
    key,
    "-out",
    cert,
  ],
  { stdio: "ignore" },
);
const proxy = createServer(
  { cert: readFileSync(cert), key: readFileSync(key) },
  (downstream) => {
    const upstream = connect(Number(port), "127.0.0.1");
    downstream.on("error", () => upstream.destroy());
    upstream.on("error", () => downstream.destroy());
    downstream.on("close", () => upstream.destroy());
    upstream.pipe(downstream).pipe(upstream);
  },
);
proxy.listen(0, "127.0.0.1");
await once(proxy, "listening");
proxy.unref();
const browser = await chromium.launch({
  channel: process.env.SENTRYBOX_CHROME_CHANNEL || undefined,
  args: [
    "--no-proxy-server",
    `--host-resolver-rules=MAP ${privateHost} 127.0.0.1:${proxy.address().port}`,
  ],
});
try {
  const page = await browser.newPage({ ignoreHTTPSErrors: true });
  const origin = `https://${privateHost}`;
  const fetching = ["/api/projects", "/api/system/status"].map((path) =>
    page.waitForResponse((r) => new URL(r.url()).pathname === path),
  );
  const [projects, status, document] = await Promise.all([
    ...fetching,
    page.goto(origin),
  ]);
  assert.ok(document.ok() && projects.ok() && status.ok());
  const catalogue = await projects.json();
  assert.equal(catalogue.canCreate, false);
  assert.ok(Array.isArray(catalogue.items));
  const enabled = catalogue.items.filter((project) => project.enabled);
  if (enabled.length > 0) {
    await page.getByRole("heading", { name: "Issues", level: 1 }).waitFor();
    let waiting = false;
    if (catalogue.items.length === 1) {
      const history = await page.evaluate(async (id) => {
        const response = await globalThis.fetch(
          "/api/operator/projects/" + id + "/ingest-state",
          { cache: "no-store" },
        );
        if (!response.ok) throw new Error("Cannot verify project history");
        return response.json();
      }, enabled[0].id);
      assert.equal(history.v, 1);
      assert.ok(["waiting", "unknown", "received"].includes(history.state));
      waiting = history.state === "waiting";
    }
    await page
      .getByRole("heading", {
        name: waiting
          ? "Waiting for your first event"
          : "No events in the retention period",
      })
      .waitFor();
    assert.equal(
      await page
        .getByRole("button", { name: "View integration guide" })
        .count(),
      waiting ? 1 : 0,
    );
  } else {
    await page
      .getByRole("heading", {
        name: catalogue.items.length
          ? "No active projects"
          : "No projects available",
        level: 1,
      })
      .waitFor();
  }
  await page.evaluate(() => document.fonts.ready);
  assert.ok(await page.evaluate(() => document.fonts.check("14px Inter")));
  assert.equal(await page.title(), "SentryBox");
} finally {
  await browser.close();
  proxy.close();
}
