import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { randomBytes, randomUUID } from "node:crypto";
import { once } from "node:events";
import { readFile } from "node:fs/promises";
import { request } from "node:https";
import process from "node:process";
import test from "node:test";
import { openAdminDatabase } from "../admin/generate-project-config.mjs";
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
      assert.equal(again.body, response.body);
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
