import { readFile } from "node:fs/promises";
import { pathToFileURL } from "node:url";

const repository = "pbuchman/sentrybox";
const root = "repos/" + repository;
const bot = 49699333;
const hash = /^[0-9a-f]{40}$/u;
const query = `query($number:Int!) {
  repository(owner:"pbuchman",name:"sentrybox") {
    defaultBranchRef { name target { oid } }
    pullRequest(number:$number) {
      number author { ... on Bot { databaseId } }
      baseRefName headRefName headRefOid headRepository{nameWithOwner}
      state isDraft isCrossRepository mergeable mergeStateStatus reviewDecision
      latestReviews(first:100) {totalCount nodes {state}}
      files(first:100) {totalCount nodes {path changeType}}
      commits(first:30) { totalCount nodes { commit {
        oid message author {user{login databaseId}}
        signature { isValid wasSignedByGitHub }
        parents(first:2) {totalCount nodes{oid}}
        statusCheckRollup{state}
      } } }
    }
  }
}
`;
const alertQuery = `query($after:String){
  repository(owner:"pbuchman",name:"sentrybox"){
    vulnerabilityAlerts(first:100,states:[OPEN],after:$after){
      pageInfo{hasNextPage endCursor}
      nodes{state dependabotUpdate{pullRequest{number}} securityVulnerability{package{name ecosystem}}}
    }
  }
}`;
const ecosystems = {
  npm_and_yarn: {
    path: /^(?:pnpm-lock\.yaml|(?:(?:apps|packages)\/[\w-]+\/)?package\.json)$/u,
    security: "NPM",
  },
  github_actions: {
    path: /^\.github\/workflows\/[\w.-]+\.ya?ml$/u,
    security: "ACTIONS",
  },
  docker: { path: /^Dockerfile$/u },
};

// Accept only Dependabot's machine-readable signed block. Never infer scope
// from PR titles, comments, labels or messages in a contributor's commit.
function updates(message) {
  const parts = message.split(/^---\nupdated-dependencies:\n/mu);
  if (parts.length !== 2) return;
  const [body, signature, ...extra] = parts[1].split(/^\.\.\.$/mu);
  if (
    extra.length ||
    signature?.trim() !== "Signed-off-by: dependabot[bot] <support@github.com>"
  )
    return;
  const entries = [];
  for (const line of body.trimEnd().split("\n")) {
    if (/^dependency-group: [\w.-]+$/u.test(line)) continue;
    const match =
      /^(- |  )(dependency-name|dependency-version|dependency-type|update-type): (?:"([^"]+)"|'([^']+)'|([^ \t]+))$/u.exec(
        line,
      );
    if (!match) return;
    const [, prefix, key] = match;
    if ((prefix === "- ") !== (key === "dependency-name")) return;
    if (prefix === "- ") entries.push({});
    const current = entries.at(-1);
    if (!current || Object.hasOwn(current, key)) return;
    current[key] = match[3] ?? match[4] ?? match[5];
  }
  return entries;
}

function complete(connection) {
  return (
    Array.isArray(connection?.nodes) &&
    connection.totalCount === connection.nodes.length
  );
}
function verified(pr, run, number, app, ecosystem) {
  if (
    pr?.number !== number ||
    pr.author?.databaseId !== bot ||
    pr.state !== "OPEN" ||
    pr.isDraft !== false ||
    pr.isCrossRepository !== false ||
    pr.headRepository?.nameWithOwner !== repository ||
    pr.headRefName !== run.head_branch ||
    pr.headRefOid !== run.head_sha ||
    pr.baseRefName !== "main" ||
    pr.mergeable !== "MERGEABLE" ||
    !["CLEAN", "BEHIND"].includes(pr.mergeStateStatus) ||
    ![null, "APPROVED"].includes(pr.reviewDecision) ||
    !complete(pr.latestReviews) ||
    pr.latestReviews.nodes.some((r) => r.state === "CHANGES_REQUESTED") ||
    !complete(pr.files) ||
    !pr.files.totalCount ||
    !pr.files.nodes.every(
      (f) => f.changeType === "MODIFIED" && ecosystem.path.test(f.path),
    ) ||
    !complete(pr.commits) ||
    !pr.commits.totalCount
  )
    return;
  const commits = pr.commits.nodes.map((n) => n.commit);
  if (
    !commits.every(
      (c) =>
        c.signature?.isValid === true &&
        c.signature.wasSignedByGitHub === true &&
        complete(c.parents),
    ) ||
    commits[0].author?.user?.databaseId !== bot ||
    commits[0].parents.totalCount !== 1 ||
    commits.at(-1).oid !== run.head_sha ||
    commits.at(-1).statusCheckRollup?.state !== "SUCCESS"
  )
    return;
  // A branch refresh adds a GitHub-signed merge; reject every other co-author.
  for (const [i, c] of commits.entries()) {
    if (
      i &&
      (!app ||
        c.author?.user?.login !== app + "[bot]" ||
        c.parents.totalCount !== 2 ||
        c.parents.nodes[0].oid !== commits[i - 1].oid)
    )
      return;
  }
  return {
    base: commits.at(-1).parents.nodes.at(-1).oid,
    entries: updates(commits[0].message),
  };
}

async function linkedFixes(api, number, ecosystem) {
  const fixes = new Set();
  if (!ecosystem.security) return fixes;
  let after = null;
  do {
    const alerts = (
      await api("graphql", "POST", { query: alertQuery, variables: { after } })
    ).data.repository.vulnerabilityAlerts;
    for (const a of alerts.nodes) {
      const pkg = a.securityVulnerability?.package;
      if (
        a.state === "OPEN" &&
        a.dependabotUpdate?.pullRequest?.number === number &&
        pkg?.ecosystem === ecosystem.security
      )
        fixes.add(pkg.name);
    }
    if (!alerts.pageInfo.hasNextPage) break;
    const cursor = alerts.pageInfo.endCursor;
    if (!cursor || cursor === after)
      throw new Error("Incomplete Dependabot alert pagination");
    after = cursor;
  } while (true);
  return fixes;
}

// Digest-only Docker bumps have no semver type. Verify that only the
// existing image's sha256 changed, never its repository, tag or arguments.
async function digestOnly(api, endpoint) {
  const files = await api(endpoint + "/files?per_page=100");
  if (
    files?.length !== 1 ||
    files[0].filename !== "Dockerfile" ||
    files[0].additions !== 1 ||
    files[0].deletions !== 1
  )
    return false;
  const changes = files[0].patch?.split("\n").filter((l) => /^[+-]/u.test(l));
  if (changes?.length !== 2) return false;
  const line =
    /^([+-])((?:ARG NODE_IMAGE=node:|FROM )[^\s@]+@sha256:)([a-f0-9]{64})(.*)$/u;
  const before = line.exec(changes[0]),
    after = line.exec(changes[1]);
  return (
    before?.[1] === "-" &&
    after?.[1] === "+" &&
    before[2] === after[2] &&
    before[3] !== after[3] &&
    before[4] === after[4]
  );
}

async function eligible(entries, api, endpoint, number, ecosystem) {
  if (!entries?.length) return false;
  let fixes;
  for (const entry of entries) {
    const name = entry["dependency-name"];
    if (!name) return false;
    switch (entry["update-type"]) {
      case "version-update:semver-patch":
      case "version-update:semver-minor":
        break;
      case "version-update:semver-major":
        fixes ??= await linkedFixes(api, number, ecosystem);
        if (!fixes.has(name)) return false;
        break;
      case undefined:
        return (
          ecosystem === ecosystems.docker &&
          entries.length === 1 &&
          (await digestOnly(api, endpoint))
        );
      default:
        return false;
    }
  }
  return true;
}

export async function processRun(event, app, api) {
  const run = event?.workflow_run;
  const ecosystem =
    ecosystems[
      /^dependabot\/(npm_and_yarn|github_actions|docker)\/.+$/u.exec(
        run?.head_branch,
      )?.[1]
    ];
  const link = run?.pull_requests?.[0],
    number = link?.number;
  if (
    !ecosystem ||
    !Number.isSafeInteger(number) ||
    number < 1 ||
    run.pull_requests.length !== 1 ||
    !Number.isSafeInteger(run.id) ||
    run.id < 1 ||
    !Number.isSafeInteger(run.run_attempt) ||
    run.run_attempt < 1 ||
    run.path !== ".github/workflows/ci.yml" ||
    run.event !== "pull_request" ||
    run.status !== "completed" ||
    run.conclusion !== "success" ||
    run.head_repository?.full_name !== repository ||
    !hash.test(run.head_sha) ||
    link.head?.sha !== run.head_sha ||
    link.base?.ref !== "main" ||
    !hash.test(link.base.sha)
  )
    return "Not a successful same-repository CI run";
  const read = async () => {
    const repo = (
      await api("graphql", "POST", { query, variables: { number } })
    ).data.repository;
    const main = repo.defaultBranchRef;
    if (main?.name !== "main" || !hash.test(main.target?.oid)) return;
    const head = verified(repo.pullRequest, run, number, app, ecosystem);
    if (head)
      return {
        ...head,
        main: main.target.oid,
        status: repo.pullRequest.mergeStateStatus,
      };
  };
  const candidate = await read();
  const endpoint = root + "/pulls/" + number;
  if (
    !candidate ||
    !(await eligible(candidate.entries, api, endpoint, number, ecosystem))
  )
    return "Requires manual review";
  const runPath = root + "/actions/runs/" + run.id;
  const latest = await api(runPath);
  if (
    latest.run_attempt !== run.run_attempt ||
    latest.head_sha !== run.head_sha ||
    latest.status !== "completed" ||
    latest.conclusion !== "success"
  )
    return "CI changed";
  const result = await api(
    runPath + "/attempts/" + run.run_attempt + "/jobs?per_page=100",
  );
  const job = result.jobs?.[0];
  if (
    result.total_count !== 1 ||
    result.jobs?.length !== 1 ||
    job.name !== "quality" ||
    job.run_id !== run.id ||
    job.head_sha !== run.head_sha ||
    job.status !== "completed" ||
    job.conclusion !== "success"
  )
    return "Missing verified quality check";
  // The merge endpoint pins only the head. Strict server-side checks close
  // the race with a concurrent push to main; the App has no bypass rights.
  const rules = await api(root + "/rules/branches/main");
  if (
    !Array.isArray(rules) ||
    !rules.some(
      (rule) =>
        rule.type === "required_status_checks" &&
        rule.parameters?.strict_required_status_checks_policy === true &&
        rule.parameters.required_status_checks?.some(
          (check) =>
            check.context === "quality" && check.integration_id === 15368,
        ),
    )
  )
    return "A strict GitHub Actions quality rule on main is required";
  const final = await read();
  if (!final || final.main !== candidate.main || !hash.test(final.base))
    return "PR or main changed during verification";
  if (final.base !== final.main) {
    await api(endpoint + "/update-branch", "PUT", {
      expected_head_sha: run.head_sha,
    });
    return "Requested refresh; wait for new CI";
  }
  if (link.base.sha !== final.main || final.status !== "CLEAN")
    return "CI did not test current main";
  const merged = await api(endpoint + "/merge", "PUT", {
    sha: run.head_sha,
    merge_method: "merge",
  });
  if (merged.merged !== true || !hash.test(merged.sha))
    throw new Error("Merge not confirmed");
  return "Merged #" + number + " at " + merged.sha;
}

async function github(path, method = "GET", body) {
  const response = await fetch("https://api.github.com/" + path, {
    method,
    redirect: "error",
    headers: {
      authorization: "Bearer " + process.env.GH_TOKEN,
      accept: "application/vnd.github+json",
      "content-type": "application/json",
    },
    body: JSON.stringify(body),
    signal: AbortSignal.timeout(20000),
  });
  if (!response.ok) throw new Error("GitHub API HTTP " + response.status);
  const result = await response.json();
  if (result.errors) throw new Error("GitHub GraphQL request failed");
  return result;
}

if (
  process.argv[1] &&
  pathToFileURL(process.argv[1]).href === import.meta.url
) {
  if (
    process.env.GITHUB_REPOSITORY !== repository ||
    !process.env.GH_TOKEN ||
    !process.env.APP_SLUG
  )
    throw new Error("Missing SentryBox GitHub App configuration");
  const event = JSON.parse(
    await readFile(process.env.GITHUB_EVENT_PATH, "utf8"),
  );
  console.log(await processRun(event, process.env.APP_SLUG, github));
}
