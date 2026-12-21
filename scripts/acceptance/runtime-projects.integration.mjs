import assert from "node:assert/strict";
import { execFile, spawn, spawnSync } from "node:child_process";
import { createHash, randomBytes, randomUUID } from "node:crypto";
import { once } from "node:events";
import { readFile, stat, writeFile } from "node:fs/promises";
import { createRequire } from "node:module";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { promisify } from "node:util";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { Worker } from "node:worker_threads";
import { openDatabase } from "../../apps/server/dist/src/storage/database.js";
import { migrateDatabase } from "../../apps/server/dist/src/storage/migrate.js";
import { request } from "node:https";
import { gunzipSync } from "node:zlib";
import process from "node:process";
import test from "node:test";
import { openAdminDatabase } from "../admin/generate-project-config.mjs";
import { productionProject } from "../admin/operator-production-project.mjs";
import { startMixedFixture } from "./mixed-fixture.mjs";

const sdkCapture = `
import * as Sentry from '@sentry/node';
const parts = [];
for await (const chunk of process.stdin) parts.push(chunk);
const input = JSON.parse(Buffer.concat(parts));
Sentry.init({ dsn: input.dsn, environment: input.environment,
  integrations: [], defaultIntegrations: false, sendClientReports: false });
const eventId = Sentry.captureException(new Error(input.name));
if (!await Sentry.flush(5_000)) process.exit(1);
process.stdout.write(eventId);
`;

async function sdk(fixture, dsn, environment, name) {
  assert.ok(
    fixture.ingest.hostname === "127.0.0.1" &&
      URL.parse(dsn)?.origin === fixture.ingest.origin,
    "SDK input must target the isolated ingest listener",
  );
  const child = spawn(
    process.execPath,
    ["--input-type=module", "-e", sdkCapture],
    {
      env: { HOME: fixture.directory, NODE_EXTRA_CA_CERTS: fixture.ca },
      stdio: ["pipe", "pipe", "ignore"],
    },
  );
  const result = once(child, "close");
  const chunks = [];
  child.stdout.on("data", (chunk) => chunks.push(chunk));
  child.stdin.end(JSON.stringify({ dsn, environment, name }));
  const [status] = await result;
  assert.equal(status, 0, "fixture SDK did not finish");
  const id = Buffer.concat(chunks).toString();
  assert.match(id, /^[a-f0-9]{32}$/u);
  return id;
}

function call(origin, path, ca, { method = "GET", headers = {}, body } = {}) {
  return new Promise((resolve, reject) => {
    const req = request(
      new URL(path, origin),
      {
        ca,
        method,
        signal: AbortSignal.timeout(8_000),
        headers: {
          ...headers,
          ...(body === undefined
            ? {}
            : { "content-length": Buffer.byteLength(body) }),
        },
      },
      (res) => {
        const chunks = [];
        res.on("data", (chunk) => chunks.push(chunk));
        res.on("error", reject);
        res.on("end", () =>
          resolve({
            status: res.statusCode,
            headers: res.headers,
            body: Buffer.concat(chunks).toString(),
            rawBody: Buffer.concat(chunks),
          }),
        );
      },
    );
    req.on("error", reject);
    req.end(body);
  });
}

const issueRows = (fixture, id) => {
  const db = openAdminDatabase(fixture.database);
  try {
    return db
      .prepare("SELECT project_id,environment FROM events WHERE event_id=?")
      .all(id);
  } finally {
    db.close();
  }
};

for (const profile of ["standalone", "mixed"]) {
  test(
    `private API creates a working SDK DSN immediately in an open ${profile} runtime`,
    { timeout: 45_000 },
    async (t) => {
      const token = randomBytes(32).toString("hex");
      let reference;
      const fixture = await startMixedFixture({
        runtimeProjects: {
          profile,
          token,
          seed: randomBytes(32).toString("hex"),
          onReference: (lines) => {
            reference = lines
              .split("\n")
              .find((line) =>
                line.startsWith(
                  profile === "mixed"
                    ? "intexuraos-backend-dev="
                    : "checkout-staging=",
                ),
              )
              .split("=")[1];
          },
        },
      });
      t.after(() => fixture.close());
      const ca = await readFile(fixture.ca);
      const original = fixture.generation();
      const boundary = {
        method: "POST",
        headers: {
          origin: fixture.operator.origin,
          authorization: `Bearer ${token}`,
          "content-type": "application/json",
          "idempotency-key": randomUUID(),
        },
        body: JSON.stringify({
          slug: "runtime-fixture",
          name: "Runtime Fixture",
        }),
      };
      const referenceEnvironment = profile === "mixed" ? "dev" : "staging";
      const originalReference = await sdk(
        fixture,
        reference,
        referenceEnvironment,
        "D2 reference before create",
      );
      assert.deepEqual(issueRows(fixture, originalReference), [
        { project_id: 1, environment: referenceEnvironment },
      ]);
      for (const unauthorized of [fixture.ingest, fixture.worker]) {
        assert.equal(
          (await call(unauthorized, "/api/projects", ca, boundary)).status,
          404,
        );
        assert.equal(
          (await call(unauthorized, "/api/projects", ca)).status,
          404,
        );
      }
      const before = await call(fixture.operator, "/api/projects", ca);
      assert.ok(
        !JSON.parse(before.body).items.some(
          (p) => p.slug === "runtime-fixture",
        ),
      );
      const response = await call(
        fixture.operator,
        "/api/projects",
        ca,
        boundary,
      );
      assert.equal(response.status, 201);
      assert.equal(response.headers["cache-control"], "no-store");
      const { project, ingest } = JSON.parse(response.body);
      assert.equal(
        ingest.url,
        `${fixture.ingest.origin}/api/${project.id}/envelope/`,
      );
      const after = await call(fixture.operator, "/api/projects", ca);
      assert.deepEqual(
        JSON.parse(after.body).items.find((p) => p.id === project.id),
        project,
      );
      const zero = await call(
        fixture.operator,
        "/api/issues?project=runtime-fixture",
        ca,
      );
      assert.deepEqual(JSON.parse(zero.body).items, []);
      const id = await sdk(
        fixture,
        ingest.dsn,
        ingest.environment,
        "D2 immediate SDK event",
      );
      assert.deepEqual(issueRows(fixture, id), [
        { project_id: Number(project.id), environment: "staging" },
      ]);
      const issues = await call(
        fixture.operator,
        "/api/issues?project=runtime-fixture",
        ca,
      );
      const savedIssue = JSON.parse(issues.body).items[0];
      const events = await call(
        fixture.operator,
        `/api/issues/${savedIssue.id}/events`,
        ca,
      );
      assert.ok(
        JSON.parse(events.body).items.some(
          (event) => event.id === id && event.environment === "staging",
        ),
      );
      const wrongUrl = new URL(ingest.dsn);
      wrongUrl.pathname = "/1";
      assert.deepEqual(
        issueRows(
          fixture,
          await sdk(fixture, wrongUrl.href, "staging", "D2 foreign project"),
        ),
        [],
      );
      assert.deepEqual(
        issueRows(
          fixture,
          await sdk(
            fixture,
            ingest.dsn,
            "production",
            "D2 foreign environment",
          ),
        ),
        [],
      );
      const preflight = await call(
        fixture.ingest,
        new URL(ingest.url).pathname +
          `?sentry_key=${new URL(ingest.dsn).username}`,
        ca,
        {
          method: "OPTIONS",
          headers: {
            origin: "https://browser.example.test",
            "access-control-request-method": "POST",
          },
        },
      );
      assert.equal(preflight.status, 400);
      const again = await call(fixture.operator, "/api/projects", ca, boundary);
      assert.equal(again.status, 200);
      assert.ok(again.body === response.body, "Retry changed the receipt");
      const againReference = await sdk(
        fixture,
        reference,
        referenceEnvironment,
        "D2 reference after create",
      );
      assert.deepEqual(issueRows(fixture, againReference), [
        { project_id: 1, environment: referenceEnvironment },
      ]);
      const db = openAdminDatabase(fixture.database);
      try {
        assert.equal(
          db
            .prepare(
              "SELECT count(*) FROM projects p JOIN project_ingest_keys k ON k.project_id=p.id WHERE p.slug=?",
            )
            .pluck()
            .get(project.slug),
          1,
        );
        assert.deepEqual(
          db
            .prepare("SELECT state FROM webhook_outbox WHERE project_id=?")
            .pluck()
            .all(Number(project.id)),
          ["suppressed"],
        );
        assert.equal(fixture.webhookAttempts.length, 0);
      } finally {
        db.close();
      }
      assert.deepEqual(fixture.generation(), original);
      // A deliberately separate restart/recovery test, not part of the proof above.
      if (profile === "standalone") {
        assert.deepEqual(
          await fixture.recreateWithInvalidProvisionCredentials(),
          ["Optional project provisioning disabled: invalid configuration"],
        );
        const catalog = await call(fixture.operator, "/api/projects", ca);
        assert.equal(catalog.status, 200);
        assert.equal(JSON.parse(catalog.body).canCreate, false);
        assert.ok(
          JSON.parse(catalog.body).items.some((p) => p.id === project.id),
        );
        assert.equal(
          (await call(fixture.operator, "/api/projects", ca, boundary)).status,
          404,
        );
        assert.deepEqual(
          issueRows(
            fixture,
            await sdk(
              fixture,
              ingest.dsn,
              "staging",
              "D2 existing dynamic key after feature switch off",
            ),
          ),
          [{ project_id: Number(project.id), environment: "staging" }],
        );
        assert.deepEqual(
          issueRows(
            fixture,
            await sdk(
              fixture,
              reference,
              referenceEnvironment,
              "D2 reference after feature switch off",
            ),
          ),
          [{ project_id: 1, environment: referenceEnvironment }],
        );
        assert.equal(fixture.generation().starts, original.starts + 1);
      }
    },
  );
}

test("separate API grants issue staging and production DSNs for Python Envelopes", async (t) => {
  const token = randomBytes(32).toString("hex");
  const prodToken = randomBytes(32).toString("hex");
  const fixture = await startMixedFixture({
    runtimeProjects: {
      profile: "mixed",
      token,
      prodToken,
      seed: randomBytes(32).toString("hex"),
      prodSeed: randomBytes(32).toString("hex"),
      onReference: () => {},
    },
  });
  t.after(() => fixture.close());
  const projects = [];
  for (const environment of ["staging", "prod"]) {
    const path = join(fixture.directory, environment + ".json");
    const tokenPath = path + ".token";
    await writeFile(tokenPath, environment === "prod" ? prodToken : token, {
      mode: 0o600,
      flag: "wx",
    });
    const operationId = randomUUID();
    const create = (output) =>
      promisify(execFile)(
        process.execPath,
        [
          fileURLToPath(
            new URL("../admin/manage-ingest-key.mjs", import.meta.url),
          ),
          "create-project",
          "--origin",
          fixture.operator.origin,
          "--slug",
          "example-" + environment,
          "--name",
          "Example " + environment,
          "--environment",
          environment,
          "--token-file",
          tokenPath,
          "--request-id",
          operationId,
          "--out",
          output,
        ],
        { env: { NODE_EXTRA_CA_CERTS: fixture.ca } },
      );
    await create(path);
    const { project, ingest } = JSON.parse(await readFile(path, "utf8"));
    assert.equal(ingest.environment, environment);
    projects.push({ path, environment, id: Number(project.id), create });
  }
  assert.notEqual(projects[0].id, projects[1].id);
  const send = async ({ path, environment, id }) => {
    const { stdout } = await promisify(execFile)(
      "python3",
      [
        fileURLToPath(
          new URL(
            "../../docs/examples/standalone/send-error.py",
            import.meta.url,
          ),
        ),
        path,
      ],
      { env: { PATH: process.env.PATH, SSL_CERT_FILE: fixture.ca } },
    );
    const eventId = stdout.trim();
    assert.match(eventId, /^[0-9a-f]{32}$/u);
    assert.deepEqual(issueRows(fixture, eventId), [
      { project_id: id, environment },
    ]);
  };
  for (const project of projects) await send(project);
  await fixture.recreate();
  for (const project of projects) {
    const replay = project.path + ".replay";
    await project.create(replay);
    assert.ok(
      (await readFile(replay)).equals(await readFile(project.path)),
      "receipt changed",
    );
    await send(project);
  }
});

const webRequire = createRequire(
  new URL("../../apps/web/package.json", import.meta.url),
);

test(
  "T11 two browsers see UI and CLI projects and the first staging SDK event through one HTTPS app",
  { timeout: 45_000 },
  async (t) => {
    const { chromium, expect } = webRequire("@playwright/test");
    const token = randomBytes(32).toString("hex");
    let reference;
    const fixture = await startMixedFixture({
      runtimeProjects: {
        profile: "mixed",
        token,
        seed: randomBytes(32).toString("hex"),
        onReference: (lines) => {
          reference = lines
            .split("\n")
            .find((line) => line.startsWith("intexuraos-backend-dev="))
            .split("=")[1];
        },
      },
    });
    let browser;
    t.after(async () => {
      await browser?.close();
      await fixture.close();
    });
    const ca = await readFile(fixture.ca);
    const oldEvent = await sdk(
      fixture,
      reference,
      "dev",
      "D2 existing dashboard reference",
    );
    assert.deepEqual(issueRows(fixture, oldEvent), [
      { project_id: 1, environment: "dev" },
    ]);
    browser = await chromium.launch({ headless: true });
    // Only for the disposable self-signed browser fixture. SDK and CLI require its exact CA.
    const owner = await browser.newContext({
      ignoreHTTPSErrors: true,
      viewport: { width: 1366, height: 850 },
    });
    const observer = await browser.newContext({
      ignoreHTTPSErrors: true,
      viewport: { width: 1366, height: 850 },
    });
    const a = await owner.newPage();
    const b = await observer.newPage();
    const stablePath = "/?project=intexuraos-backend&status=all";
    await Promise.all([
      a.goto(new URL(stablePath, fixture.operator).href),
      b.goto(new URL(stablePath, fixture.operator).href),
    ]);
    await Promise.all(
      [a, b].map((page) =>
        page
          .getByRole("button", { name: "New project", exact: true })
          .waitFor(),
      ),
    );
    const original = fixture.generation();
    const locations = [a.url(), b.url()];
    const lifetimes = await Promise.all(
      [a, b].map((page) => page.evaluate(() => performance.timeOrigin)),
    );

    await a.getByRole("button", { name: "New project", exact: true }).click();
    const form = a.getByRole("dialog", { name: "New project" });
    await form.getByLabel("Project name").fill("Joined UI Fixture");
    await form.getByLabel("Project slug").fill("joined-ui-fixture");
    await form.getByLabel("Provisioning token").fill(token);
    const apiReply = a.waitForResponse(
      (res) =>
        new URL(res.url()).pathname === "/api/projects" &&
        res.request().method() === "POST",
    );
    await form
      .getByRole("button", { name: "Create project", exact: true })
      .click();
    const answer = await apiReply;
    assert.equal(answer.status(), 201);
    const uiReceipt = await answer.json();
    await form
      .getByRole("heading", { name: "Staging project created" })
      .waitFor();
    assert.ok(
      await a
        .locator(".project-navigation")
        .getByText("Joined UI Fixture", { exact: true })
        .count(),
    );
    const receiptVisible = async () =>
      (await form.getByTestId("project-dsn").textContent()) ===
      uiReceipt.ingest.dsn;
    assert.ok(
      await receiptVisible(),
      "The displayed DSN must match the receipt",
    );
    await expect(form.getByText("Waiting for your first event")).toBeVisible();
    const captureFresh = async (label, receipt) => {
      const inventory = await call(
        fixture.operator,
        `/api/issues?project=${receipt.project.slug}`,
        ca,
      );
      assert.deepEqual(JSON.parse(inventory.body).items, []);
      const id = await sdk(
        fixture,
        receipt.ingest.dsn,
        "staging",
        `D2 joined ${label} SDK event`,
      );
      assert.deepEqual(issueRows(fixture, id), [
        { project_id: Number(receipt.project.id), environment: "staging" },
      ]);
      const queue = await call(
        fixture.operator,
        `/api/operator/issues?project=${receipt.project.slug}`,
        ca,
      );
      assert.equal(queue.status, 200);
      const rows = JSON.parse(queue.body).items;
      assert.equal(rows.length, 1);
      assert.equal(rows[0].project.slug, receipt.project.slug);
      assert.equal(rows[0].matchingEventId, id);
      assert.equal(rows[0].source.environment, "staging");
    };
    await Promise.all([
      captureFresh("UI", uiReceipt),
      b
        .getByRole("navigation", { name: "Projects" })
        .getByText("Joined UI Fixture", { exact: true })
        .waitFor({ timeout: 2000 }),
    ]);

    await form.getByRole("button", { name: "Check again" }).click();
    await expect(a.getByText("First event received")).toBeVisible();
    await expect(
      form.getByRole("button", { name: "Open project" }),
    ).toBeEnabled();
    assert.ok(
      await receiptVisible(),
      "Checking the event must keep the receipt open",
    );
    await form.getByRole("button", { name: "Done", exact: true }).click();
    await expect(a.getByTestId("project-dsn")).toHaveCount(0);

    await b.bringToFront();
    assert.equal(await b.evaluate(() => document.visibilityState), "visible");
    const tokenPath = join(fixture.directory, "operator-token");
    const output = join(fixture.directory, "cli-receipt.json");
    await writeFile(tokenPath, token + "\n", { mode: 0o600, flag: "wx" });
    const show = b
      .getByRole("navigation", { name: "Projects" })
      .getByText("Joined CLI Fixture", { exact: true });
    const started = performance.now();
    const [visibleAfter] = await Promise.all([
      show.waitFor({ timeout: 2000 }).then(() => performance.now() - started),
      promisify(execFile)(
        process.execPath,
        [
          fileURLToPath(
            new URL("../admin/manage-ingest-key.mjs", import.meta.url),
          ),
          "create-project",
          "--origin",
          fixture.operator.origin,
          "--slug",
          "joined-cli-fixture",
          "--name",
          "Joined CLI Fixture",
          "--token-file",
          tokenPath,
          "--request-id",
          randomUUID(),
          "--out",
          output,
        ],
        {
          env: { HOME: fixture.directory, NODE_EXTRA_CA_CERTS: fixture.ca },
          timeout: 8000,
          encoding: "utf8",
        },
      ).then(async (cliResult) => {
        assert.ok(!cliResult.stdout.includes("https://"));
        assert.equal((await stat(output)).mode & 0o777, 0o600);
        const cliReceipt = JSON.parse(await readFile(output, "utf8"));
        await captureFresh("CLI", cliReceipt);
      }),
    ]);
    assert.ok(
      visibleAfter <= 2_000,
      "checked active sidebar exceeds 2 seconds",
    );
    assert.deepEqual([a.url(), b.url()], locations);
    assert.deepEqual(
      await Promise.all(
        [a, b].map((page) => page.evaluate(() => performance.timeOrigin)),
      ),
      lifetimes,
    );
    assert.deepEqual(fixture.generation(), original);
    assert.deepEqual(fixture.webhookAttempts, []);
  },
);

for (const mode of ["create", "pause"]) {
  test(
    `two independent SQLite workers serialize ${mode} against another create`,
    { timeout: 20_000 },
    async (t) => {
      const directory = await mkdtemp(join(tmpdir(), "sentrybox-writer-race-"));
      const databasePath = join(directory, "test.sqlite");
      const database = openDatabase(databasePath);
      const configuration = {
        manifestSha256: "1".repeat(64),
        publicOrigin: "https://receiver.example.test",
        reservations: [{ id: 7, slug: "fixture-reservation" }],
      };
      migrateDatabase(database);
      database
        .prepare(
          "INSERT INTO runtime_project_provision_control VALUES(1,'ready',?,NULL)",
        )
        .run(configuration.manifestSha256);
      const request = {
        operationId: randomUUID(),
        slug: "racing-fixture",
        name: "Racing Fixture",
      };
      const latch = new Int32Array(new SharedArrayBuffer(4));
      const transitionId = randomUUID();
      const workers = [0, 1].map(
        () =>
          new Worker(
            new URL("./runtime-project-writer.fixture.mjs", import.meta.url),
            {
              workerData: {
                databasePath,
                request,
                configuration,
                latch,
                transitionId,
              },
            },
          ),
      );
      const [active, contender] = workers;
      t.after(async () => {
        Atomics.store(latch, 0, 1);
        Atomics.notify(latch, 0);
        await Promise.all(workers.map((worker) => worker.terminate()));
        database.close();
        await rm(directory, { force: true, recursive: true });
      });
      const message = (worker) =>
        once(worker, "message").then(([value]) => value);
      const send = (worker, command) => {
        const result = message(worker);
        worker.postMessage(command);
        return result;
      };
      assert.deepEqual(await Promise.all(workers.map(message)), [
        { kind: "ready" },
        { kind: "ready" },
      ]);
      assert.deepEqual(await send(active, `${mode}-holding`), {
        kind: "locked",
      });
      // The true competing SQLite write proves BUSY while the first is still holding
      // BEGIN IMMEDIATE; there is no timed guess that two promises actually overlapped.
      assert.deepEqual(await send(contender, "contend"), {
        kind: "SQLITE_BUSY",
      });
      assert.equal(
        database.prepare("SELECT count(*) FROM projects").pluck().get(),
        0,
      );
      const committed = message(active);
      Atomics.store(latch, 0, 1);
      Atomics.notify(latch, 0);
      const first = await committed;
      const second = await send(contender, "retry-same");
      if (mode === "pause") {
        assert.deepEqual(first, { kind: "paused" });
        assert.deepEqual(second, { kind: "unavailable" });
        assert.equal(
          database.prepare("SELECT count(*) FROM projects").pluck().get(),
          0,
        );
      } else {
        assert.equal(first.kind, "result");
        assert.equal(first.result.created, true);
        assert.deepEqual(second, {
          kind: "result",
          result: { ...first.result, created: false },
        });
        for (const table of [
          "projects",
          "project_ingest_keys",
          "runtime_project_provisions",
        ]) {
          assert.equal(
            database.prepare(`SELECT count(*) FROM ${table}`).pluck().get(),
            1,
          );
        }
      }
    },
  );
}

test(
  "protected production command does not restart receiver or change public staging authority",
  { timeout: 45_000 },
  async (t) => {
    const token = randomBytes(32).toString("hex");
    let reference;
    const fixture = await startMixedFixture({
      runtimeProjects: {
        profile: "mixed",
        token,
        seed: randomBytes(32).toString("hex"),
        onReference(lines) {
          reference = lines
            .split("\n")
            .find((line) => line.startsWith("intexuraos-backend-dev="))
            .split("=")[1];
        },
      },
    });
    t.after(() => fixture.close());
    const before = fixture.generation();
    const ca = await readFile(fixture.ca);
    const bytes = await readFile(fixture.baseline);
    const configuration = JSON.parse(bytes.toString("utf8"));
    const sha = createHash("sha256").update(bytes).digest("hex");
    const scope = {
      id: 75,
      slug: "example-local-prod",
      name: "Synthetic Production",
      publicOrigin: fixture.ingest.origin,
      manifestSha256: sha,
      seed: randomBytes(32).toString("hex"),
    };
    const op = randomUUID();
    const database = openAdminDatabase(fixture.database);
    t.after(() => database.close());
    const stage = (slug, key) =>
      call(fixture.operator, "/api/projects", ca, {
        method: "POST",
        headers: {
          origin: fixture.operator.origin,
          authorization: `Bearer ${token}`,
          "content-type": "application/json",
          "idempotency-key": key,
        },
        body: JSON.stringify({ slug, name: "Ordinary Staging" }),
      });
    const oldStageOp = randomUUID();
    const oldStage = await stage("ordinary-run", oldStageOp);
    assert.equal(oldStage.status, 201);
    productionProject(database, configuration, sha, scope, "reserve");
    assert.equal((await stage(scope.slug, randomUUID())).status, 409);
    const newStage = await stage("second-staging", randomUUID());
    assert.equal(newStage.status, 201);
    assert.equal(JSON.parse(newStage.body).project.id, "76");
    const receipt = productionProject(
      database,
      configuration,
      sha,
      scope,
      "issue",
      op,
    );
    assert.equal((await stage("ordinary-run", oldStageOp)).status, 200);
    const denied = await sdk(fixture, receipt.dsn, "staging", "Wrong scope");
    assert.deepEqual(issueRows(fixture, denied), []);
    const id = await sdk(
      fixture,
      receipt.dsn,
      "prod",
      "Protected synthetic event",
    );
    assert.deepEqual(issueRows(fixture, id), [
      { project_id: scope.id, environment: "prod" },
    ]);
    const issues = await call(
      fixture.operator,
      `/api/issues?project=${scope.slug}`,
      ca,
    );
    assert.equal(issues.status, 200);
    assert.equal(JSON.parse(issues.body).items.length, 1);
    assert.ok(!issues.body.includes(new URL(receipt.dsn).username));
    const exported = await call(
      fixture.operator,
      `/api/export?project=${scope.slug}&environment=prod`,
      ca,
    );
    assert.equal(exported.status, 200);
    const downloaded = gunzipSync(exported.rawBody).toString("utf8");
    assert.deepEqual(
      downloaded
        .trim()
        .split("\n")
        .map((row) => JSON.parse(row).id),
      [id],
    );
    assert.ok(!downloaded.includes(new URL(receipt.dsn).username));
    const forbiddenWorker = await call(
      fixture.worker,
      `/api/0/projects/synthetic/${scope.slug}/`,
      ca,
    );
    assert.equal(forbiddenWorker.status, 404);

    const later = await sdk(
      fixture,
      reference,
      "dev",
      "Later unaffected synthetic event",
    );
    assert.ok(issueRows(fixture, later).length === 1);
    const predecessor = process.env.SENTRYBOX_PROD_PREVIOUS_IMAGE_ID;
    const compatible = process.env.SENTRYBOX_PROD_COMPATIBLE_IMAGE_ID;
    if (compatible !== undefined) assert.notEqual(predecessor, undefined);
    if (predecessor !== undefined) {
      assert.match(predecessor, /^sha256:[a-f0-9]{64}$/u);
      const oldRuntimeFixture = await mkdtemp(
        join(tmpdir(), "sentrybox-prod-rollback-"),
      );
      t.after(() => rm(oldRuntimeFixture, { recursive: true, force: true }));
      const oldFixtureDb = join(oldRuntimeFixture, "error-hub.sqlite");
      await database.backup(oldFixtureDb);
      const oldTry = await promisify(execFile)("docker", [
        "run",
        "--rm",
        "--network",
        "none",
        "--read-only",
        "--cap-drop",
        "ALL",
        "--security-opt",
        "no-new-privileges:true",
        "--user",
        `${process.getuid()}:${process.getgid()}`,
        "--mount",
        `type=bind,src=${oldRuntimeFixture},dst=/data`,
        "--entrypoint",
        "node",
        predecessor,
        "--input-type=module",
        "-e",
        `
          import {openDatabase} from "./dist/src/storage/database.js";
          import {migrateDatabase} from "./dist/src/storage/migrate.js";
          const db=openDatabase("/data/error-hub.sqlite");
          try { migrateDatabase(db); } finally {db.close();}
        `,
      ]).then(
        () => null,
        (err) => err,
      );
      assert.match(
        oldTry?.stderr ?? "",
        /version (?:10|11) is newer than this runtime/u,
      );
      if (compatible !== undefined) {
        assert.match(compatible, /^sha256:[a-f0-9]{64}$/u);
        assert.notEqual(compatible, predecessor);
        const recovery = spawnSync(
          "docker",
          [
            "run",
            "--rm",
            "--interactive",
            "--pull",
            "never",
            "--network",
            "none",
            "--read-only",
            "--cap-drop",
            "ALL",
            "--security-opt",
            "no-new-privileges:true",
            "--user",
            `${process.getuid()}:${process.getgid()}`,
            "--mount",
            `type=bind,src=${oldRuntimeFixture},dst=/data`,
            "--entrypoint",
            "node",
            compatible,
            "--input-type=module",
            "-e",
            `
          import {openDatabase} from "./dist/src/storage/database.js";
          import {migrateDatabase} from "./dist/src/storage/migrate.js";
          import {productionProject} from "./scripts/admin/operator-production-project.mjs";
          import {readFileSync} from "node:fs";
          const {configuration,sha,scope,op}=JSON.parse(readFileSync(0,"utf8"));
          const db=openDatabase("/data/error-hub.sqlite");
          try {
            migrateDatabase(db);
            if(productionProject(db,configuration,sha,scope,"disable",op).state!=="disabled") process.exitCode=1;
          } finally {db.close();}
          `,
          ],
          {
            input: JSON.stringify({ configuration, sha, scope, op }),
            encoding: "utf8",
          },
        );
        assert.equal(recovery.status, 0, recovery.stderr);
      }
      const recovered = openDatabase(oldFixtureDb);
      try {
        migrateDatabase(recovered);
        const history = recovered
          .prepare("SELECT count(*) FROM events WHERE event_id IN (?,?)")
          .pluck()
          .get(id, later);
        assert.equal(history, 2);
        if (compatible === undefined)
          productionProject(
            recovered,
            configuration,
            sha,
            scope,
            "disable",
            op,
          );
        assert.equal(
          recovered
            .prepare(
              "SELECT state FROM operator_production_projects WHERE project_id=?",
            )
            .pluck()
            .get(scope.id),
          "disabled",
        );
        assert.equal(
          recovered
            .prepare("SELECT count(*) FROM events WHERE event_id IN (?,?)")
            .pluck()
            .get(id, later),
          2,
        );
      } finally {
        recovered.close();
      }
    }

    assert.deepEqual(
      productionProject(database, configuration, sha, scope, "disable", op),
      { state: "disabled" },
    );
    assert.deepEqual(
      issueRows(
        fixture,
        await sdk(fixture, receipt.dsn, "prod", "Revoked scope"),
      ),
      [],
    );
    assert.deepEqual(issueRows(fixture, id), [
      { project_id: scope.id, environment: "prod" },
    ]);
    assert.ok(issueRows(fixture, later).length === 1);
    assert.deepEqual(fixture.generation(), before);
  },
);
