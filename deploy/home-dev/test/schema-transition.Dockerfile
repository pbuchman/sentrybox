# Build a disposable N+1 image when the current release is the latest schema.
ARG BASE_RUNTIME
FROM ${BASE_RUNTIME}
RUN node --input-type=module <<'JS'
import assert from "node:assert/strict";
import fs from "node:fs";
const path = "dist/src/storage/migrate.js";
const source = fs.readFileSync(path, "utf8");
const match = source.match(/export const CURRENT_MIGRATION_VERSION = (\d+);/);
assert.ok(match, "expected migration version declaration");
const version = Number(match[1]) + 1;
const name = `test_${version}_issue_column`;
const beforeMigrate = "export function migrateDatabase(";
assert.ok(source.includes(beforeMigrate), "expected runtime migration function");
fs.writeFileSync(path, source
  .replace(match[0], `export const CURRENT_MIGRATION_VERSION = ${version};`)
  .replace("version: CURRENT_MIGRATION_VERSION", `version: ${match[1]}`)
  .replace(beforeMigrate, `MIGRATIONS.push({ version: ${version}, name: "${name}", url: new URL("./migrations/${name}.sql", import.meta.url) });\n${beforeMigrate}`));
fs.writeFileSync(`dist/src/storage/migrations/${name}.sql`, "ALTER TABLE issues ADD COLUMN schema_rehearsal TEXT DEFAULT NULL;\n");
JS
