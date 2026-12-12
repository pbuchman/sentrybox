import assert from "node:assert/strict";
import test from "node:test";
import * as Sentry from "sentry-node-v8";

test("the v8 compatibility SDK initializes all six overridden database integrations and flushes errors", async (t) => {
  // The standalone error-only client doesn't activate tracing by default.
  const integrations = [
    Sentry.knexIntegration(),
    Sentry.mongooseIntegration(),
    Sentry.mysqlIntegration(),
    Sentry.mysql2Integration(),
    Sentry.postgresIntegration(),
    Sentry.tediousIntegration(),
  ];
  const events = [];
  const client = Sentry.init({
    dsn: "https://public@sentry.invalid/1",
    defaultIntegrations: false,
    integrations,
    sendClientReports: false,
    transport: () => ({
      async send([, items]) {
        for (const [header, payload] of items) {
          if (header.type === "event") events.push(payload.event_id);
        }
        return { statusCode: 200 };
      },
      async flush() {
        return true;
      },
    }),
  });
  t.after(() => Sentry.close(2000));

  for (const integration of integrations) {
    assert.equal(client.getIntegrationByName(integration.name), integration);
  }
  const eventId = Sentry.captureException(new Error("SDK compatibility check"));
  assert.equal(await Sentry.flush(2000), true);
  assert.deepEqual(events, [eventId]);
});
