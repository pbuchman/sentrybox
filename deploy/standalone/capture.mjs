import * as Sentry from "@sentry/node";
import process from "node:process";

if (!process.env.SENTRY_DSN)
  throw new Error("Set SENTRY_DSN to the generated DSN");
Sentry.init({ dsn: process.env.SENTRY_DSN, environment: "staging" });
const eventId = Sentry.captureException(
  new Error("Checkout example for customer@example.test"),
);
if (!(await Sentry.flush(5000))) throw new Error("Sentry flush timed out");
process.stdout.write(eventId + "\n");
