import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import { createWriteStream } from "node:fs";
import { mkdir, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { Transform } from "node:stream";
import { pipeline } from "node:stream/promises";
import { fileURLToPath } from "node:url";

const repo = "pbuchman/sentrybox";
const catalog = "https://pbuchman.github.io/sentrybox/preview/index.json";
const digest = /^[a-f0-9]{64}$/u;
const cdnHosts = new Set([
  "release-assets.githubusercontent.com",
  "objects.githubusercontent.com",
  "github-releases.githubusercontent.com",
]);

function api(path) {
  return JSON.parse(
    execFileSync("gh", ["api", `repos/${repo}/${path}`], {
      encoding: "utf8",
      maxBuffer: 16 * 1024 * 1024,
    }),
  );
}

export function previewAsset(tag) {
  assert.match(tag, /^v(0|[1-9]\d{0,5})(\.(0|[1-9]\d{0,5})){2}$/u);
  const version = tag.slice(1);
  const name = `SentryBox-${version}-android.apk`;
  return {
    version,
    name,
    url: `https://github.com/${repo}/releases/download/${tag}/${name}`,
  };
}

export function verifyRelease(tag, sha, release, runs) {
  const { name, url } = previewAsset(tag);
  assert.match(sha, /^[a-f0-9]{40}$/u);
  assert.equal(release.tag_name, tag);
  assert.equal(release.draft, false);
  assert.equal(release.prerelease, true);
  assert.equal(
    release.assets.length,
    1,
    "Publish only the verified Android installer",
  );
  const [asset] = release.assets;
  assert.equal(asset.name, name);
  assert.equal(asset.state, "uploaded");
  assert.equal(asset.browser_download_url, url);
  assert(
    Number.isSafeInteger(asset.size) &&
      asset.size > 0 &&
      asset.size <= 256 * 1024 * 1024,
  );
  // CI and Android verification are PR-only. The main release pipeline
  // is the canonical post-merge check for the tagged commit.
  const [latest] = runs
    .filter(
      (run) =>
        run.path === ".github/workflows/release-image.yml" &&
        run.event === "push" &&
        run.head_branch === "main" &&
        run.head_sha === sha,
    )
    .sort((a, b) => b.id - a.id || b.run_attempt - a.run_attempt);
  assert(
    latest?.status === "completed" && latest.conclusion === "success",
    "Missing successful main release check",
  );
  return asset.size;
}

// Download anonymously. Never pass the runner's API token to an asset or CDN.
export async function fetchInstaller(
  tag,
  size,
  expectedHash,
  destination,
  get = fetch,
) {
  assert.match(expectedHash, digest);
  let { url } = previewAsset(tag);
  const signal = AbortSignal.timeout(180000);
  for (let hop = 0; hop <= 5; hop++) {
    const response = await get(url, {
      redirect: "manual",
      credentials: "omit",
      signal,
    });
    if ([301, 302, 303, 307, 308].includes(response.status)) {
      await response.body?.cancel();
      const next = new URL(response.headers.get("location"));
      assert(
        next.protocol === "https:" &&
          !next.username &&
          !next.password &&
          !next.hash &&
          !next.port &&
          cdnHosts.has(next.hostname),
        "Unexpected release redirect",
      );
      url = next.href;
      continue;
    }
    assert(
      response.status === 200 && response.body,
      "Anonymous download failed",
    );
    let received = 0;
    const hash = createHash("sha256");
    const inspect = new Transform({
      transform(chunk, _encoding, callback) {
        received += chunk.length;
        if (received > size)
          return callback(new Error("APK larger than declared"));
        hash.update(chunk);
        callback(null, chunk);
      },
    });
    await pipeline(
      response.body,
      inspect,
      createWriteStream(destination, { flags: "wx", mode: 0o600 }),
    );
    assert.equal(received, size);
    assert.equal(hash.digest("hex"), expectedHash);
    return;
  }
  throw new Error("Too many release redirects");
}

async function verifiedFeed(tag, sha256, certificate) {
  const { name, version, url } = previewAsset(tag);
  assert.match(certificate, digest);
  const sha = api(`commits/${tag}`).sha;
  assert.match(sha, /^[a-f0-9]{40}$/u);
  assert(["ahead", "identical"].includes(api(`compare/${sha}...main`).status));
  const size = verifyRelease(
    tag,
    sha,
    api(`releases/tags/${tag}`),
    api(
      `actions/workflows/release-image.yml/runs?head_sha=${sha}&event=push&branch=main`,
    ).workflow_runs,
  );
  const temporary = await mkdtemp(join(tmpdir(), "sentrybox-preview-"));
  try {
    const apk = join(temporary, name);
    const index = join(temporary, "index.json");
    await fetchInstaller(tag, size, sha256, apk);
    const sdk = process.env.ANDROID_HOME;
    const analyzer = join(sdk, "cmdline-tools", "latest", "bin", "apkanalyzer");
    // Run the same signature, manifest and embedded-resource checks used
    // locally. APK tools have no use for the GitHub API token.
    const { HOME, PATH, JAVA_HOME } = process.env;
    const env = { HOME, PATH, JAVA_HOME, ANDROID_HOME: sdk };
    const code = execFileSync(analyzer, ["manifest", "version-code", apk], {
      env,
      encoding: "utf8",
    }).trim();
    execFileSync(
      process.execPath,
      ["apps/mobile/scripts/release-guards.mjs", "verify-apk", apk, index],
      {
        env: {
          ...env,
          SENTRYBOX_ANDROID_VERSION_CODE: code,
          SENTRYBOX_ANDROID_VERSION_NAME: version,
          SENTRYBOX_ANDROID_ORIGIN: "https://sentrybox.intexuraos.cloud",
          SENTRYBOX_ANDROID_PREVIEW_CATALOG: catalog,
          SENTRYBOX_ANDROID_CERT_SHA256: certificate,
        },
      },
    );
    const feed = JSON.parse(await readFile(index, "utf8"));
    assert.deepEqual(feed, {
      schemaVersion: 1,
      channel: "preview",
      android: { version, versionCode: Number(code), size, sha256, url },
    });
    assert.equal(api(`commits/${tag}`).sha, sha, "Release tag changed");
    return feed;
  } finally {
    await rm(temporary, { recursive: true, force: true });
  }
}

export async function publish(tag, output, sha256, certificate) {
  const feed =
    tag === "withdraw"
      ? { schemaVersion: 1, channel: "preview", android: null }
      : await verifiedFeed(tag, sha256, certificate);
  await mkdir(output);
  await mkdir(join(output, "preview"));
  await writeFile(
    join(output, "preview", "index.json"),
    JSON.stringify(feed, null, 2) + "\n",
  );
  await writeFile(join(output, ".nojekyll"), "");
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const { RELEASE_TAG, APK_SHA256, SIGNER_SHA256 } = process.env;
  await publish(RELEASE_TAG, process.argv[2], APK_SHA256, SIGNER_SHA256);
}
