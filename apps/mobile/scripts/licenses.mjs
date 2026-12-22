import { readFileSync } from "node:fs";
const allowed = new Set([
  "0BSD",
  "Apache-2.0",
  "BSD-2-Clause",
  "BSD-3-Clause",
  "BlueOak-1.0.0",

  "ISC",
  "MIT",
  "Unlicense",
  "Python-2.0",
]);
const report = JSON.parse(readFileSync(0, "utf8"));
const unsupported = Object.keys(report).filter((name) => !allowed.has(name));
if (unsupported.length)
  throw new Error(
    `Unsupported Android npm licenses: ${unsupported.join(", ")}`,
  );
