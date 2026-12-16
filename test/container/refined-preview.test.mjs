import test from "node:test";
import process from "node:process";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import {
  mkdtemp,
  writeFile,
  readFile,
  chmod,
  symlink,
  rm,
} from "node:fs/promises";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import {
  syntheticProjects as configuredProjects,
  validatePreview,
  runPreview,
  previewTarget,
  readPreviewRecord,
  composeEnvironment,
  launcherDigest,
} from "../../deploy/preview/preview.mjs";

const runId = "af".repeat(12);
const checksum = "1".repeat(64);
const different = "9".repeat(64);
const commit = "a".repeat(40);
const tree = "b".repeat(40);
const imageId = "sha256:" + "c".repeat(64);
const proxyImageId = "sha256:" + "d".repeat(64);
const owner = "8".repeat(32);
const engineId = "00000000-1111-2222-3333-444444444444";
const target = previewTarget({
  runId,
  privatePort: 36430,
  ingestPort: 36431,
  profile: "standard",
});
function record() {
  const manifest = {
    repository: "pbuchman/sentrybox",
    runId,
    commit,
    tree,
    revision: commit,
    platform: "linux/amd64",
    imageId,
    proxyImageId,
    sourceSha256: checksum,
    launcherSha256: checksum,
    imageArchiveSha256: checksum,
    proxyArchiveSha256: checksum,
    packaging: "pass",
    smoke: "pass",
    scan: "pass",
    proxyScan: "pass",
  };
  return {
    version: 1,
    manifest,
    expected: {
      ...manifest,
      approval: {
        kind: "independent",
        reference: "review-1",
        commit,
        tree,
        owner,
        context: "preview-test",
        engineId,
        target: globalThis.structuredClone(target),
      },
    },
    target: globalThis.structuredClone(target),
  };
}
const complete = () =>
  Object.entries(target.resources).map(([kind, name]) => ({
    name,
    kind,
    id: name,
    owner,
    runId,
    commit,
    tree,
    imageId: kind === "app" ? imageId : kind === "proxy" ? proxyImageId : null,
    running: true,
  }));
function profileCase(profile) {
  const spec = record();
  spec.target = previewTarget({ ...target, profile });
  spec.expected.approval.target = globalThis.structuredClone(spec.target);
  return spec;
}

function initialCatalogue(profile) {
  const entries = configuredProjects(profileCase(profile).target).projects.map(
    (p) => ({ ...p, id: String(p.id) }),
  );
  return {
    canCreate: true,
    items: [
      ...entries,
      { id: "6", slug: "disabled", name: "Disabled project", enabled: false },
    ],
  };
}

function recordingRuntime(overrides = {}) {
  const effects = [];
  let resources = [];
  return {
    effects,
    async verify() {
      return {
        engineId,
        isolated: true,
        rootless: true,
        platform: "linux/amd64",
        imageId,
        proxyImageId,
        revision: commit,
        tree,
        launcherSha256: checksum,
        sourceSha256: checksum,
        imageArchiveSha256: checksum,
        proxyArchiveSha256: checksum,
        ...overrides.verified,
      };
    },
    async inspect() {
      return globalThis.structuredClone(resources);
    },
    async checkPorts() {
      if (overrides.occupied) throw new Error("Port collision");
    },
    async launch() {
      effects.push("launch");
      resources = complete();
      if (overrides.lost) throw new Error("Lost acknowledgement");
    },
    async delivery() {
      const expected = overrides.profile === "receiver" ? 1 : 0;
      return overrides.delivery ?? { active: expected, internal: expected };
    },
    async probe() {
      if (overrides.failed) throw new Error("Readiness failed");
      return {
        ready: true,
        catalogue:
          overrides.catalogue ??
          initialCatalogue(overrides.profile ?? "standard"),
        privateUi: 200,
        operator: 200,
        publicOperator: 404,
        publicUi: 404,
        publicIngest: 204,
      };
    },
    async remove(item) {
      effects.push("remove " + item.kind);
      resources = resources.filter((r) => r.id !== item.id);
    },
    replace(rows) {
      resources = rows;
    },
  };
}
test("accepts only exact review, revision, source, bundle, image, platform and passing checks", () => {
  const { expected, manifest } = record();
  validatePreview(manifest, expected);
  for (const [field, value] of Object.entries({
    repository: "foreign",
    runId: "1".repeat(24),
    commit: "f".repeat(40),
    tree: "0".repeat(40),
    revision: "f".repeat(40),
    platform: "linux/arm64",
    imageId: "sha256:" + different,
    proxyImageId: "sha256:" + different,
    launcherSha256: different,
    sourceSha256: different,
    imageArchiveSha256: different,
    packaging: "failed",
    smoke: "failed",
    scan: "failed",
    proxyScan: "failed",
  }))
    assert.throws(() =>
      validatePreview({ ...manifest, [field]: value }, expected),
    );
  for (const invalid of [
    { commit: "HEAD" },
    { imageId: "tag" },
    { proxyImageId: "tag" },
    { scan: "failed" },
    { proxyScan: "failed" },
    { repository: "other" },
    { revision: "0".repeat(40) },
  ]) {
    assert.throws(() =>
      validatePreview({ ...manifest, ...invalid }, { ...expected, ...invalid }),
    );
  }
  assert.throws(() =>
    validatePreview(manifest, { ...expected, approval: null }),
  );
  assert.throws(() =>
    validatePreview(manifest, {
      ...expected,
      approval: { ...expected.approval, commit: "d".repeat(40) },
    }),
  );
  assert.throws(() =>
    validatePreview({ ...manifest, secret: "forbidden" }, expected),
  );
});
test("rejects unsupported target names and non-distinct or privileged ports", () => {
  for (const invalid of [
    { privatePort: 443 },
    { ingestPort: 36430 },
    { runId: "../foreign" },
    { profile: "external" },
    { ingestPort: "36431" },
  ])
    assert.throws(() =>
      previewTarget({
        runId,
        privatePort: 36430,
        ingestPort: 36431,
        profile: "standard",
        ...invalid,
      }),
    );
});
test("never starts a foreign or conflicting resource", async () => {
  for (const row of complete()) {
    const rt = recordingRuntime();
    rt.replace([{ ...row, owner: "another" }]);
    for (const action of ["start", "status", "stop", "verify"])
      await assert.rejects(runPreview(action, record(), rt), /ownership/i);
    assert.deepEqual(rt.effects, []);
  }
  const rt = recordingRuntime({ occupied: true });
  await assert.rejects(runPreview("start", record(), rt), /port/i);
  assert.deepEqual(rt.effects, []);
});
test("rejects changed bytes or isolation before start, even for a valid manifest", async () => {
  for (const verified of [
    { imageArchiveSha256: different },
    { proxyArchiveSha256: different },
    { sourceSha256: different },
    { launcherSha256: different },
    { engineId: "other" },
    { imageId: "sha256:" + different },
    { proxyImageId: "sha256:" + different },
    { rootless: false },
    { isolated: false },
    { platform: "linux/arm64" },
    { revision: "b".repeat(40) },
    { tree: "1".repeat(40) },
  ]) {
    const rt = recordingRuntime({ verified });
    await assert.rejects(
      runPreview("start", record(), rt),
      Object.keys(verified)[0].endsWith("Sha256")
        ? /checksum/i
        : /runtime|image|isolation/i,
    );
    assert.deepEqual(rt.effects, []);
  }
});
test("requires a protected operator record and rejects symlinks", async (t) => {
  const dir = await mkdtemp(join(tmpdir(), "preview-unit-"));
  t.after(() => rm(dir, { recursive: true, force: true }));
  const file = join(dir, "record.json");
  await writeFile(file, JSON.stringify(record()), { mode: 0o600 });
  assert.equal((await readPreviewRecord(file)).expected.commit, commit);
  await symlink(file, join(dir, "alias.json"));
  await assert.rejects(readPreviewRecord(join(dir, "alias.json")));
  await chmod(file, 0o644);
  await assert.rejects(readPreviewRecord(file));
  await chmod(file, 0o600);
  await chmod(dir, 0o755);
  await assert.rejects(readPreviewRecord(file));
});
test("does not adopt a different origin, profile or alias even when both record sections agree", async () => {
  for (const mutation of [
    { privateOrigin: "https://other.invalid" },
    { profile: "other" },
    { resources: { ...target.resources, volume: "shared" } },
  ]) {
    const r = record();
    Object.assign(r.target, mutation);
    r.expected.approval.target = globalThis.structuredClone(r.target);
    const rt = recordingRuntime();
    await assert.rejects(runPreview("start", r, rt));
    assert.deepEqual(rt.effects, []);
  }
  const r = record();
  r.expected.approval.target.privatePort++;
  await assert.rejects(runPreview("start", r, recordingRuntime()));
});
test("a local rehearsal cannot authorize a remote runtime and is never represented as reviewed", async () => {
  const r = record();
  r.expected.approval.kind = "local-rehearsal";
  r.expected.approval.reference = "local";
  await assert.rejects(
    runPreview("start", r, recordingRuntime({ verified: { local: false } })),
  );
  const state = await runPreview(
    "start",
    r,
    recordingRuntime({ verified: { local: true } }),
  );
  assert.equal(state.mode, "local-rehearsal");
});
for (const profile of ["standard", "receiver"]) {
  test(
    profile + " cannot recover a failed final catalogue step as a lost start",
    async () => {
      const r = profileCase(profile);
      const catalogue = initialCatalogue(profile);
      catalogue.items.pop();
      const rt = recordingRuntime({ profile, catalogue, lost: true });
      await assert.rejects(runPreview("start", r, rt), /lost acknowledgement/i);
      assert.equal((await runPreview("status", r, rt)).ready, false);
      assert.deepEqual(await rt.inspect(), []);
      assert.equal(rt.effects.filter((v) => v === "launch").length, 1);

      const resumed = recordingRuntime({ profile, catalogue });
      resumed.replace(complete());
      for (const command of ["status", "start", "verify"]) {
        await assert.rejects(runPreview(command, r, resumed), /catalogue/iu);
      }
      assert.deepEqual(resumed.effects, []);
    },
  );
  test(
    profile + " confirms a lost reply only after the full profile persists",
    async () => {
      const r = profileCase(profile);
      const rt = recordingRuntime({ profile, lost: true });
      const started = await runPreview("start", r, rt);
      assert.equal(started.ready, true);
      assert.deepEqual(await runPreview("start", r, rt), started);
      assert.deepEqual(rt.effects, ["launch"]);
      const catalogue = initialCatalogue(profile);
      catalogue.items.push({
        id: "7",
        slug: "created",
        name: "Created project",
        enabled: true,
      });
      const resumed = recordingRuntime({ profile, catalogue });
      resumed.replace(await rt.inspect());
      assert.deepEqual(await runPreview("status", r, resumed), started);
      assert.deepEqual(resumed.effects, []);
    },
  );
}

test("readiness requires the disabled entry and the exact delivery state for each profile", async () => {
  for (const [profile, delivery] of [
    ["receiver", { active: 0, internal: 0 }],
    ["receiver", { active: 1, internal: 0 }],
    ["receiver", { active: 2, internal: 1 }],
    ["standard", { active: 1, internal: 1 }],
  ]) {
    const interrupted = recordingRuntime({ profile, delivery, lost: true });
    await assert.rejects(
      runPreview("start", profileCase(profile), interrupted),
      /lost acknowledgement/iu,
    );
    assert.deepEqual(await interrupted.inspect(), []);
    const rt = recordingRuntime({ profile, delivery });
    rt.replace(complete());
    await assert.rejects(
      runPreview("status", profileCase(profile), rt),
      /delivery/iu,
    );
    assert.deepEqual(rt.effects, []);
  }
  const catalogue = initialCatalogue("standard");
  catalogue.items.at(-1).enabled = true;
  const rt = recordingRuntime({ catalogue });
  rt.replace(complete());
  await assert.rejects(runPreview("status", record(), rt), /catalogue/iu);
  assert.deepEqual(rt.effects, []);
});

test("reconciles lost acknowledgments and process restarts without another launch", async () => {
  const rt = recordingRuntime({ lost: true });
  assert.equal((await runPreview("verify", record(), rt)).ready, false);
  assert.deepEqual(rt.effects, []);
  assert.equal((await runPreview("start", record(), rt)).imageId, imageId);
  const state = await runPreview("start", record(), rt);
  assert.deepEqual(rt.effects, ["launch"]);
  assert.equal(state.ready, true);
  assert.equal(state.verifiedRoutes.publicOperator, 404);
  assert.equal(state.commit, commit);
  assert.equal(state.runId, runId);
  assert.deepEqual(state.ownedResources, target.resources);
  assert.equal(JSON.stringify(state).includes(owner), false);
  const resumed = recordingRuntime();
  resumed.replace(await rt.inspect());
  assert.deepEqual(await runPreview("status", record(), resumed), state);
  assert.deepEqual(await runPreview("start", record(), resumed), state);
  assert.deepEqual(resumed.effects, []);
  await runPreview("stop", record(), resumed);
  await runPreview("stop", record(), resumed);
  assert.deepEqual(resumed.effects, [
    "remove proxy",
    "remove app",
    "remove network",
    "remove ingress",
    "remove volume",
  ]);
});
test("failed readiness and a public operator response clean up only the new run", async () => {
  for (const fault of ["failed", "exposed"]) {
    const rt = recordingRuntime({ failed: fault === "failed" });
    if (fault === "exposed")
      rt.probe = async () => ({
        ready: true,
        privateUi: 200,
        operator: 200,
        publicOperator: 200,
        publicUi: 404,
        publicIngest: 204,
      });
    await assert.rejects(
      runPreview("start", record(), rt),
      /ready|readiness|route/i,
    );
    assert.deepEqual(rt.effects, [
      "launch",
      "remove proxy",
      "remove app",
      "remove network",
      "remove ingress",
      "remove volume",
    ]);
    assert.deepEqual(await rt.inspect(), []);
  }
  const rt = recordingRuntime({ failed: true });
  rt.replace(complete());
  await assert.rejects(runPreview("start", record(), rt));
  assert.deepEqual(rt.effects, []);
});
test("cleanup handles partial creation, refuses stale owners and resumes interrupted removal", async () => {
  const rt = recordingRuntime();
  const [volume, network] = ["volume", "network"].map((kind) =>
    complete().find((v) => v.kind === kind),
  );
  rt.launch = async () => {
    rt.replace([network, volume]);
    throw new Error("partial creation");
  };
  await assert.rejects(runPreview("start", record(), rt), /partial/i);
  assert.deepEqual(rt.effects, ["remove network", "remove volume"]);
  const partial = recordingRuntime();
  partial.replace([volume]);
  await assert.rejects(runPreview("start", record(), partial), /partial/i);
  assert.deepEqual(partial.effects, []);
  await runPreview("stop", record(), partial);
  assert.deepEqual(partial.effects, ["remove volume"]);
  const mixed = recordingRuntime();
  mixed.replace(complete());
  const remove = mixed.remove;
  mixed.remove = async (item) => {
    await remove(item);
    mixed.replace([{ ...volume, owner: "foreign" }]);
  };
  await assert.rejects(runPreview("stop", record(), mixed), /ownership/i);
  assert.deepEqual(mixed.effects, ["remove proxy"]);
});
test("checksums bind the launcher and both routing files", async (t) => {
  const dir = await mkdtemp(join(tmpdir(), "preview-digest-"));
  t.after(() => rm(dir, { recursive: true, force: true }));
  const files = ["preview.mjs", "compose.yaml", "Caddyfile"];
  for (const file of files) await writeFile(join(dir, file), file);
  const original = await launcherDigest(dir);
  for (const file of files) {
    await writeFile(join(dir, file), file + " changed");
    assert.notEqual(await launcherDigest(dir), original);
    await writeFile(join(dir, file), file);
  }
});
test("effective Compose uses only isolated resources, a read-only user and loopback TLS", async () => {
  const r = record();
  const compose = resolve("deploy/preview/compose.yaml");
  const result = spawnSync(
    "docker",
    [
      "compose",
      "--env-file",
      "/dev/null",
      "-p",
      target.project,
      "-f",
      compose,
      "config",
      "--format",
      "json",
    ],
    {
      env: {
        PATH: process.env.PATH,
        HOME: process.env.HOME,
        ...composeEnvironment(r, resolve("test/container")),
      },
      encoding: "utf8",
    },
  );
  assert.equal(
    result.status,
    0,
    "Docker Compose configuration did not validate",
  );
  const config = JSON.parse(result.stdout);
  assert.deepEqual(Object.keys(config.services).sort(), ["app", "proxy"]);
  assert.equal(config.networks.only.internal, true);
  assert.equal(
    config.networks.ingress.driver_opts[
      "com.docker.network.bridge.enable_ip_masquerade"
    ],
    "false",
  );
  assert.equal(config.networks.only.name, target.resources.network);
  assert.equal(config.volumes.events.name, target.resources.volume);
  for (const service of Object.values(config.services)) {
    assert.match(service.user, /^[1-9]\d*:[1-9]\d*$/);
    assert.equal(service.read_only, true);
    assert.equal(service.pull_policy, "never");
    assert.ok(service.cap_drop.includes("ALL"));
    assert.ok(service.security_opt.includes("no-new-privileges:true"));
    assert.deepEqual(
      Object.keys(service.networks).sort(),
      service === config.services.app ? ["only"] : ["ingress", "only"],
    );
    assert.equal(service.privileged ?? false, false);
    assert.equal(service.labels["org.sentrybox.preview.run"], runId);
    for (const mount of service.volumes ?? [])
      if (mount.type === "bind") assert.equal(mount.read_only, true);
    assert.doesNotMatch(
      JSON.stringify(service),
      /docker\.sock|host\.docker\.internal|\/var\/lib\/sentrybox|network_mode/,
    );
  }
  assert.equal(config.services.app.image, imageId);
  assert.equal(config.services.proxy.image, proxyImageId);
  assert.equal(config.services.proxy.platform, "linux/amd64");
  assert.equal(
    config.services.app.environment.ERROR_HUB_DATABASE_PATH,
    "/data/sqlite/error-hub.sqlite",
  );
  assert.equal(
    config.services.app.environment.ERROR_HUB_REQUIRED_SECRET_REFERENCES,
    "",
  );

  assert.equal(config.services.app.platform, "linux/amd64");
  assert.equal(config.services.app.ports, undefined);
  assert.deepEqual(
    config.services.proxy.ports.map((p) => p.host_ip),
    ["127.0.0.1", "127.0.0.1"],
  );
  assert.deepEqual(
    config.services.proxy.ports.map((p) => Number(p.published)).sort(),
    [36430, 36431],
  );
  const caddy = await readFile("deploy/preview/Caddyfile", "utf8");
  assert.match(caddy, /envelope/);
  assert.match(caddy, /respond 404/);
});
test("CLI rejects relative or missing operator records without exposing paths, input or credentials", () => {
  for (const args of [
    [],
    ["start", "--record", "./bogus-secret-reference"],
    ["restart", "--record", "/missing-private-file"],
  ]) {
    const out = spawnSync(
      process.execPath,
      ["deploy/preview/preview.mjs", ...args],
      { encoding: "utf8" },
    );
    assert.notEqual(out.status, 0);
    assert.equal(out.stdout, "");
    assert.doesNotMatch(
      out.stderr,
      /bogus-secret-reference|missing-private-file| at file:/,
    );
  }
});
test("an in-memory record cannot use the real runtime as a substitute for operator approval", async () => {
  await assert.rejects(runPreview("start", record()), /ownership/i);
});
test("foreign pending resources do not become a healthy run", async () => {
  for (const mutation of [
    { running: false },
    { imageId: "sha256:" + different },
    { tree: "d".repeat(40) },
  ]) {
    const rt = recordingRuntime();
    rt.replace(
      complete().map((item) =>
        item.kind === "app" ? { ...item, ...mutation } : item,
      ),
    );
    await assert.rejects(runPreview("start", record(), rt));
    assert.deepEqual(rt.effects, []);
  }
});
test("accepts Docker Desktop's translated bind source only for that exact local file", async () => {
  const { matchesBind } = await import("../../deploy/preview/preview.mjs");
  const path = "/Users/example/isolated/run/projects.json";
  assert.equal(matchesBind(path, path, false), true);
  assert.equal(matchesBind("/host_mnt" + path, path, true), true);
  assert.equal(matchesBind("/host_mnt" + path, path, false), false);
  assert.equal(matchesBind("/host_mnt" + path + ".other", path, true), false);
  assert.equal(matchesBind("/host_mnt" + path, undefined, true), false);
});

test("a seed session cannot be opened from an unprotected in-memory record", async () => {
  const module = await import("../../deploy/preview/preview.mjs");
  let opened = false;
  await assert.rejects(
    module.withVerifiedPreview(record(), async () => {
      opened = true;
    }),
    /ownership/i,
  );
  assert.equal(opened, false);
});
test("only the explicit receiver profile reserves a test receiver with no address in the project manifest", async () => {
  const { syntheticProjects } =
    await import("../../deploy/preview/preview.mjs");
  const standard = syntheticProjects(target);
  const isolated = syntheticProjects(
    previewTarget({ ...target, profile: "receiver" }),
  );
  assert.equal(
    standard.projects.some((p) => p.slug === "receiver"),
    false,
  );
  assert.equal(
    isolated.projects.some((p) => p.slug === "receiver"),
    true,
  );
  for (const config of [standard, isolated]) {
    assert.equal(config.version, 2);
    assert.equal(config.publicBaseUrl, target.ingestOrigin);
    assert.equal(
      config.ingestKeys.every((key) => !key.forwarding && !key.codeAgent),
      true,
    );
    assert.equal(config.projects[0].name.length, 30);
    assert.equal(config.projects[1].name.length, 95);
  }
});
test("a verified stop closes all run-owned credential files only after resource cleanup", async () => {
  const rt = recordingRuntime();
  rt.replace(complete());
  rt.dispose = async () => {
    assert.deepEqual(await rt.inspect(), []);
    rt.effects.push("dispose");
  };
  await runPreview("stop", record(), rt);
  assert.equal(rt.effects.at(-1), "dispose");
});
test("locks the approval, target and resource names for the whole session", async (t) => {
  const dir = await mkdtemp(join(tmpdir(), "preview-record-"));
  t.after(() => rm(dir, { recursive: true, force: true }));
  const path = join(dir, "record.json");
  await writeFile(path, JSON.stringify(record()), { mode: 0o600 });
  const trusted = await readPreviewRecord(path);
  for (const o of [
    trusted,
    trusted.target,
    trusted.expected.approval.target.resources,
    trusted.manifest,
  ])
    assert(Object.isFrozen(o));
  for (const key of ["owner", "reference", "context", "engineId"]) {
    const bad = record();
    const approval = bad.expected.approval;
    approval[key] = [approval[key]];
    assert.throws(() => validatePreview(bad.manifest, bad.expected));
  }
});
test("stale proxy identity blocks both reuse and teardown", async () => {
  const rt = recordingRuntime();
  rt.replace(
    complete().map((x) =>
      x.kind === "proxy" ? { ...x, imageId: "sha256:" + different } : x,
    ),
  );
  for (const command of ["status", "stop", "start"])
    await assert.rejects(runPreview(command, record(), rt), /image/i);
  assert.deepEqual(rt.effects, []);
});
test("the run clock is a fixed UTC timestamp bound to the recorded instance", async () => {
  const { previewClock } = await import("../../deploy/preview/preview.mjs");
  const clock = "2026-11-01T23:59:59.999Z";
  assert.equal(previewClock(target, { runId, clock }), clock);
  for (const boot of [
    { runId, clock: 0 },
    { runId, clock: "2025-02-30T00:00:00.000Z" },
    { runId: "00".repeat(12), clock },
  ])
    assert.throws(() => previewClock(target, boot), /clock/i);
});
test("partial certificate creation leaves no private input behind and will not replace previous files", async (t) => {
  const dir = await mkdtemp(join(tmpdir(), "preview-certificate-"));
  t.after(() => rm(dir, { recursive: true, force: true }));
  const { initializePreviewFiles } =
    await import("../../deploy/preview/preview.mjs");
  const key = join(dir, target.files.key);
  const broken = () => {
    throw new Error("Certificate creation interrupted");
  };
  await assert.rejects(
    initializePreviewFiles(target, dir, broken),
    /interrupted/,
  );
  for (const name of [
    target.files.key,
    target.files.certificate,
    target.files.projects,
  ])
    await assert.rejects(readFile(join(dir, name)), { code: "ENOENT" });
  await writeFile(key, "already owned", { mode: 0o600 });
  await assert.rejects(
    initializePreviewFiles(target, dir, broken),
    /existing/i,
  );
  assert.equal(await readFile(key, "utf8"), "already owned");
});
