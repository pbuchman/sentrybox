import { Buffer } from "node:buffer";
import process from "node:process";
import { URL } from "node:url";
import { emitControlledIssue } from "../../../../scripts/acceptance/emit-controlled-issue.mjs";

// Each SDK owns process-global state. Exercise it in a fresh process with
// the controlled transport directed at the test's loopback listener.
const [flow, port, key] = process.argv.slice(2);
let envelopeSdk;
const { eventId } = await emitControlledIssue({
  runId: `node-sdk-${flow}`,
  phase: "initial",
  dsn: `https://${key}@errors.intexuraos.cloud/1`,
  sdk: flow === "current" ? await import("@sentry/node") : undefined,
  fetchImpl(url, init) {
    const { pathname, search } = new URL(url);
    const header = Buffer.from(init.body).toString("utf8").split("\n", 1)[0];
    envelopeSdk = JSON.parse(header).sdk;
    return globalThis.fetch(
      `http://127.0.0.1:${port}${pathname}${search}`,
      init,
    );
  },
});
process.stdout.write(JSON.stringify({ eventId, sdk: envelopeSdk }));
