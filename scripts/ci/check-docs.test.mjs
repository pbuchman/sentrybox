import process from "node:process";
import assert from "node:assert/strict";
import { execFileSync, spawnSync } from "node:child_process";
import {
  mkdirSync,
  mkdtempSync,
  readFileSync,
  renameSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join, relative } from "node:path";
import { test } from "node:test";
import { fileURLToPath, URL } from "node:url";
import { dependencyOnly, impact, required, structure } from "./check-docs.mjs";

const map = "docs/README.md";
const index = required
  .map((path) => "[Guide](" + relative("docs", path) + ")")
  .join("\n");
function check(extra, files = required) {
  return structure(
    new Set(files),
    (file) => extra[file] ?? (file === map ? index : "# Guide"),
  );
}

test("all required chapters must be tracked, nonempty and linked from the map", () => {
  assert.deepEqual(check({}), []);
  assert.match(
    check({ "docs/product.md": "<!-- coming soon -->" }).join(),
    /empty tracked document docs\/product/,
  );
  assert.match(
    check({}, required.slice(1)).join(),
    /missing tracked target \.\.\/README/i,
  );
  assert.match(
    check({ [map]: index.replace("product.md", "testing.md") }).join(),
    /add a link to docs\/product/,
  );
});

test("wrapped Markdown labels preserve both inline and reference targets", () => {
  const links =
    "[wrapped\nlabel](old.md) [wrapped\nimage][ref]\n[ref]: missing.png";
  const errors = check({ "README.md": links });
  assert.equal(errors.length, 2);
  assert.match(errors.join(), /missing tracked target old.md/);
  assert.match(errors.join(), /missing tracked target missing.png/);
});

test("local links, reference images and fragments resolve against tracked paths", () => {
  const text = [
    "## `SENTRYBOX_DEV_TOKEN_FILE`",
    "[token](#sentrybox_dev_token_file)",
    "## Local heading",
    "## Local heading",
    "[first](#local-heading) [second](#local-heading-1)",
    "[section](docs/product.md#guide) [a][other]",
    "[other]: docs/android.md",
    "![image](docs/image%20name.png)",
    '<img src="docs/image%20name.png">',
    "[web](https://example.com)",
    "<!-- [comment](bad) -->",
    "`[example](bad)`",
    "~~~markdown",
    "[example](bad)",
    "~~~",
    "```",
    "[example](bad)",
    "```",
  ].join("\n");
  assert.deepEqual(
    check({ "README.md": text }, [...required, "docs/image name.png"]),
    [],
  );
  const broken = check({
    "README.md":
      text +
      "\n[other](#local-heading-2) [link](docs/old.md) [text][unknown] [site](https://github.com/pbuchman/sentrybox/blob/main/docs/old.md)",
  });
  assert.equal(broken.length, 6);
  assert.match(
    check({ "README.md": "[![logo](AGENTS.md)](missing.md)" }).join(),
    /missing tracked target missing.md/,
  );
  assert.match(broken.join(), /missing heading/);
  assert.match(broken.join(), /undefined reference/);
});

const changes = (...files) => files.map((file) => ({ file, status: "M" }));
const reason =
  "## Documentation impact\n- `server` — `unchanged` — The query now batches lookups\n  while preserving ordering and response fields.";

test("each area needs relevant docs or a scoped explanation", () => {
  const mixed = changes(
    "apps/server/src/api/items.ts",
    "packages/domain/src/math.ts",
    "docs/decisions.md",
  );
  assert.deepEqual(impact(mixed, reason), []);
  assert.deepEqual(
    impact(
      mixed,
      "## Documentation impact\n- `server` — `unchanged` — No changes to response ordering or pagination because the query now reuses the same in-memory sort.",
    ),
    [],
  );
  assert.match(impact(mixed, "").join(), /^server:/);
  for (const body of [
    reason.replace("server", "web"),
    "~~~\n" + reason + "\n~~~",
    "<!--" + reason + "-->",
    reason.replace("unchanged", "docs/testing.md"),
    reason.replace("Documentation impact", "Summary"),
  ]) {
    assert.equal(impact(mixed, body).length, 1);
  }
  for (const generic of [
    "TODO because this will be explained later",
    "No impact on the existing documentation",
    "Documentation is current",
    "This change does not affect the documentation.",
    "N/A",
    "The documentation still accurately reflects the implementation.",
    "There is absolutely nothing to document here.",
  ]) {
    assert.equal(
      impact(
        mixed,
        "## Documentation impact\n- `server` — `unchanged` — " + generic,
      ).length,
      1,
    );
  }
  assert.deepEqual(
    impact(changes("docs/testing.md", "CONTRIBUTING.md"), ""),
    [],
  );
  assert.equal(
    impact([...mixed, { file: "docs/specification.md", status: "D" }], "")
      .length,
    1,
  );
});

test("path mapping accounts for shared clients, Dot assignments and unclassified tooling", () => {
  assert.deepEqual(
    impact(
      changes("apps/web/src/design-system/tokens.css", "docs/design-system.md"),
      "",
    ),
    [],
  );
  for (const [path, areas] of [
    ["AGENTS.md", ["agents"]],
    ["packages/protocol/src/main.ts", ["protocol"]],
    ["apps/web/src/mobile/shell.tsx", ["android"]],
    ["apps/web/src/design-system/tokens.css", ["web", "android"]],
    ["apps/web/src/screens/alerts.tsx", ["web", "android"]],
    ["apps/web/test/design-system/main.tsx", ["web", "android"]],
    ["apps/web/src/design-system/dot-status.tsx", ["web", "android", "dot"]],
    ["apps/server/src/dotmail/assign.ts", ["server", "dot"]],
    ["apps/server/src/api/dot-status.ts", ["server", "dot"]],
    ["apps/server/src/storage/dot-assignments.ts", ["server", "dot"]],
    [
      "apps/server/src/storage/migrations/016_dot_assignments.sql",
      ["server", "dot"],
    ],
    ["apps/server/src/push/queue.ts", ["server"]],
    ["apps/web/src/components/dot-assignment.tsx", ["web", "dot"]],
    ["apps/web/src/routes/dot-flow.test.tsx", ["web", "dot"]],
    ["apps/web/src/mobile/dot.tsx", ["android", "dot"]],
    ["apps/mobile/android/app/src/test/DotRoutesTest.kt", ["android", "dot"]],
    ["skills/sentrybox-events/scripts/events.py", ["dot"]],
    ["docs/examples/standalone/send-error.py", ["operations"]],
    ["deploy/standalone/config.ts", ["operations"]],
    ["scripts/admin/example.mjs", ["operations"]],
    ["scripts/updates/publish.mjs", ["android"]],
    [".github/workflows/ci.yml", ["tooling"]],
    ["new-tool.sh", ["tooling"]],
    ["skills/adopt-material-3/SKILL.md", ["agents"]],
    ["skills/adopt-material-3/scripts/check_inventory.py", ["agents"]],
    ["test/skills/test_material_inventory.py", ["agents"]],
  ]) {
    assert.deepEqual(
      impact(changes(path), "").map((line) => line.split(":")[0]),
      areas,
    );
  }
});

const repo = { full_name: "pbuchman/sentrybox" };
function bot(ecosystem) {
  return {
    user: { id: 49699333, type: "Bot", login: "dependabot[bot]" },
    base: { repo, ref: "main" },
    head: { repo, ref: "dependabot/" + ecosystem + "/update" },
  };
}

test("only same-repo Dependabot dependency edits qualify for the impact exemption", () => {
  const npm = bot("npm_and_yarn");
  const pair = () => [
    '{"dependencies":{"dep":"1"}}',
    '{"dependencies":{"dep":"2"}}',
  ];
  const files = changes("apps/web/package.json", "pnpm-lock.yaml");
  assert.ok(dependencyOnly(npm, files, pair));
  assert.ok(
    !dependencyOnly({ ...npm, user: { ...npm.user, id: 0 } }, files, pair),
  );
  assert.ok(
    !dependencyOnly({ ...npm, head: { ...npm.head, repo: {} } }, files, pair),
  );
  assert.ok(
    !dependencyOnly(npm, [...files, ...changes("apps/web/src/app.tsx")], pair),
  );
  assert.ok(
    !dependencyOnly(npm, files, () => ["{}", '{"scripts":{"test":"changed"}}']),
  );
  const docker = bot("docker");
  assert.ok(
    dependencyOnly(docker, changes("Dockerfile"), () =>
      ["a", "b"].map((x) => "ARG NODE_IMAGE=node:22@sha256:" + x.repeat(64)),
    ),
  );
  assert.ok(
    !dependencyOnly(docker, changes("Dockerfile"), () => [
      "FROM scratch",
      "RUN build",
    ]),
  );
  const actions = bot("github_actions"),
    workflow = changes(".github/workflows/ci.yml");
  assert.ok(
    dependencyOnly(actions, workflow, () => [
      "uses: actions/setup-node@abc # v1",
      "uses: actions/setup-node@def # v2",
    ]),
  );
  assert.ok(
    !dependencyOnly(actions, workflow, () => [
      "uses: actions/setup-node@abc",
      "uses: another/setup-node@def",
    ]),
  );
});

test("CI retains its single quality job and rechecks edited PR descriptions", () => {
  const yaml = readFileSync(
    new URL("../../.github/workflows/ci.yml", import.meta.url),
    "utf8",
  );
  assert.match(yaml, /pull_request:\s+types: \[.*edited.*\]/);
  assert.deepEqual(yaml.split("jobs:\n")[1].match(/^ {2}[\w-]+:/gm), [
    "  quality:",
  ]);
  assert.match(yaml, /fetch-depth: 0/);
  assert.match(
    yaml,
    /node scripts\/ci\/check-docs\.mjs --event "\$GITHUB_EVENT_PATH"/,
  );
});

test("CLI handles PR edits, malformed events, unavailable history, untracked targets and cross-area renames", (t) => {
  const cwd = mkdtempSync(join(tmpdir(), "sentrybox-docs-"));
  t.after(() => rmSync(cwd, { recursive: true, force: true }));
  const env = {
    ...process.env,
    GIT_CONFIG_GLOBAL: "/dev/null",
    GIT_CONFIG_NOSYSTEM: "1",
  };
  const git = (...args) =>
    execFileSync("git", args, { cwd, env, encoding: "utf8" }).trim();
  const write = (path, data) => {
    mkdirSync(dirname(join(cwd, path)), { recursive: true });
    writeFileSync(join(cwd, path), data);
  };
  const cli = fileURLToPath(new URL("./check-docs.mjs", import.meta.url));
  const run = (...args) =>
    spawnSync(process.execPath, [cli, ...args], { cwd, env, encoding: "utf8" })
      .status;
  const commit = () => {
    git("add", ".");
    git(
      "-c",
      "user.name=Tester",
      "-c",
      "user.email=test@example.com",
      "commit",
      "-qm",
      "fixture",
    );
    return git("rev-parse", "HEAD");
  };
  git("init", "-q");
  for (const path of required) write(path, path === map ? index : "# Guide");
  write("apps/server/test.ts", "test");
  const base = commit();
  write("apps/web/test.ts", "");
  renameSync(join(cwd, "apps/server/test.ts"), join(cwd, "apps/web/test.ts"));
  const head = commit();
  const complete =
    reason +
    "\n- `web` — `unchanged` — The fixture moved without changing any screen or controls.";
  write("body.md", complete);
  assert.equal(run("--base", base, "--pr-body-file", "body.md"), 0);
  assert.equal(run("--base", "nonexistent"), 1);
  const event = (body) => {
    write(
      "event",
      JSON.stringify({
        pull_request: { head: { sha: head }, base: { sha: base }, body },
      }),
    );
    return run("--event", "event");
  };
  assert.equal(event(reason), 1);
  assert.equal(event(complete), 0);
  assert.equal(event({}), 1);
  write("event", "{}");
  assert.equal(run("--event", "event"), 1);
  write("README.md", "[Local draft](body.md)");
  assert.equal(run(), 1);
});
