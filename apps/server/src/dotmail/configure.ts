import { pathToFileURL } from "node:url";
import { loadAuth } from "../auth/config.js";
import { activeGoogleOwner } from "../auth/sessions.js";
import { addresses, provision, type GoogleConfig } from "./grants.js";

export function configureDotmail(
  config: GoogleConfig,
  raw: string,
  now: number,
) {
  // Neither address can contain a literal colon. Reject duplicate JSON keys
  // before JSON.parse could silently pick the last name.
  if (raw.split(":").length !== 3) throw new Error("Expected two addresses");
  const pair = addresses.safeParse(JSON.parse(raw));
  if (!pair.success || !pair.data.sender.endsWith("@" + config.domain))
    throw new Error("Invalid mailboxes");
  const owner = activeGoogleOwner(config.sessionPath, pair.data.sender, now);
  provision(config, owner, pair.data);
}

async function main() {
  if (process.argv.length !== 2) throw new Error();
  const config = loadAuth(process.env);
  if (config.mode !== "google") throw new Error();
  let raw = "";
  process.stdin.setEncoding("utf8");
  for await (const chunk of process.stdin) {
    raw += chunk;
    if (raw.length > 4096) throw new Error();
  }
  configureDotmail(config, raw, Date.now());
  process.stdout.write("Dotmail binding verified.\n");
}

if (
  process.argv[1] &&
  pathToFileURL(process.argv[1]).href === import.meta.url
) {
  void main().catch(() => {
    process.stderr.write(
      "Dotmail configuration failed. Check protected storage, approved addresses and active verified identity.\n",
    );
    process.exitCode = 1;
  });
}
