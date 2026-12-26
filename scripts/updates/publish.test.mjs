import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdtemp, readFile, readdir, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import {
  fetchInstaller,
  previewAsset,
  publish,
  verifyRelease,
} from "./publish.mjs";

const tag = "v0.1.5";
const sha = "a".repeat(40);
const digest =
  "ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad";
const asset = {
  name: "SentryBox-0.1.5-android.apk",
  state: "uploaded",
  size: 3,
  browser_download_url:
    "https://github.com/pbuchman/sentrybox/releases/download/v0.1.5/SentryBox-0.1.5-android.apk",
};
const release = {
  tag_name: tag,
  draft: false,
  prerelease: true,
  assets: [asset],
};
const run = {
  id: 1234,
  run_attempt: 1,
  event: "push",
  head_branch: "main",
  head_sha: sha,
  path: ".github/workflows/release-image.yml",
  status: "completed",
  conclusion: "success",
};

async function scratch(t) {
  const base = await mkdtemp(join(tmpdir(), "sentrybox-preview-test-"));
  t.after(() => rm(base, { force: true, recursive: true }));
  return join(base, "output");
}

test("accepts only canonical Preview assets from a green main push", () => {
  assert.equal(verifyRelease(tag, sha, release, [run]), 3);
  for (const bad of ["0.1.5", "v01.1.5", "v0.1.5/other", "v0.1.5-rc"])
    assert.throws(() => previewAsset(bad));
  for (const patch of [
    { draft: true },
    { prerelease: false },
    { tag_name: "v1.0.0" },
    { assets: [] },
    { assets: [asset, asset] },
    ...[
      { state: "new" },
      { size: 0 },
      { size: 268435457 },
      { name: "other.apk" },
      { browser_download_url: "https://example.org/a.apk" },
    ].map((value) => ({ assets: [{ ...asset, ...value }] })),
  ]) {
    assert.throws(() =>
      verifyRelease(tag, sha, { ...release, ...patch }, [run]),
    );
  }
  for (const runs of [
    [],
    [{ ...run, event: "pull_request" }],
    [{ ...run, head_sha: "b".repeat(40) }],
    [run, { ...run, run_attempt: 2, conclusion: "failure" }],
  ]) {
    assert.throws(() => verifyRelease(tag, sha, release, runs));
  }
});

test("downloads the exact APK anonymously and checks size and hash", async (t) => {
  const dest = await scratch(t);
  const cdn =
    "https://release-assets.githubusercontent.com/download?sig=example";
  const urls = [];
  await fetchInstaller(tag, 3, digest, dest, async (url, options) => {
    assert.equal(options.credentials, "omit");
    assert.equal(options.redirect, "manual");
    assert.equal(options.headers, undefined);
    urls.push(url);
    return url === cdn ? new Response("abc") : Response.redirect(cdn);
  });
  assert.deepEqual(urls, [asset.browser_download_url, cdn]);
  assert.equal(await readFile(dest, "utf8"), "abc");
  for (const data of ["ab", "abcd", "bad"]) {
    await assert.rejects(
      fetchInstaller(
        tag,
        3,
        digest,
        dest + data,
        async () => new Response(data),
      ),
    );
  }
});
test("rejects foreign redirects, HTTP, user info, loops and non-200 responses", async (t) => {
  const dest = await scratch(t);
  for (const url of [
    "https://release-assets.githubusercontent.com.other.example/x",
    "http://objects.githubusercontent.com/x",
    "https://user@objects.githubusercontent.com/x",
    "https://objects.githubusercontent.com:8888/x",
    "https://objects.githubusercontent.com/x#part",
  ]) {
    let calls = 0;
    await assert.rejects(
      fetchInstaller(tag, 3, digest, dest, async () => {
        calls++;
        return Response.redirect(url);
      }),
    );
    assert.equal(calls, 1);
  }
  await assert.rejects(
    fetchInstaller(tag, 3, digest, dest, async () =>
      Response.redirect("https://objects.githubusercontent.com/loop"),
    ),
    /Too many/,
  );
  await assert.rejects(
    fetchInstaller(
      tag,
      3,
      digest,
      dest,
      async () => new Response("abc", { status: 404 }),
    ),
  );
});
test("withdrawal clears the offer without hosting APKs or touching devices", async (t) => {
  const dest = await scratch(t);
  await publish("withdraw", dest);
  assert.deepEqual((await readdir(dest)).sort(), [".nojekyll", "preview"]);
  assert.deepEqual(await readdir(join(dest, "preview")), ["index.json"]);
  assert.deepEqual(
    JSON.parse(await readFile(join(dest, "preview", "index.json"), "utf8")),
    { schemaVersion: 1, channel: "preview", android: null },
  );
});
test("release guard restricts operator origins and pins the Pages catalog", () => {
  const check = (catalog, origin = "https://sentrybox.intexuraos.cloud") =>
    spawnSync(
      process.execPath,
      ["apps/mobile/scripts/release-guards.mjs", "check-config"],
      {
        env: {
          SENTRYBOX_ANDROID_VERSION_NAME: "0.1.5",
          SENTRYBOX_ANDROID_VERSION_CODE: "6",
          SENTRYBOX_ANDROID_CERT_SHA256: "f".repeat(64),
          SENTRYBOX_ANDROID_ORIGIN: origin,
          SENTRYBOX_ANDROID_PREVIEW_CATALOG: catalog,
        },
      },
    ).status;
  const url = "https://pbuchman.github.io/sentrybox/preview/index.json";
  assert.equal(check(url), 0);
  assert.equal(check(url, "https://operator.example.ts.net:8443"), 0);
  for (const origin of [
    "https://localhost",
    "https://sentrybox.intexuraos.cloud.example.org",
    "https://sentrybox.intexuraos.cloud:8443",
    "https://sentrybox.intexuraos.cloud/extra",
    "https://errors.intexuraos.cloud",
    "http://sentrybox.intexuraos.cloud",
    "https://user@sentrybox.intexuraos.cloud",
  ])
    assert.notEqual(check(url, origin), 0);
  for (const rejected of [
    url + "?url=other",
    "https://sentrybox.intexuraos.cloud/api/mobile/preview/index.json",
    "https://example.org/index.json",
  ])
    assert.notEqual(check(rejected), 0);
});
