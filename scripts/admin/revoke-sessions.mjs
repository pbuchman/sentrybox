// On Home Dev, run inside the live container as its runtime user. From an
// authorized deployment shell with Compose pointing at the running service:
// docker compose exec -T sentrybox node --input-type=module - < scripts/admin/revoke-sessions.mjs
import process from "node:process";
import { isAbsolute, resolve } from "node:path";
import { pathToFileURL } from "node:url";

try {
  if (process.env.ERROR_HUB_AUTH_MODE !== "google") throw new Error();
  const path = process.env.ERROR_HUB_SESSION_PATH;
  if (path === undefined || !isAbsolute(path)) throw new Error();
  const moduleUrl = pathToFileURL(resolve("dist/src/auth/sessions.js"));
  const { clearSessionDatabase } = await import(moduleUrl.href);
  clearSessionDatabase(path);
  process.stdout.write("SentryBox operator sessions revoked.\n");
} catch {
  process.stderr.write("Could not revoke SentryBox operator sessions.\n");
  process.exitCode = 1;
}
