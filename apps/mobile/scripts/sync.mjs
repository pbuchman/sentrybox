import { cp, readFile, readdir, rm } from "node:fs/promises";
import { join } from "node:path";
import { fileURLToPath } from "node:url";

const source = fileURLToPath(
  new URL("../../web/dist-mobile/", import.meta.url),
);
const target = fileURLToPath(new URL("../www/", import.meta.url));
const html = await readFile(join(source, "index.html"), "utf8");
const assets = await readdir(join(source, "assets"));
if (
  !html.includes("./assets/") ||
  /fixture-bootstrap|sentrybox\.v1\.fixture/u.test(html) ||
  !assets.some((entry) => /^start-.*\.js$/u.test(entry)) ||
  assets.some((entry) => /fixture|browser-main/u.test(entry))
) {
  throw new Error("Expected a complete standalone SentryBox mobile build");
}
await rm(target, { recursive: true, force: true });
await cp(source, target, { recursive: true });
