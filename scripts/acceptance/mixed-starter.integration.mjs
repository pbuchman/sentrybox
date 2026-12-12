import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { execFile } from "node:child_process";
import { promisify } from "node:util";
import { readFile } from "node:fs/promises";
import { request } from "node:https";
import { createRequire } from "node:module";
import process from "node:process";
import { setTimeout as delay } from "node:timers/promises";
import { openAdminDatabase } from "../admin/generate-project-config.mjs";
import test from "node:test";
import { admin, startMixedFixture } from "./mixed-fixture.mjs";

test(
  "existing reference instance accepts an SDK event for a new app and retains it after scoped revocation and restart",
  { timeout: 45_000 },
  async (t) => {
    const fixture = await startMixedFixture({
      customEnvironments: ["staging", "dev"],
    });
    t.after(() => fixture.close());
    const ca = await readFile(fixture.ca);
    function call(origin, path, options = {}) {
      return new Promise((resolve, reject) => {
        const req = request(
          new URL(path, origin),
          { ca, ...options },
          (res) => {
            const chunks = [];
            res.on("data", (chunk) => chunks.push(chunk));
            res.on("end", () =>
              resolve({
                status: res.statusCode,
                data: Buffer.concat(chunks).toString(),
              }),
            );
            res.on("error", reject);
          },
        );
        req.on("error", reject);
        req.end(options.body);
      });
    }
    async function json(path) {
      const response = await call(fixture.operator, path);
      assert.equal(response.status, 200);
      return JSON.parse(response.data);
    }
    async function capture(dsn, environment, title) {
      const result = await promisify(execFile)(
        process.execPath,
        [
          "--input-type=module",
          "-e",
          `
      import * as Sentry from '@sentry/node';
      Sentry.init({ dsn: process.env.FIXTURE_DSN, environment: process.env.FIXTURE_ENV,
        integrations: [], defaultIntegrations: false, sendClientReports: false });
      const id = Sentry.captureException(new Error(process.env.FIXTURE_TITLE));
      if (!await Sentry.flush(5_000)) process.exit(1);
      console.log(id);
    `,
        ],
        {
          encoding: "utf8",
          env: {
            ...process.env,
            FIXTURE_DSN: dsn,
            FIXTURE_ENV: environment,
            FIXTURE_TITLE: title,
            NODE_EXTRA_CA_CERTS: fixture.ca,
          },
        },
      );
      const eventId = result.stdout.trim();
      assert.match(eventId, /^[0-9a-f]{32}$/u);
      return eventId;
    }
    async function lookup(project, environment, id) {
      const list = await json(
        `/api/issues?project=${project}&environment=${environment}`,
      );
      for (const issue of list.items) {
        const occurrences = await json(`/api/issues/${issue.id}/events`);
        const matching = occurrences.items.find((event) => event.id === id);
        if (matching) return matching;
      }
    }
    const seed = admin(fixture, "generate-project-config", fixture.legacy);
    const oldDsn = seed
      .split("\n")
      .find((line) => line.startsWith("intexuraos-backend-dev="))
      .split("=")[1];
    const oldId = await capture(oldDsn, "dev", "Existing reference event");
    assert.ok(await lookup("intexuraos-backend", "dev", oldId));
    const originalReferenceAudit = () => {
      const database = openAdminDatabase(fixture.database);
      try {
        return database
          .prepare(
            "SELECT * FROM webhook_outbox WHERE project_id=1 AND event_id=?",
          )
          .get(oldId);
      } finally {
        database.close();
      }
    };
    const previousReference = originalReferenceAudit();
    assert.equal(previousReference.state, "suppressed");
    const prepare = (action, environment = "staging") =>
      admin(fixture, "manage-ingest-key", fixture.mixed, [
        action,
        "--key",
        `mdc-api-${environment}`,
      ]);
    const apply = (receipt) =>
      admin(fixture, "manage-ingest-key", fixture.mixed, ["apply"], receipt);
    const receipt = prepare("add");
    apply(receipt);
    apply(receipt);
    const devReceipt = prepare("add", "dev");
    apply(devReceipt);
    admin(
      fixture,
      "validate-project-config",
      fixture.mixed,
      [],
      undefined,
      "home-dev-mixed",
    );
    const baseline = new Date(Date.now() - 10_000).toISOString();
    const transition = (action) =>
      admin(fixture, "generate-project-config", fixture.mixed, [
        action,
        baseline,
        "--environment",
        "dev",
      ]);
    transition("--enable-code-agent-at");
    const refDeliveryId = await capture(
      oldDsn,
      "dev",
      "New reference event for inert delivery",
    );
    const sharedLabelId = await capture(
      JSON.parse(devReceipt).dsn,
      "dev",
      "Synthetic MDC error with shared dev label",
    );
    assert.ok(await lookup("mdc-api", "dev", sharedLabelId));
    for (
      let attempt = 0;
      attempt < 40 && fixture.webhookAttempts.length === 0;
      attempt++
    )
      await delay(50);
    assert.deepEqual(
      fixture.webhookAttempts.map(({ event_id }) => event_id),
      [refDeliveryId],
    );
    transition("--disable-code-agent-at");
    transition("--enable-code-agent-at");
    const dsn = JSON.parse(receipt).dsn;
    const id = await capture(
      dsn,
      "staging",
      "Synthetic MDC error for private-marker@example.test",
    );
    const event = await lookup("mdc-api", "staging", id);
    assert.equal(event.projectSlug, "mdc-api");
    const download = await json(`/api/events/${event.rowId}/download`);
    assert.equal(download.id, id);
    assert.match(download.exception.value, /\[REDACTED\]/u);
    const permalink = await json(
      `/api/0/organizations/synthetic/issues/${event.issueId}/events/${id}/`,
    );
    assert.equal(new URL(permalink.permalink).origin, fixture.operator.origin);
    assert.match(
      (await call(fixture.operator, new URL(permalink.permalink).pathname))
        .data,
      /SentryBox/u,
    );

    if (process.env.SENTRYBOX_MIXED_BROWSER === "1") {
      const require = createRequire(
        new URL("../../apps/web/package.json", import.meta.url),
      );
      const { chromium } = require("@playwright/test");
      const browser = await chromium.launch();
      try {
        // Certificate bypass is only for this disposable browser, not the SDK.
        const page = await browser.newPage({ ignoreHTTPSErrors: true });
        await page.goto(permalink.permalink);
        await page
          .getByRole("heading", { name: "Error", exact: true })
          .waitFor();
        const active = page
          .locator("li")
          .filter({ has: page.locator('button[aria-pressed="true"]') });
        const link = active.getByRole("link", { name: /Download occurrence/u });
        await link.waitFor();
        assert.equal(
          await link.getAttribute("href"),
          `/api/events/${event.rowId}/download`,
        );
      } finally {
        await browser.close();
      }
    }
    assert.equal((await call(fixture.ingest, "/api/issues")).status, 404);
    const wrongId = randomUUID().replaceAll("-", "");
    const path = `/api/73/envelope/?sentry_key=${new URL(dsn).username}`;
    const body = [
      JSON.stringify({ event_id: wrongId }),
      JSON.stringify({ type: "event" }),
      JSON.stringify({
        event_id: wrongId,
        environment: "dev",
        level: "error",
        message: "Wrong synthetic environment",
      }),
    ].join("\n");
    assert.equal(
      (
        await call(fixture.ingest, path, {
          method: "POST",
          headers: { "content-type": "application/x-sentry-envelope" },
          body,
        })
      ).status,
      400,
    );
    assert.equal(await lookup("mdc-api", "staging", wrongId), undefined);
    let customAudits;
    const database = openAdminDatabase(fixture.database);
    try {
      customAudits = database
        .prepare(
          "SELECT id, event_id, destination_mode, state, target_url, secret_ref, attempts, body FROM webhook_outbox WHERE project_id=73 ORDER BY id",
        )
        .all();
    } finally {
      database.close();
    }
    assert.deepEqual(
      customAudits.map(({ event_id }) => event_id),
      [sharedLabelId, id],
    );
    for (const audit of customAudits) {
      assert.equal(audit.destination_mode, "disabled");
      assert.equal(audit.state, "suppressed");
      assert.equal(audit.target_url, null);
      assert.equal(audit.secret_ref, null);
      assert.equal(audit.attempts, 0);
      assert.doesNotMatch(
        audit.body.toString("utf8"),
        /private-marker@example\.test/u,
      );
      assert.equal(
        (
          await call(
            fixture.operator,
            `/api/webhook-deliveries/${audit.id}/retry`,
            {
              method: "POST",
              headers: {
                origin: fixture.operator.origin,
                "content-type": "application/json",
              },
              body: "{}",
            },
          )
        ).status,
        409,
      );
    }
    await delay(100);
    assert.deepEqual(
      fixture.webhookAttempts.map(({ event_id }) => event_id),
      [refDeliveryId],
    );
    const revocation = prepare("revoke");
    apply(revocation);
    apply(revocation);
    assert.equal(
      (await call(fixture.ingest, path, { method: "OPTIONS" })).status,
      400,
    );
    assert.equal(
      (
        await call(
          fixture.ingest,
          `/api/1/envelope/?sentry_key=${new URL(oldDsn).username}`,
          { method: "OPTIONS" },
        )
      ).status,
      204,
    );
    await fixture.recreate();
    assert.ok(await lookup("mdc-api", "staging", id));
    assert.ok(await lookup("intexuraos-backend", "dev", oldId));
    assert.deepEqual(originalReferenceAudit(), previousReference);
  },
);
