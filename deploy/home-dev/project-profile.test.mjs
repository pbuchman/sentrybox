import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import {
  chmodSync,
  mkdirSync,
  mkdtempSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import test from "node:test";

const common = fileURLToPath(new URL("./common.sh", import.meta.url));

test("Home Dev selects only the fixed trusted mixed manifest, otherwise strict v1", (t) => {
  const root = mkdtempSync("/tmp/sentrybox-profile-");
  t.after(() => rmSync(root, { recursive: true, force: true }));
  const etc = join(root, "etc");
  const directory = join(etc, "sentrybox");
  const fixed = join(directory, "mixed-projects.json");
  mkdirSync(directory, { recursive: true });
  const statStub = join(root, "stat");
  writeFileSync(
    statStub,
    `#!/bin/bash
case "$*" in
  *mixed-projects.json) printf '%s\\n' "\${FIXTURE_FILE_ATTRIBUTES:-644:0:0:1}" ;;
  *) printf '755:0:0\\n' ;;
esac
`,
  );
  chmodSync(statStub, 0o700);
  const check = (environment = {}) =>
    spawnSync(
      "bash",
      [
        "-c",
        'source "$1"; error_hub_select_project_config && printf "%s\\n%s\\n" "$error_hub_project_profile" "$error_hub_project_config"',
        "profile",
        common,
      ],
      {
        encoding: "utf8",
        env: {
          ...process.env,
          PATH: `${root}:${process.env.PATH}`,
          ERROR_HUB_TEST_MODE: "1",
          ERROR_HUB_TEST_ROOT: root,
          ERROR_HUB_PROJECT_CONFIG_FILE: "/tmp/unsafe-ignored.json",
          ...environment,
        },
      },
    );
  assert.equal(
    check().stdout,
    `home-dev\n${root}/opt/sentrybox-control/current/deploy/home-dev/config.example.json\n`,
  );
  writeFileSync(fixed, "{}");
  assert.equal(check().stdout, `home-dev-mixed\n${fixed}\n`);
  assert.notEqual(check({ FIXTURE_FILE_ATTRIBUTES: "666:0:0:1" }).status, 0);
  assert.notEqual(
    check({ FIXTURE_FILE_ATTRIBUTES: "644:1000:1000:1" }).status,
    0,
  );
  assert.notEqual(check({ FIXTURE_FILE_ATTRIBUTES: "644:0:0:2" }).status, 0);
  rmSync(fixed);
  symlinkSync(join(root, "missing"), fixed);
  assert.notEqual(check().status, 0);
});
