import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { spawnSync } from "node:child_process";
import { once } from "node:events";
import {
  chmod,
  copyFile,
  mkdir,
  mkdtemp,
  readFile,
  realpath,
  rm,
  symlink,
  writeFile,
} from "node:fs/promises";
import { createServer } from "node:http";
import { request } from "node:https";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { URL } from "node:url";
import process from "node:process";
import { setTimeout } from "node:timers/promises";
import test from "node:test";
import { chromium } from "@playwright/test";
import { build } from "vite";
import {
  linuxTopology,
  waitForNetworkQuiescence,
} from "./standalone-topology.mjs";

const root = resolve(import.meta.dirname, "../../..");
const starter = join(root, "deploy/standalone");
const command = (name, args, options = {}) => {
  const result = spawnSync(name, args, { encoding: "utf8", ...options });
  if (result.error) throw result.error;
  if (result.status !== 0)
    throw new Error(`${name} failed (${result.status}): ${result.stderr}`);
  return result.stdout.trim();
};

async function listen(server) {
  server.listen(0, "127.0.0.1");
  await once(server, "listening");
  return server.address().port;
}

async function unusedPort() {
  const server = createServer();
  const port = await listen(server);
  await new Promise((done) => server.close(done));
  return port;
}

function httpsCall(url, ca, options = {}) {
  return new Promise((resolveResponse, reject) => {
    const req = request(url, { ca, ...options }, (response) => {
      response.setEncoding("utf8");
      let text = "";
      response.on("data", (part) => {
        text += part;
      });
      response.on("end", () =>
        resolveResponse({ status: response.statusCode, text }),
      );
      response.on("error", reject);
    });
    req.on("error", reject);
    req.end();
  });
}

async function untilReady(check) {
  let failure;
  for (let attempt = 0; attempt < 60; attempt++) {
    try {
      await check();
      return;
    } catch (error) {
      failure = error;
    }
    await setTimeout(500);
  }
  throw failure;
}

async function nodeCapture(temp, packageName, dsn, caFile) {
  const client = join(temp, packageName === "@sentry/node" ? "sdk10" : "sdk8");
  await mkdir(join(client, "node_modules/@sentry"), { recursive: true });
  const link = join(client, "node_modules/@sentry/node");
  const packagePath = await realpath(join(root, "node_modules", packageName));
  await symlink(packagePath, link, "dir").catch((error) => {
    if (error.code !== "EEXIST") throw error;
  });
  await copyFile(join(starter, "capture.mjs"), join(client, "capture.mjs"));
  const id = command(process.execPath, [join(client, "capture.mjs")], {
    env: { ...process.env, SENTRY_DSN: dsn, NODE_EXTRA_CA_CERTS: caFile },
  });
  assert.match(id, /^[0-9a-f]{32}$/u);
  return id;
}

async function browserPages() {
  const [output] = await build({
    configFile: false,
    define: { "process.env.NODE_ENV": JSON.stringify("production") },
    logLevel: "silent",
    build: {
      lib: {
        entry: join(import.meta.dirname, "standalone-page.mjs"),
        name: "Capture",
        formats: ["iife"],
      },
      write: false,
    },
  });
  const script = output.output.find(({ type }) => type === "chunk").code;
  const server = createServer((req, res) => {
    if (req.url === "/sdk.js") {
      res.writeHead(200, { "Content-Type": "text/javascript" });
      res.end(script);
      return;
    }
    res.writeHead(200, { "Content-Type": "text/html" });
    res.end('<button>Throw exception</button><script src="/sdk.js"></script>');
  });
  const port = await listen(server);
  return {
    server,
    allowed: `http://127.0.0.1:${port}`,
    denied: `http://localhost:${port}`,
  };
}

test("the browser fixture waits for a new quiet window after a link change", async () => {
  let time = 0;
  await waitForNetworkQuiescence({
    snapshot: () => (time < 500 ? "before" : "after"),
    now: () => time,
    sleep: async (ms) => {
      time += ms;
    },
  });
  assert.equal(time, 2800);
});

test("persistent topology changes stop browser setup at its deadline", async () => {
  let time = 0;
  await assert.rejects(
    waitForNetworkQuiescence({
      snapshot: () => String(time),
      now: () => time,
      sleep: async (ms) => {
        time += ms;
      },
    }),
    /topology did not settle/u,
  );
  assert.equal(time, 12000);
});

test("unavailable topology observations never start Chromium", async () => {
  for (const unavailable of [undefined, null, "", " "]) {
    let time = 0;
    await assert.rejects(
      waitForNetworkQuiescence({
        snapshot: () => unavailable,
        now: () => time,
        sleep: async (ms) => {
          time += ms;
        },
      }),
      /topology did not settle/u,
    );
    assert.equal(time, 12000);
  }
});

test("an unavailable sample restarts the full quiet window", async () => {
  let time = 0;
  await waitForNetworkQuiescence({
    snapshot: () => (time >= 1000 && time < 3500 ? null : "steady"),
    now: () => time,
    sleep: async (ms) => {
      time += ms;
    },
  });
  assert.equal(time, 5800);
});

test("Linux topology samples require a present IPv4 loopback link and address", async () => {
  const headers = "Inter-| Receive\n face |bytes\n";
  const loopback = {
    lo: [{ family: "IPv4", address: "127.0.0.1", internal: true }],
  };
  assert.equal(
    await linuxTopology({
      readLinks: async () => headers,
      interfaces: () => loopback,
    }),
    null,
  );
  assert.equal(
    await linuxTopology({
      readLinks: async () => headers + " lo: 0\n",
      interfaces: () => ({}),
    }),
    null,
  );
  assert.equal(
    await linuxTopology({
      readLinks: async () => headers + " lo: 0\n",
      interfaces: () => loopback,
    }),
    '[["lo"],[["lo",[["IPv4","127.0.0.1",null]]]]]',
  );
});

test(
  "standalone HTTPS deployment stores default SDK events and survives recreation",
  { timeout: 180000 },
  async (t) => {
    assert.ok(
      process.env.SENTRYBOX_IMAGE,
      "Set SENTRYBOX_IMAGE to the built linux/amd64 image",
    );
    const temp = await mkdtemp(join(tmpdir(), "sentrybox-starter-"));
    t.after(() => rm(temp, { recursive: true, force: true }));
    const configFile = join(temp, "projects.json");
    const caFile = join(temp, "root.crt");
    const ingestPort = await unusedPort();
    let operatorPort = await unusedPort();
    while (operatorPort === ingestPort) operatorPort = await unusedPort();
    const pub = `https://localhost:${ingestPort}`;
    const operator = `https://localhost:${operatorPort}`;
    const config = JSON.parse(
      await readFile(join(starter, "projects.json"), "utf8"),
    );
    config.publicBaseUrl = pub;
    await writeFile(configFile, JSON.stringify(config));
    await chmod(configFile, 0o644);
    const project = `trial-${randomUUID()}`;
    const env = {
      ...process.env,
      SENTRYBOX_INGEST_PORT: String(ingestPort),
      SENTRYBOX_OPERATOR_PORT: String(operatorPort),
      SENTRYBOX_ORGANIZATION: "trial-shop",
      SENTRYBOX_PROJECT_CONFIG: configFile,
    };
    const compose = (args, input) =>
      command(
        "docker",
        [
          "compose",
          "-p",
          project,
          "-f",
          join(starter, "compose.yaml"),
          ...args,
        ],
        { env, input },
      );
    const admin = (script, args = [], input) =>
      compose(
        [
          "exec",
          "-T",
          "app",
          "node",
          `scripts/admin/${script}.mjs`,
          "--database",
          "/data/error-hub.sqlite",
          "--config",
          "/run/config/projects.json",
          ...args,
        ],
        input,
      );
    t.after(() => compose(["down", "--volumes", "--remove-orphans"]));
    compose(["up", "-d"]);
    let ca;
    const ready = async () => {
      const response = await httpsCall(operator + "/health/ready", ca);
      assert.equal(response.status, 200);
      assert.equal(JSON.parse(response.text).status, "ready");
    };
    await untilReady(async () => {
      compose([
        "cp",
        "proxy:/data/caddy/pki/authorities/local/root.crt",
        caFile,
      ]);
      ca = await readFile(caFile);
      await ready();
    });
    const json = async (path) => {
      const response = await httpsCall(operator + path, ca);
      assert.equal(response.status, 200);
      return JSON.parse(response.text);
    };
    const events = async () => {
      const all = [];
      for (const issue of (await json("/api/issues")).items) {
        all.push(...(await json(`/api/issues/${issue.id}/events`)).items);
      }
      return all;
    };
    const response = await httpsCall(pub + "/api/issues", ca);
    assert.equal(response.status, 404);
    const generated = admin("generate-project-config");
    const dsn = generated
      .split("\n")
      .find((line) => line.startsWith("checkout-staging="))
      .slice("checkout-staging=".length);
    const ids = [];
    for (const sdk of ["sentry-node-v8", "@sentry/node"]) {
      ids.push(await nodeCapture(temp, sdk, dsn, caFile));
    }
    for (const id of ids) {
      const row = (await events()).find((event) => event.id === id);
      assert.equal(row?.projectSlug, "checkout");
      assert.equal(row.environment, "staging");
    }
    const keyUrl = new URL(dsn);
    const retirementCheck = () =>
      httpsCall(pub + `/api/1/envelope/?sentry_key=${keyUrl.username}`, ca, {
        method: "OPTIONS",
      });
    assert.equal((await retirementCheck()).status, 204);
    const manage = (args, input) => admin("manage-ingest-key", args, input);
    const rotate = manage(["rotate", "--key", "checkout-staging"]);
    manage(["apply"], rotate);
    manage(["apply"], rotate);
    assert.equal((await retirementCheck()).status, 400);
    ids.push(
      await nodeCapture(temp, "@sentry/node", JSON.parse(rotate).dsn, caFile),
    );
    compose(["up", "-d", "--force-recreate", "app"]);
    await untilReady(ready);
    const stored = await events();
    assert.deepEqual(new Set(stored.map(({ id }) => id)), new Set(ids));
    const first = stored.find(({ id }) => id === ids[0]);
    const download = await json(`/api/events/${first.rowId}/download`);
    assert.equal(download.id, first.id);
    assert.equal(download.exception.value, "Checkout example for [REDACTED]");
    const issue = await json(`/api/issues/${first.issueId}`);
    const issueUrl = `/api/0/organizations/trial-shop/issues/${first.issueId}/`;
    const issueLink = (await json(issueUrl)).permalink;
    const eventLink = (await json(issueUrl + "events/" + first.id + "/"))
      .permalink;

    const pages = await browserPages();
    t.after(() => new Promise((done) => pages.server.close(done)));
    config.projects.push({
      id: 2,
      slug: "storefront",
      name: "Storefront",
      enabled: true,
    });
    config.ingestKeys.push({
      id: "storefront-staging",
      projectId: 2,
      environment: "staging",
      allowedOrigins: [pages.allowed],
    });
    await writeFile(configFile, JSON.stringify(config));
    const addition = manage(["add", "--key", "storefront-staging"]);
    manage(["apply"], addition);
    const browserDsn = JSON.parse(addition).dsn;
    if (process.platform === "linux") await waitForNetworkQuiescence();
    const browser = await chromium.launch();
    t.after(() => browser.close());
    // Trust is scoped to this synthetic Chromium context. Node verifies the local CA.
    const context = await browser.newContext({ ignoreHTTPSErrors: true });
    for (const link of [issueLink, eventLink]) {
      assert.ok(link.startsWith(operator + "/organizations/trial-shop/"));
      const page = await context.newPage();
      const failedResources = [];
      page.on("requestfailed", (request) => {
        const url = new URL(request.url());
        if (url.origin === operator && failedResources.length < 8) {
          failedResources.push(
            `${request.resourceType()} ${url.pathname}: ${request.failure()?.errorText}`,
          );
        }
      });
      page.on("response", (response) => {
        const url = new URL(response.url());
        if (
          url.origin === operator &&
          response.status() >= 400 &&
          failedResources.length < 8
        ) {
          failedResources.push(`${url.pathname}: HTTP ${response.status()}`);
        }
      });
      let evidenceRequests = 0;
      if (link === issueLink) {
        // Linux network changes can interrupt the first occurrence GET
        // after successful HTML/assets and issue metadata. Drop exactly one
        // read; the replay must reach the real packaged HTTPS backend.
        await page.route(
          (url) =>
            url.origin === operator &&
            url.pathname ===
              "/api/issues/" + String(first.issueId) + "/events/by-id" &&
            url.searchParams.has("eventId"),
          async (route) => {
            assert.equal(route.request().method(), "GET");
            evidenceRequests += 1;
            if (evidenceRequests === 1) {
              await route.abort("internetdisconnected");
            } else {
              await route.continue();
            }
          },
        );
      }
      try {
        const response = await page.goto(link);
        assert.equal(response.status(), 200);
        await page.getByRole("region", { name: "Stack trace" }).waitFor();
        await page.getByRole("region", { name: "Matching logs" }).waitFor();
        await page
          .getByRole("heading", { name: "Error", exact: true })
          .waitFor();
        await page
          .getByRole("heading", { name: issue.title, exact: true, level: 1 })
          .waitFor();
      } catch (cause) {
        const label = link === issueLink ? "issue" : "occurrence";
        throw new Error(
          `Packaged ${label} link did not render. Failed resources: ${failedResources.join("; ") || "none observed"}`,
          { cause },
        );
      }
      if (link === issueLink) assert.equal(evidenceRequests, 2);
      if (link === eventLink) {
        const selected = page.getByLabel("Selected occurrence metadata");
        await selected.getByText(first.id, { exact: true }).waitFor();
        const download = selected.getByRole("link", {
          name: /Download occurrence/u,
        });
        await download.waitFor();
        assert.equal(
          await download.getAttribute("href"),
          `/api/events/${first.rowId}/download`,
        );
      }
      await page.close();
    }
    for (const [origin, allowed] of [
      [pages.allowed, true],
      [pages.denied, false],
    ]) {
      const page = await context.newPage();
      await page.goto(origin);
      await page.evaluate((dsn) => globalThis.startCapture(dsn), browserDsn);
      const attempted = page.waitForRequest(
        (req) =>
          req.url().startsWith(pub + "/api/2/envelope/") &&
          req.method() === "POST",
      );
      await page.getByRole("button", { name: "Throw exception" }).click();
      await attempted;
      await page.waitForFunction(() => Boolean(globalThis.capturedId));
      const { captured, flushed } = await page.evaluate(async () => ({
        flushed: await globalThis.finishCapture(),
        captured: globalThis.capturedId,
      }));
      assert.equal(flushed, true);
      assert.match(captured, /^[a-f0-9]{32}$/u);
      const row = (await events()).find(({ id }) => id === captured);
      assert.equal(Boolean(row), allowed);
      if (allowed) {
        assert.equal(row.projectSlug, "storefront");
        assert.equal(row.environment, "staging");
      }
      await page.close();
    }
  },
);
