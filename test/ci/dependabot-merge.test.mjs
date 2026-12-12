import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import test from "node:test";

import { processRun } from "../../scripts/ci/dependabot-merge.mjs";

const project = "pbuchman/sentrybox";
const current = "a".repeat(40);
const head = "b".repeat(40);
const stale = "c".repeat(40);
const sha = "d".repeat(40);
const app = "sentrybox-pr";
const dep = 49699333;
const nodes = (...items) => ({ totalCount: items.length, nodes: items });
const alert = (name, number = 12, ecosystem = "NPM") => ({
  state: "OPEN",
  dependabotUpdate: { pullRequest: { number } },
  securityVulnerability: { package: { name, ecosystem } },
});
function metadata(...dependencies) {
  return [
    "Bumps package",
    "",
    "---",
    "updated-dependencies:",
    ...dependencies.flatMap(([name, type]) => [
      "- dependency-name: " + JSON.stringify(name),
      "  dependency-version: 2.0.1",
      "  dependency-type: direct:production",
      ...(type ? ["  update-type: version-update:semver-" + type] : []),
    ]),
    "...",
    "",
    "Signed-off-by: dependabot[bot] <support@github.com>",
  ].join("\n");
}
function fixture(...dependencies) {
  const branch = "dependabot/npm_and_yarn/lib-2";
  const commit = {
    oid: head,
    message: metadata(...dependencies),
    author: { user: { databaseId: dep, login: "dependabot[bot]" } },
    signature: { isValid: true, wasSignedByGitHub: true },
    parents: nodes({ oid: current }),
    statusCheckRollup: { state: "SUCCESS" },
  };
  const pr = {
    number: 12,
    author: { databaseId: dep },
    baseRefName: "main",
    headRefName: branch,
    headRefOid: head,
    headRepository: { nameWithOwner: project },
    state: "OPEN",
    isDraft: false,
    isCrossRepository: false,
    mergeable: "MERGEABLE",
    mergeStateStatus: "CLEAN",
    reviewDecision: null,
    latestReviews: nodes(),
    files: nodes(
      { path: "package.json", changeType: "MODIFIED" },
      { path: "pnpm-lock.yaml", changeType: "MODIFIED" },
    ),
    commits: nodes({ commit }),
  };
  const run = {
    id: 1001,
    run_attempt: 1,
    event: "pull_request",
    status: "completed",
    conclusion: "success",
    path: ".github/workflows/ci.yml",
    head_sha: head,
    head_branch: branch,
    head_repository: { full_name: project },
    pull_requests: [
      { number: 12, head: { sha: head }, base: { ref: "main", sha: current } },
    ],
  };
  const repo = {
    defaultBranchRef: { name: "main", target: { oid: current } },
    pullRequest: pr,
  };
  const state = {
    run,
    pr,
    repo,
    commit,
    alerts: [],
    writes: [],
    rules: [
      {
        type: "required_status_checks",
        parameters: {
          strict_required_status_checks_policy: true,
          required_status_checks: [
            { context: "quality", integration_id: 15368 },
          ],
        },
      },
    ],
    job: {
      name: "quality",
      head_sha: head,
      run_id: run.id,
      status: "completed",
      conclusion: "success",
    },
    async api(path, method = "GET", body) {
      if (path === "graphql") {
        if (body.query.includes("vulnerabilityAlerts"))
          return {
            data: {
              repository: {
                vulnerabilityAlerts: {
                  nodes: state.alerts,
                  pageInfo: { hasNextPage: false },
                },
              },
            },
          };
        const result = structuredClone({ data: { repository: repo } });
        state.onRead?.();
        return result;
      }
      if (method === "PUT") {
        state.writes.push({ path, body });
        return { merged: true, sha };
      }
      if (path.endsWith("/rules/branches/main")) return state.rules;
      if (path.endsWith("/jobs?per_page=100"))
        return { total_count: 1, jobs: [state.job] };
      if (path.endsWith("/actions/runs/1001")) return run;
      if (path.endsWith("/pulls/12/files?per_page=100")) return state.files;
      throw new Error("unexpected API request " + path);
    },
    async execute() {
      return processRun({ workflow_run: run }, app, state.api);
    },
  };
  return state;
}
test("every declared update must qualify; GitHub binds a security exception to this exact PR, package and ecosystem", async () => {
  for (const [dependencies, alerts, ok] of [
    [[["pino", "patch"]], [], true],
    [
      [
        ["pino", "minor"],
        ["@types/react", "patch"],
      ],
      [],
      true,
    ],
    [[["pino", "major"]], [], false],
    [[["pino", "major"]], [alert("pino")], true],
    [[["pino", "major"]], [alert("pino", 13)], false],
    [[["pino", "major"]], [alert("pino", 12, "ACTIONS")], false],
    [[["pino", "major"]], [{ ...alert("pino"), state: "DISMISSED" }], false],
    [
      [
        ["pino", "major"],
        ["react", "minor"],
      ],
      [alert("react")],
      false,
    ],
    [
      [
        ["pino", "major"],
        ["react", "major"],
      ],
      [alert("pino")],
      false,
    ],
    [
      [
        ["pino", "major"],
        ["react", "major"],
      ],
      [alert("pino"), alert("react")],
      true,
    ],
    [
      [
        ["pino", "major"],
        ["react", "patch"],
      ],
      [alert("pino")],
      true,
    ],
    [[["pino", "unknown"]], [alert("pino")], false],
    [[["pino", null]], [], false],
    [[], [], false],
  ]) {
    const s = fixture(...dependencies);
    s.alerts = alerts;
    await s.execute();
    assert.deepEqual(
      s.writes,
      ok
        ? [
            {
              path: "repos/" + project + "/pulls/12/merge",
              body: { sha: head, merge_method: "merge" },
            },
          ]
        : [],
      JSON.stringify({ dependencies, alerts }),
    );
  }
});
test("no write on forks, invalid metadata, additional commits, incomplete data, changed head or invalid CI", async () => {
  for (const change of [
    (s) => (s.run.event = "push"),
    (s) => (s.run.conclusion = "failure"),
    (s) => (s.run.path = ".github/workflows/fake.yml"),
    (s) => (s.run.head_repository.full_name = "user/fork"),
    (s) => (s.run.pull_requests = []),
    (s) => (s.pr.author.databaseId = 1),
    (s) => (s.pr.state = "CLOSED"),
    (s) => (s.pr.isCrossRepository = true),
    (s) => (s.pr.isDraft = true),
    (s) => (s.pr.files.nodes[0].path = "src/main.js"),
    (s) => s.pr.files.totalCount++,
    (s) => (s.pr.latestReviews = nodes({ state: "CHANGES_REQUESTED" })),
    (s) => (s.pr.mergeStateStatus = "BLOCKED"),
    (s) => (s.pr.reviewDecision = "REVIEW_REQUIRED"),
    (s) => s.pr.commits.totalCount++,
    (s) => (s.commit.author.user.databaseId = 3),
    (s) => (s.commit.signature.isValid = false),
    (s) => (s.commit.signature.wasSignedByGitHub = false),
    (s) => (s.commit.statusCheckRollup.state = "PENDING"),
    (s) => (s.commit.message += "\n" + metadata(["pino", "patch"])),
    (s) =>
      (s.commit.message = s.commit.message.replace(
        "  dependency-type:",
        "  update-type: version-update:semver-major\n  dependency-type:",
      )),
    (s) => (s.job.name = "not quality"),
    (s) => (s.job.conclusion = "skipped"),
    (s) => (s.job.head_sha = stale),
    (s) =>
      (s.onRead = () => {
        s.pr.headRefOid = stale;
      }),
    (s) => (s.run.pull_requests[0].base.ref = "development"),
  ]) {
    const s = fixture(["lib", "minor"]);
    change(s);
    await s.execute();
    assert.deepEqual(s.writes, [], String(change));
  }
});
test("stale signed heads refresh only; only an app-signed update with fresh CI may then merge", async () => {
  const s = fixture(["lib", "patch"]);
  s.commit.parents = nodes({ oid: stale });
  s.run.pull_requests[0].base.sha = stale;
  await s.execute();
  assert.deepEqual(s.writes, [
    {
      path: "repos/" + project + "/pulls/12/update-branch",
      body: { expected_head_sha: head },
    },
  ]);
  s.writes = [];
  s.run.head_sha =
    s.pr.headRefOid =
    s.job.head_sha =
    s.run.pull_requests[0].head.sha =
      sha;
  s.run.pull_requests[0].base.sha = current;
  const refresh = {
    ...s.commit,
    oid: sha,
    author: { user: { login: app + "[bot]" } },
    parents: nodes({ oid: head }, { oid: current }),
  };
  s.pr.commits = nodes({ commit: s.commit }, { commit: refresh });
  await s.execute();
  assert.equal(s.writes[0].body.sha, sha);
  s.writes = [];
  refresh.author.user.login = "user";
  await s.execute();
  assert.deepEqual(s.writes, []);
});
test("only trusted default-branch code runs with scoped installation credentials", async () => {
  const yaml = await readFile(
    new URL("../../.github/workflows/dependabot-merge.yml", import.meta.url),
    "utf8",
  );
  assert.match(yaml, /workflow_run:\s+workflows: \[CI\]/u);
  assert.match(yaml, /ref: \$\{\{ github\.sha \}\}/u);
  assert.match(yaml, /persist-credentials: false/u);
  assert.doesNotMatch(
    yaml,
    /download-artifact|pnpm install|npm ci|pull_request_target|secrets\.GITHUB_TOKEN|--admin/u,
  );
});

test("Actions security majors need an Actions alert, never a similarly named npm package", async () => {
  const s = fixture(["actions/checkout", "major"]);
  s.pr.headRefName = s.run.head_branch =
    "dependabot/github_actions/actions/checkout-8";
  s.pr.files = nodes({
    path: ".github/workflows/ci.yml",
    changeType: "MODIFIED",
  });
  s.alerts = [alert("actions/checkout")];
  await s.execute();
  assert.equal(s.writes.length, 0);
  s.alerts = [alert("actions/checkout", 12, "ACTIONS")];
  await s.execute();
  assert.equal(s.writes.length, 1);
});

test("Docker non-major or a verified digest-only update is eligible, never an unknown tag change", async () => {
  for (const [type, tag, ok] of [
    ["minor", "22.24.0", true],
    ["major", "23.0.0", false],
    [null, "22.23.5", true],
    [null, "23.0.0", false],
  ]) {
    const s = fixture(["node", type]);
    s.pr.headRefName = s.run.head_branch = "dependabot/docker/node-22";
    s.pr.files = nodes({ path: "Dockerfile", changeType: "MODIFIED" });
    s.files = [
      {
        filename: "Dockerfile",
        additions: 1,
        deletions: 1,
        patch:
          "@@ -1 +1 @@\n-ARG NODE_IMAGE=node:22.23.5-bookworm-slim@sha256:" +
          "a".repeat(64) +
          "\n+ARG NODE_IMAGE=node:" +
          tag +
          "-bookworm-slim@sha256:" +
          "b".repeat(64),
      },
    ];
    await s.execute();
    assert.equal(s.writes.length, Number(ok));
  }
});

test("alert lookup failure cannot degrade into a merge", async () => {
  const s = fixture(["pino", "major"]);
  const old = s.api;
  s.api = async (path, method, body) => {
    if (body?.query?.includes("vulnerabilityAlerts"))
      throw new Error("Missing alerts permission");
    return old(path, method, body);
  };
  await assert.rejects(s.execute(), /Missing alerts permission/u);
  assert.equal(s.writes.length, 0);
});

test("no PR link means no lookup or mutation, even when the head has passing CI", async () => {
  const s = fixture(["lib", "minor"]);
  s.run.pull_requests = [];
  s.api = async () => assert.fail("no candidate should be inferred");
  assert.match(await s.execute(), /Not a successful/u);
});
test("no mutation without a strict GitHub Actions quality rule on current main", async () => {
  for (const change of [
    (s) => (s.rules = []),
    (s) => (s.rules[0].parameters.strict_required_status_checks_policy = false),
    (s) =>
      (s.rules[0].parameters.required_status_checks[0].context =
        "quality-copy"),
    (s) =>
      (s.rules[0].parameters.required_status_checks[0].integration_id = 999),
  ]) {
    const s = fixture(["lib", "minor"]);
    change(s);
    await s.execute();
    assert.deepEqual(s.writes, []);
  }
  const yaml = await readFile(
    new URL("../../.github/workflows/dependabot-merge.yml", import.meta.url),
    "utf8",
  );
  assert.match(
    yaml,
    /vars\.SENTRYBOX_DEPENDABOT_POLICY == 'strict-quality-no-bypass'/u,
  );
});
