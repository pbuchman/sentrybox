import { Buffer } from "node:buffer";
import { spawnSync } from "node:child_process";
import { createHash, X509Certificate, createPrivateKey } from "node:crypto";
import { constants, createReadStream } from "node:fs";
import {
  open,
  lstat,
  readFile,
  realpath,
  unlink,
  writeFile,
  chmod,
} from "node:fs/promises";
import { request as httpsRequest } from "node:https";
import { createServer } from "node:net";
import { dirname, join, resolve } from "node:path";
import process from "node:process";
import { setTimeout as sleep } from "node:timers/promises";
import { URL, pathToFileURL } from "node:url";
import { isDeepStrictEqual as equal } from "node:util";

const root = import.meta.dirname;
const caddy = "github.com/caddyserver/caddy/v2@v2.11.9";
const unit = /^[0-9a-f]{40}$/u;
const digest = /^[0-9a-f]{64}$/u;
const kindOrder = ["proxy", "app", "network", "ingress", "volume"];
const directoryOf = new WeakMap();
class PreviewError extends Error {}
function check(condition, reason) {
  if (!condition) throw new PreviewError(reason);
}
function onlyKeys(value, keys) {
  return (
    value !== null &&
    typeof value === "object" &&
    !Array.isArray(value) &&
    equal(Object.keys(value).sort(), [...keys].sort())
  );
}

export function previewTarget({ runId, privatePort, ingestPort, profile }) {
  check(
    typeof runId === "string" && /^[a-f0-9]{24}$/u.test(runId),
    "Invalid run identity",
  );
  check(
    [privatePort, ingestPort].every(
      (p) => Number.isSafeInteger(p) && p >= 20000 && p <= 65535,
    ) && privatePort !== ingestPort,
    "Invalid preview ports",
  );
  check(
    profile === "standard" || profile === "receiver",
    "Invalid synthetic profile",
  );
  const project = "sbref-" + runId;
  return {
    runId,
    profile,
    project,
    privatePort,
    ingestPort,
    privateOrigin: "https://operator-" + runId + ".localhost:" + privatePort,
    ingestOrigin: "https://ingest-" + runId + ".localhost:" + ingestPort,
    resources: {
      app: project + "-app",
      proxy: project + "-proxy",
      network: project + "-only",
      ingress: project + "-ingress",
      volume: project + "-events",
    },
    files: {
      provision: "/data/private/provision.env",
      deliveries: "/data/private/destinations.env",
      ingest: "/data/private/ingest.env",
      key: "preview.key",
      certificate: "preview.crt",
      projects: "projects.json",
    },
  };
}

const fields = [
  "repository",
  "runId",
  "commit",
  "tree",
  "revision",
  "platform",
  "imageId",
  "proxyImageId",
  "sourceSha256",
  "launcherSha256",
  "imageArchiveSha256",
  "proxyArchiveSha256",
  "proxyScan",
  "packaging",
  "smoke",
  "scan",
];
export function validatePreview(manifest, expected) {
  check(
    onlyKeys(manifest, fields) && onlyKeys(expected, [...fields, "approval"]),
    "Invalid preview record",
  );
  const approval = expected.approval;
  check(
    onlyKeys(approval, [
      "kind",
      "reference",
      "commit",
      "tree",
      "owner",
      "context",
      "engineId",
      "target",
    ]),
    "Missing review",
  );
  check(
    fields.every(
      (f) => typeof manifest[f] === "string" && manifest[f] === expected[f],
    ),
    "Manifest differs from approved build",
  );
  check(
    manifest.repository === "pbuchman/sentrybox" &&
      manifest.platform === "linux/amd64" &&
      unit.test(manifest.commit) &&
      unit.test(manifest.tree) &&
      manifest.revision === manifest.commit &&
      /^sha256:[0-9a-f]{64}$/u.test(manifest.imageId) &&
      /^sha256:[0-9a-f]{64}$/u.test(manifest.proxyImageId) &&
      manifest.imageId !== manifest.proxyImageId,
    "Invalid source or image identity",
  );
  check(
    [
      manifest.sourceSha256,
      manifest.launcherSha256,
      manifest.imageArchiveSha256,
      manifest.proxyArchiveSha256,
    ].every((d) => digest.test(d)),
    "Invalid build checksum",
  );
  check(
    [
      manifest.packaging,
      manifest.smoke,
      manifest.scan,
      manifest.proxyScan,
    ].every((value) => value === "pass"),
    "Failed or missing build checks",
  );
  check(
    ["reference", "context", "owner", "engineId"].every(
      (key) => typeof approval[key] === "string",
    ) &&
      approval.commit === manifest.commit &&
      approval.tree === manifest.tree &&
      (approval.kind === "independent" ||
        approval.kind === "local-rehearsal") &&
      (approval.kind === "independent"
        ? /^review-[a-zA-Z0-9._-]{1,100}$/u.test(approval.reference)
        : approval.reference === "local"),
    "Unreviewed or stale candidate",
  );
  check(
    /^[0-9a-f]{32}$/u.test(approval.owner) &&
      /^[a-zA-Z0-9_][a-zA-Z0-9_.-]{0,62}$/u.test(approval.context) &&
      /^[A-Za-z0-9:-]{16,100}$/u.test(approval.engineId),
    "Invalid runtime identity",
  );
  check(
    approval.target?.runId === manifest.runId &&
      equal(approval.target, previewTarget(approval.target)),
    "Invalid preview ownership or target",
  );
}
function validateRecord(record) {
  check(
    onlyKeys(record, ["version", "manifest", "expected", "target"]) &&
      record.version === 1,
    "Invalid preview ownership record",
  );
  validatePreview(record.manifest, record.expected);
  check(
    equal(record.target, record.expected.approval.target),
    "Target differs from approval",
  );
}
async function fileInfo(file, privateFile = false) {
  const meta = await lstat(file);
  check(
    meta.isFile() &&
      meta.nlink === 1 &&
      (!privateFile ||
        (meta.uid === process.getuid() && (meta.mode & 0o7777) === 0o600)),
    "Invalid file ownership or permissions",
  );
  return meta;
}
function freezeRecord(object) {
  if (typeof object === "object" && object !== null) {
    for (const value of Object.values(object)) freezeRecord(value);
    Object.freeze(object);
  }
  return object;
}
export async function readPreviewRecord(path) {
  check(
    typeof path === "string" && path.length > 0 && resolve(path) === path,
    "An absolute preview record is required",
  );
  const parent = dirname(path);
  const dir = await lstat(parent);
  check(
    dir.isDirectory() &&
      dir.uid === process.getuid() &&
      (dir.mode & 0o7777) === 0o700,
    "Record directory must be private",
  );
  const info = await fileInfo(path, true);
  check(info.size <= 16384, "Oversize preview record");
  const fd = await open(path, constants.O_RDONLY | constants.O_NOFOLLOW);
  try {
    const opened = await fd.stat();
    check(opened.ino === info.ino && opened.dev === info.dev, "Record changed");
    let record;
    try {
      record = JSON.parse(await fd.readFile("utf8"));
    } catch {
      throw new PreviewError("Invalid preview record");
    }
    validateRecord(record);
    directoryOf.set(record, { dir: await realpath(parent), path });
    return freezeRecord(record);
  } finally {
    await fd.close();
  }
}

// Hash the complete launch surface with unambiguous names and lengths.
export async function launcherDigest(dir = root) {
  const hash = createHash("sha256");
  for (const filename of ["preview.mjs", "compose.yaml", "Caddyfile"]) {
    const file = join(dir, filename);
    await fileInfo(file);
    const bytes = await readFile(file);
    hash.update(filename + "\0" + bytes.length + "\0").update(bytes);
  }
  return hash.digest("hex");
}
async function checksum(file) {
  await fileInfo(file, true);
  const hash = createHash("sha256");
  for await (const chunk of createReadStream(file, {
    flags: constants.O_RDONLY | constants.O_NOFOLLOW,
  }))
    hash.update(chunk);
  return hash.digest("hex");
}

function verifyIdentity(record, actual) {
  const {
    manifest: m,
    expected: { approval: a },
  } = record;
  for (const key of [
    "imageArchiveSha256",
    "proxyArchiveSha256",
    "sourceSha256",
    "launcherSha256",
  ])
    check(actual[key] === m[key], "Artifact checksum mismatch");
  check(
    actual.imageId === m.imageId &&
      actual.proxyImageId === m.proxyImageId &&
      actual.revision === m.commit &&
      actual.tree === m.tree &&
      actual.platform === m.platform,
    "Loaded image identity mismatch",
  );
  check(
    actual.engineId === a.engineId &&
      actual.isolated === true &&
      (a.kind === "local-rehearsal"
        ? actual.local === true
        : actual.rootless === true),
    "Unapproved runtime or isolation unavailable",
  );
}
async function owned(record, runtime) {
  const items = await runtime.inspect();
  const { resources } = record.target;
  check(
    items.length === new Set(items.map((item) => item.kind)).size,
    "Duplicate resource ownership",
  );
  for (const item of items) {
    check(
      kindOrder.includes(item.kind) &&
        item.name === resources[item.kind] &&
        item.id &&
        item.runId === record.manifest.runId &&
        item.owner === record.expected.approval.owner &&
        item.commit === record.manifest.commit &&
        item.tree === record.manifest.tree &&
        (item.kind !== "app" || item.imageId === record.manifest.imageId) &&
        (item.kind !== "proxy" ||
          item.imageId === record.manifest.proxyImageId),
      "Resource ownership or image mismatch",
    );
  }
  return items;
}
async function cleanup(record, runtime) {
  const original = await owned(record, runtime);
  for (const kind of kindOrder) {
    const expected = original.find((item) => item.kind === kind);
    if (!expected) continue;
    const item = (await owned(record, runtime)).find(
      (candidate) => candidate.kind === kind,
    );
    if (!item) continue;
    check(item.id === expected.id, "Resource ownership changed during removal");
    await runtime.remove(item);
  }
  check(
    (await owned(record, runtime)).length === 0,
    "Partial cleanup, inspect the run",
  );
  await runtime.dispose?.();
}
const routes = {
  ready: true,
  privateUi: 200,
  operator: 200,
  publicOperator: 404,
  publicUi: 404,
  publicIngest: 204,
};
function state(record, items, probe = null) {
  const { runId, commit, tree, imageId } = record.manifest;
  return {
    runId,
    commit,
    tree,
    imageId,
    mode: record.expected.approval.kind,
    ownedResources: Object.fromEntries(
      items.map((item) => [item.kind, item.name]),
    ),
    verifiedRoutes: probe,
    ready: probe?.ready === true,
  };
}
async function ready(record, runtime, items) {
  check(
    items.length === kindOrder.length,
    "Partial preview, inspect and stop before a new run",
  );
  check(
    items.every((item) => item.running),
    "Preview is not ready",
  );
  const { catalogue, ...probe } = await runtime.probe();
  check(equal(probe, routes), "Readiness or route isolation failed");
  // A running service can still be between provisioning and the final fixture transaction.
  const required = [
    ...syntheticProjects(record.target).projects,
    { id: 6, slug: "disabled", name: "Disabled project", enabled: false },
  ];
  check(
    catalogue?.canCreate === true &&
      Array.isArray(catalogue.items) &&
      required.every((project) =>
        catalogue.items.some(
          (row) =>
            row.id === String(project.id) &&
            row.slug === project.slug &&
            row.name === project.name &&
            row.enabled === project.enabled,
        ),
      ),
    "Synthetic catalogue or provisioning unavailable",
  );
  const delivery = await runtime.delivery(items);
  const expected = record.target.profile === "receiver" ? 1 : 0;
  check(
    delivery.active === expected && delivery.internal === expected,
    "Synthetic delivery profile is incomplete",
  );
  const current = await owned(record, runtime);
  check(
    current.length === items.length &&
      items.every((i) =>
        current.some((c) => c.id === i.id && c.kind === i.kind && c.running),
      ),
    "Preview changed during readiness",
  );
  return state(record, current, routes);
}
async function lifecycle(command, record, runtime) {
  verifyIdentity(record, await runtime.verify());
  const existing = await owned(record, runtime);
  if (command === "stop") {
    await cleanup(record, runtime);
    return state(record, []);
  }
  if (existing.length) return ready(record, runtime, existing);
  if (command === "status") return state(record, []);
  await runtime.checkPorts();
  if (command === "verify") return state(record, []);
  try {
    await runtime.launch();
  } catch (error) {
    // A start reply can be lost after both processes become ready.
    const found = await owned(record, runtime);
    if (
      found.length === kindOrder.length &&
      found.every((item) => item.running)
    ) {
      try {
        return await ready(record, runtime, found);
      } catch {
        /* clean up this launch below */
      }
    }
    await cleanup(record, runtime);
    throw error;
  }
  try {
    return await ready(record, runtime, await owned(record, runtime));
  } catch (error) {
    await cleanup(record, runtime);
    throw error;
  }
}

export async function runPreview(command, record, runtime) {
  check(
    ["verify", "start", "status", "stop"].includes(command),
    "Unknown preview command",
  );
  validateRecord(record);
  if (runtime) return lifecycle(command, record, runtime);
  return withRuntime(record, (rt) => lifecycle(command, record, rt));
}
async function withRuntime(record, operation) {
  const source = directoryOf.get(record);
  check(
    source && equal(record, await readPreviewRecord(source.path)),
    "Preview record ownership changed",
  );
  const lockPath = join(source.dir, "preview.lock");
  let lock;
  try {
    lock = await open(lockPath, "wx", 0o600);
  } catch {
    throw new PreviewError(
      "Busy preview record, inspect the running operator first",
    );
  }
  try {
    await lock.writeFile(String(process.pid) + "\n");
    return await operation(dockerRuntime(record, source.dir));
  } finally {
    const before = await lock.stat();
    await lock.close();
    const after = await lstat(lockPath);
    if (before.ino === after.ino && before.dev === after.dev)
      await unlink(lockPath);
  }
}
export function composeEnvironment(record, dir) {
  validateRecord(record);
  const {
    manifest: m,
    expected: { approval: a },
    target: t,
  } = record;
  return {
    SB_RUN: m.runId,
    SB_OWNER: a.owner,
    SB_REVISION: m.commit,
    SB_TREE: m.tree,
    SB_IMAGE: m.imageId,
    SB_PROXY_IMAGE: m.proxyImageId,
    SB_PROJECT: t.project,
    SB_ROOT: dir,
    SB_PROFILE: t.profile,
    SB_OPERATOR_NAME: new URL(t.privateOrigin).hostname,
    SB_INGEST_NAME: new URL(t.ingestOrigin).hostname,
    SB_OPERATOR_PORT: String(t.privatePort),
    SB_INGEST_PORT: String(t.ingestPort),
    SB_RECEIVER_REF: t.profile === "receiver" ? "SYNTHETIC_RECEIVER" : "",
  };
}
export function syntheticProjects(target) {
  const names = [
    ["shop-api", "P".repeat(30)],
    ["billing", "P".repeat(95)],
    ["done", "Resolved examples"],
    ["empty", "Empty project"],
  ];
  if (target.profile === "receiver")
    names.push(["receiver", "Isolated receiver"]);
  const projects = names.map(([slug, name], i) => ({
    id: i + 1,
    slug,
    name,
    enabled: true,
  }));
  return {
    version: 2,
    publicBaseUrl: target.ingestOrigin,
    projects,
    ingestKeys: projects.flatMap((p) =>
      ["staging", "production"].map((environment) => ({
        id: p.slug + "-" + environment,
        projectId: p.id,
        environment,
        allowedOrigins: [],
      })),
    ),
  };
}
function execute(name, args, { input, env, absent = false, reason } = {}) {
  const result = spawnSync(name, args, {
    env: env ?? { PATH: process.env.PATH, HOME: process.env.HOME },
    encoding: "utf8",
    input,
    stdio: [input === undefined ? "ignore" : "pipe", "pipe", "pipe"],
    timeout: 60000,
    maxBuffer: 4 * 1024 * 1024,
  });
  if (result.status !== 0) {
    if (
      absent &&
      result.status === 1 &&
      /(?:No such (?:object|container|volume|network)|network [\w-]+ not found)/iu.test(
        result.stderr,
      )
    )
      return null;
    throw new PreviewError(reason ?? "Local runtime command failed");
  }
  return result.stdout.trim();
}
async function checkPort(port) {
  return new Promise((ok, fail) => {
    const socket = createServer();
    socket.once("error", () =>
      fail(new PreviewError("Port collision or loopback unavailable")),
    );
    socket.listen({ host: "127.0.0.1", port, exclusive: true }, () =>
      socket.close(ok),
    );
  });
}
function previewNames(t) {
  return [
    new URL(t.privateOrigin).hostname,
    new URL(t.ingestOrigin).hostname,
    "receiver.invalid",
  ];
}
export function previewClock(t, boot) {
  check(
    boot?.runId === t.runId &&
      typeof boot.clock === "string" &&
      Number.isFinite(Date.parse(boot.clock)) &&
      new Date(boot.clock).toISOString() === boot.clock,
    "Invalid preview clock",
  );
  return boot.clock;
}
async function rememberFiles(t, dir) {
  const entries = {};
  for (const name of [t.files.key, t.files.certificate, t.files.projects]) {
    const info = await fileInfo(join(dir, name), name === t.files.key);
    entries[name] = [info.dev, info.ino];
  }
  await writeFile(
    join(dir, "boot.json"),
    JSON.stringify({
      runId: t.runId,
      clock: new Date().toISOString(),
      entries,
    }),
    { mode: 0o600, flag: "wx" },
  );
}
async function disposeFiles(t, dir) {
  const marker = join(dir, "boot.json");
  try {
    await fileInfo(marker, true);
  } catch (error) {
    if (error.code === "ENOENT") return;
    throw error;
  }
  const boot = JSON.parse(await readFile(marker, "utf8"));
  check(boot.runId === t.runId, "Wrong run file ownership");
  for (const name of [t.files.key, t.files.certificate, t.files.projects]) {
    const file = join(dir, name);
    try {
      const info = await fileInfo(file, name === t.files.key);
      check(
        info.uid === process.getuid() &&
          equal(boot.entries[name], [info.dev, info.ino]),
        "Changed boot file ownership",
      );
      await unlink(file);
    } catch (error) {
      if (error.code !== "ENOENT") throw error;
    }
  }
  // Keep the owner-only marker. A stopped run must never silently create a new store.
}
export async function initializePreviewFiles(
  t,
  dir,
  issueCertificate = execute,
) {
  check(equal(t, previewTarget(t)), "Invalid preview target");
  const directory = await lstat(dir);
  check(
    directory.isDirectory() &&
      directory.uid === process.getuid() &&
      (directory.mode & 0o7777) === 0o700,
    "Private run directory required",
  );
  const cert = join(dir, t.files.certificate);
  const key = join(dir, t.files.key);
  const config = join(dir, t.files.projects);
  for (const file of [cert, key, config, join(dir, "boot.json")]) {
    try {
      await lstat(file);
      throw new PreviewError("Existing boot files, use a fresh run directory");
    } catch (e) {
      if (e.code !== "ENOENT") throw e;
    }
  }
  await writeFile(config, JSON.stringify(syntheticProjects(t)) + "\n", {
    flag: "wx",
    mode: 0o600,
  });
  // Record the inodes before OpenSSL can write private material.
  for (const file of [key, cert])
    await writeFile(file, "", { flag: "wx", mode: 0o600 });
  await rememberFiles(t, dir);
  try {
    await issueCertificate(
      "openssl",
      [
        "req",
        "-x509",
        "-newkey",
        "rsa:2048",
        "-nodes",
        "-days",
        "3",
        "-subj",
        "/CN=" + previewNames(t)[0],
        "-addext",
        "subjectAltName=" +
          previewNames(t)
            .map((name) => "DNS:" + name)
            .join(","),
        "-keyout",
        key,
        "-out",
        cert,
      ],
      { reason: "Could not prepare private preview TLS" },
    );
    await chmod(key, 0o600);
    // Public certificate and the non-secret project schema are read-only mounts.
    await chmod(cert, 0o644);
    await chmod(config, 0o644);
    await verifyFiles(t, dir);
  } catch (error) {
    await disposeFiles(t, dir);
    throw error;
  }
}
async function verifyFiles(t, dir) {
  const cert = join(dir, t.files.certificate),
    key = join(dir, t.files.key),
    config = join(dir, t.files.projects);
  await fileInfo(key, true);
  for (const file of [cert, config]) {
    const meta = await fileInfo(file);
    check(
      meta.uid === process.getuid() && (meta.mode & 0o022) === 0,
      "Untrusted synthetic config",
    );
  }
  check(
    (await readFile(config, "utf8")) ===
      JSON.stringify(syntheticProjects(t)) + "\n",
    "Changed synthetic config",
  );
  const ca = await readFile(cert);
  const x509 = new X509Certificate(ca);
  check(
    previewNames(t).every((name) => x509.checkHost(name) === name) &&
      x509.checkPrivateKey(createPrivateKey(await readFile(key))),
    "Untrusted preview certificate",
  );
  return ca;
}
function loopback(
  origin,
  ca,
  path,
  { method = "GET", body, headers = {} } = {},
) {
  const url = new URL(origin);
  check(
    /^(operator|ingest)-[a-f0-9]{24}\.localhost$/u.test(url.hostname) &&
      url.protocol === "https:" &&
      path.startsWith("/") &&
      !path.startsWith("//") &&
      !/[\r\n]/u.test(path),
    "Invalid preview route",
  );
  return new Promise((ok, fail) => {
    const error = () =>
      fail(new PreviewError("Preview TLS request unavailable"));
    const req = httpsRequest(
      {
        host: "127.0.0.1",
        port: url.port,
        servername: url.hostname,
        ca,
        method,
        path,
        rejectUnauthorized: true,
        agent: false,
        headers: { ...headers, host: url.host },
        timeout: 8000,
      },
      (response) => {
        const chunks = [];
        let size = 0;
        response.on("data", (chunk) => {
          size += chunk.length;
          if (size > 32 * 1024 * 1024) {
            response.destroy();
            error();
            return;
          }
          chunks.push(chunk);
        });
        response.once("end", () =>
          ok({
            status: response.statusCode,
            body: Buffer.concat(chunks),
            headers: response.headers,
          }),
        );
        response.once("error", error);
      },
    );
    req.once("timeout", () => req.destroy());
    req.once("error", error);
    req.end(body);
  });
}
async function waitForService(t, ca) {
  for (let attempt = 0; attempt < 50; attempt++) {
    try {
      const response = await loopback(t.privateOrigin, ca, "/health/ready");
      if (
        response.status === 200 &&
        JSON.parse(response.body).status === "ready"
      )
        return;
    } catch {
      /* A socket does not prove application readiness. */
    }
    await sleep(500);
  }
  throw new PreviewError("Preview readiness failed");
}
function readIngestKeys(raw, target) {
  const keys = new Map();
  for (const line of raw.split("\n").slice(1)) {
    const index = line.indexOf("=");
    const id = line.slice(0, index);
    const dsn = new URL(line.slice(index + 1));
    check(
      index > 0 &&
        dsn.origin === target.ingestOrigin &&
        /^[0-9a-f]{32}$/u.test(dsn.username) &&
        !keys.has(id),
      "Invalid synthetic ingestion receipt",
    );
    keys.set(id, {
      key: dsn.username,
      projectId: Number(dsn.pathname.slice(1)),
    });
  }
  const expected = syntheticProjects(target).ingestKeys;
  check(
    keys.size === expected.length &&
      expected.every((item) => keys.get(item.id)?.projectId === item.projectId),
    "Wrong synthetic ingestion bindings",
  );
  return keys;
}
export function matchesBind(actual, expected, desktop) {
  return (
    typeof expected === "string" &&
    (actual === expected || (desktop && actual === "/host_mnt" + expected))
  );
}

function dockerRuntime(record, dir) {
  const {
    expected: { approval: a },
    manifest: m,
    target: t,
  } = record;
  const env = {
    PATH: process.env.PATH,
    HOME: process.env.HOME,
    ...composeEnvironment(record, dir),
  };
  const docker = (args, options = {}) =>
    execute("docker", ["--context", a.context, ...args], { ...options, env });
  const compose = (args, reason) =>
    docker(
      [
        "compose",
        "--env-file",
        "/dev/null",
        "-p",
        t.project,
        "-f",
        join(root, "compose.yaml"),
        ...args,
      ],
      { reason },
    );
  const inspect = (type, id, format, absent = false) => {
    const data = docker([type, "inspect", "--format", format, id], {
      absent,
      reason: "Could not inspect preview " + type,
    });
    return data === null ? null : JSON.parse(data);
  };
  const image = (id) =>
    inspect(
      "image",
      id,
      "[{{json .Id}},{{json .Os}},{{json .Architecture}},{{json .Config.User}},{{json .Config.Labels}}]",
    );
  let proxyImage,
    local = false;
  async function verify() {
    check(
      process.getuid() > 0 && process.getgid() > 0,
      "Unprivileged operator required",
    );
    const socket = docker([
      "context",
      "inspect",
      a.context,
      "--format",
      "{{.Endpoints.docker.Host}}",
    ]);
    check(
      socket.startsWith("unix:///"),
      "Local isolated Docker socket required",
    );
    const info = JSON.parse(
      docker([
        "info",
        "--format",
        "[{{json .ID}},{{json .OperatingSystem}},{{json .SecurityOptions}},{{json .OSType}}]",
      ]),
    );
    const [engineId, system, security, os] = info;
    local =
      process.platform === "darwin" &&
      system === "Docker Desktop" &&
      a.context === "desktop-linux";
    const rootless = security.some((option) =>
      option.includes("name=rootless"),
    );
    check(
      engineId === a.engineId &&
        os === "linux" &&
        (a.kind === "local-rehearsal" ? local : rootless),
      "Unapproved runtime or isolation unavailable",
    );
    const [
      sourceSha256,
      launcherSha256,
      imageArchiveSha256,
      proxyArchiveSha256,
    ] = await Promise.all([
      checksum(join(dir, "source.tar")),
      launcherDigest(),
      checksum(join(dir, "image.tar")),
      checksum(join(dir, "proxy.tar")),
    ]);
    const [imageId, platform, arch, user, labels] = image(m.imageId);
    check(
      user === "1000:1000" &&
        labels?.["org.opencontainers.image.source"] ===
          "https://github.com/pbuchman/sentrybox",
      "Unexpected image origin or user",
    );
    const [id, proxyOs, proxyArch, proxyUser, proxyLabels] = image(
      m.proxyImageId,
    );
    check(
      id === m.proxyImageId &&
        proxyOs === "linux" &&
        proxyArch === "amd64" &&
        proxyUser === "1000:1000" &&
        proxyLabels?.["org.sentrybox.preview.upstream"] === caddy,
      "Missing pinned proxy image",
    );
    proxyImage = id;
    const configuration = JSON.parse(
      compose(
        ["config", "--format", "json"],
        "Invalid preview Compose configuration",
      ),
    );
    const { app, proxy } = configuration.services;
    check(
      configuration.name === t.project &&
        Object.keys(configuration.services).length === 2 &&
        app.image === m.imageId &&
        app.platform === "linux/amd64" &&
        proxy.image === proxyImage &&
        proxy.platform === "linux/amd64" &&
        configuration.networks.only.internal === true &&
        Object.keys(app.networks).join() === "only" &&
        !app.ports &&
        proxy.ports.length === 2 &&
        proxy.ports.every((p) => p.host_ip === "127.0.0.1") &&
        [app, proxy].every(
          (s) =>
            s.pull_policy === "never" &&
            s.user === "1000:1000" &&
            s.read_only &&
            !s.privileged &&
            s.cap_drop.includes("ALL") &&
            s.security_opt.includes("no-new-privileges:true") &&
            s.volumes.every((v) =>
              v.type === "volume"
                ? v.source === "events" && v.target === "/data"
                : v.type === "bind" && v.read_only,
            ),
        ),
      "Effective runtime isolation mismatch",
    );
    return {
      engineId,
      isolated: true,
      rootless,
      local,
      imageId,
      proxyImageId: proxyImage,
      platform: platform + "/" + arch,
      revision: labels["org.opencontainers.image.revision"],
      tree: labels["org.sentrybox.tree"],
      sourceSha256,
      launcherSha256,
      imageArchiveSha256,
      proxyArchiveSha256,
    };
  }
  const resource = (kind, name, id, labels, extra = {}) => ({
    kind,
    name,
    id,
    owner: labels?.["org.sentrybox.preview.owner"],
    runId: labels?.["org.sentrybox.preview.run"],
    commit: labels?.["org.sentrybox.preview.commit"],
    tree: labels?.["org.sentrybox.preview.tree"],
    running: true,
    ...extra,
  });
  function inspectContainer(kind, name) {
    // Query individual non-secret fields. Never print the environment, logs or a full inspect.
    const fields = [
      ".Id",
      ".Name",
      ".Config.Labels",
      ".Image",
      ".State.Running",
      ".Config.User",
      ".HostConfig.Privileged",
      ".HostConfig.ReadonlyRootfs",
      ".HostConfig.CapDrop",
      ".HostConfig.SecurityOpt",
      ".HostConfig.PortBindings",
      ".HostConfig.NetworkMode",
      ".Mounts",
      ".NetworkSettings.Networks",
      ".HostConfig.Binds",
      ".HostConfig.PidMode",
      ".HostConfig.Devices",
      ".HostConfig.CapAdd",
      ".HostConfig.LogConfig.Type",
    ];
    const values = inspect(
      "container",
      name,
      "[" + fields.map((key) => "{{json " + key + "}}").join(",") + "]",
      true,
    );
    if (!values) return null;
    const [
      id,
      fullName,
      labels,
      identity,
      running,
      user,
      privileged,
      readonly,
      capDrop,
      security,
      ports,
      networkMode,
      mounts,
      networks,
      binds,
      pidMode,
      devices,
      capAdd,
      logging,
    ] = values;
    const app = kind === "app";
    check(
      fullName === "/" + name &&
        labels?.["org.sentrybox.preview.owner"] === a.owner,
      "Foreign container ownership",
    );
    check(
      identity === (app ? m.imageId : proxyImage),
      "Unexpected running image",
    );
    check(
      user === "1000:1000" &&
        !privileged &&
        readonly &&
        capDrop?.includes("ALL") &&
        security?.includes("no-new-privileges:true") &&
        !pidMode &&
        !devices?.length &&
        !capAdd?.length &&
        logging === "none",
      "Container isolation mismatch",
    );
    const expectedMounts = app
      ? {
          "/run/config/projects.json": join(dir, "projects.json"),
          "/run/config/preview.crt": join(dir, "preview.crt"),
        }
      : {
          "/etc/caddy/Caddyfile": join(root, "Caddyfile"),
          "/run/config/preview.crt": join(dir, "preview.crt"),
        };
    check(
      mounts.length === (app ? 3 : 2) &&
        mounts.every((v) =>
          v.Type === "volume"
            ? app && v.Destination === "/data" && v.Name === t.resources.volume
            : v.Type === "bind" &&
              v.RW === false &&
              matchesBind(v.Source, expectedMounts[v.Destination], local),
        ) &&
        !binds?.some((v) => v.includes("docker.sock")),
      "Unexpected container mount",
    );
    const expectedNetworks = app
      ? [t.resources.network]
      : [t.resources.network, t.resources.ingress].sort();
    check(
      expectedNetworks.includes(networkMode) &&
        (!running || equal(Object.keys(networks).sort(), expectedNetworks)),
      "Container network mismatch",
    );
    const endpoints = { "8443/tcp": t.ingestPort, "8444/tcp": t.privatePort };
    check(
      Object.keys(ports ?? {}).length === (app ? 0 : 2) &&
        Object.entries(ports ?? {}).every(
          ([key, p]) =>
            p.length === 1 &&
            p[0].HostIp === "127.0.0.1" &&
            Number(p[0].HostPort) === endpoints[key],
        ),
      "Unexpected port binding",
    );
    return resource(kind, name, id, labels, {
      running,
      imageId: identity,
    });
  }
  function inspectResources() {
    const items = [];
    const containers = new Set();
    for (const kind of ["app", "proxy"]) {
      const entry = inspectContainer(kind, t.resources[kind]);
      if (entry) {
        items.push(entry);
        containers.add(entry.id);
      }
    }
    for (const kind of ["network", "ingress"]) {
      const data = inspect(
        "network",
        t.resources[kind],
        "[{{json .Id}},{{json .Name}},{{json .Labels}},{{json .Driver}},{{json .Internal}},{{json .Containers}},{{json .Options}}]",
        true,
      );
      if (!data) continue;
      const [id, name, labels, driver, internal, peers, options] = data;
      check(
        driver === "bridge" &&
          internal === (kind === "network") &&
          Object.keys(peers ?? {}).every((peer) => containers.has(peer)),
        "Network ownership or isolation mismatch",
      );
      if (kind === "ingress")
        check(
          options["com.docker.network.bridge.enable_ip_masquerade"] ===
            "false" &&
            options["com.docker.network.bridge.enable_icc"] === "false" &&
            options["com.docker.network.bridge.host_binding_ipv4"] ===
              "127.0.0.1",
          "Ingress isolation mismatch",
        );
      items.push(resource(kind, name, id, labels));
    }
    const v = inspect(
      "volume",
      t.resources.volume,
      "[{{json .Name}},{{json .Labels}},{{json .Driver}},{{json .Options}},{{json .CreatedAt}}]",
      true,
    );
    if (v) {
      const [name, labels, driver, options, created] = v;
      check(
        driver === "local" && Object.keys(options ?? {}).length === 0,
        "Volume ownership or isolation mismatch",
      );
      const users = docker([
        "container",
        "ls",
        "--all",
        "--no-trunc",
        "--filter",
        "volume=" + name,
        "--format",
        "{{.ID}}",
      ]);
      check(
        users === "" || users.split("\n").every((c) => containers.has(c)),
        "Foreign volume ownership",
      );
      items.push(resource("volume", name, name + "@" + created, labels));
    }
    return items;
  }
  const appId = (items) => items.find((row) => row.kind === "app")?.id;
  function readProtected(id, file) {
    check(
      [t.files.ingest, t.files.provision].includes(file),
      "Unsupported credential reference",
    );
    return docker(
      [
        "exec",
        id,
        "node",
        "-e",
        'const fs=require("node:fs");const path=process.argv[1];const info=fs.lstatSync(path);if(!info.isFile()||info.uid!==process.getuid()||(info.mode&4095)!==384||info.nlink!==1||info.size>32768)process.exit(1);process.stdout.write(fs.readFileSync(path));',
        file,
      ],
      { reason: "Disposable credentials unavailable" },
    );
  }
  async function launch() {
    await initializePreviewFiles(t, dir);
    check(
      (await owned(record, rt)).length === 0,
      "Resources changed before creation",
    );
    compose(
      ["create", "--no-build", "--no-recreate", "--pull", "never"],
      "Could not create isolated containers",
    );
    const checked = await owned(record, rt);
    check(checked.length === kindOrder.length, "Partial creation");
    const app = appId(checked),
      proxy = checked.find((row) => row.kind === "proxy").id;
    docker(["container", "start", app, proxy], {
      reason: "Could not start private services",
    });
    await owned(record, rt);
    const ca = await verifyFiles(t, dir);
    // Feed the private key through a pipe into the unprivileged proxy's tmpfs.
    docker(
      [
        "exec",
        "-i",
        proxy,
        "sh",
        "-ec",
        "umask 077; test ! -e /tmp/preview.key; cat > /tmp/input.key; mv /tmp/input.key /tmp/preview.key",
      ],
      {
        input: await readFile(join(dir, t.files.key)),
        reason: "Cannot initialize proxy TLS",
      },
    );
    await waitForService(t, ca);
    const before = await loopback(t.privateOrigin, ca, "/api/projects");
    check(
      before.status === 200 && JSON.parse(before.body).items.length === 0,
      "Expected a fresh synthetic volume",
    );
    const config = join(dir, t.files.projects);
    const sha = createHash("sha256")
      .update(await readFile(config))
      .digest("hex");
    docker(
      [
        "exec",
        app,
        "sh",
        "-ec",
        "umask 077; test ! -e /data/private/ingest.env; node scripts/admin/generate-project-config.mjs --database /data/sqlite/error-hub.sqlite --config /run/config/projects.json > /data/private/ingest.tmp; mv /data/private/ingest.tmp /data/private/ingest.env",
      ],
      { reason: "Synthetic project initialization failed" },
    );
    docker(
      [
        "exec",
        app,
        "node",
        "scripts/admin/project-provision-control.mjs",
        "init",
        "--database",
        "/data/sqlite/error-hub.sqlite",
        "--config",
        "/run/config/projects.json",
        "--mounted-sha256",
        sha,
      ],
      { reason: "Synthetic provisioning control failed" },
    );
    // Configure only the disposable test project. No real endpoint is accepted.
    const initFixture = [
      'import {openDatabase} from "./dist/src/storage/database.js";',
      'import {ProjectRepository} from "./dist/src/storage/project-repository.js";',
      "const db=openDatabase(process.env.ERROR_HUB_DATABASE_PATH);",
      "const projects=new ProjectRepository(db);",
      "const now=new Date().toISOString();",
      "db.transaction(()=>{",
      'projects.create({id:6,slug:"disabled",name:"Disabled project",enabled:false,createdAt:now});',
      ...(t.profile === "receiver"
        ? [
            'projects.enableWebhookDestination({projectId:5,environment:"staging",targetUrl:"https://receiver.invalid:9443/api/code/webhooks/sentry",secretRef:"SYNTHETIC_RECEIVER",enabledAt:now,secrets:{references:()=>["SYNTHETIC_RECEIVER"]}});',
          ]
        : []),
      "}).immediate();",
      "db.close();",
    ].join("\n");
    docker(["exec", "-i", app, "node", "--input-type=module"], {
      input: initFixture,
      reason: "Synthetic catalogue initialization failed",
    });
  }

  function delivery(items) {
    // Inspect only aggregate state inside the owned app, without sending a delivery.
    const query = `SELECT COUNT(*) AS active,
        COUNT(CASE WHEN project_id = 5 AND environment = 'staging'
          AND webhook_mode = 'live' AND enabled_at IS NOT NULL
          AND webhook_target_url = 'https://receiver.invalid:9443/api/code/webhooks/sentry'
          AND webhook_secret_ref = 'SYNTHETIC_RECEIVER' THEN 1 END) AS internal
      FROM project_ingest_keys WHERE webhook_mode <> 'disabled'`;
    const input = [
      'import Database from "better-sqlite3";',
      "const db=new Database(process.env.ERROR_HUB_DATABASE_PATH,{readonly:true,fileMustExist:true});",
      `const counts=db.prepare(${JSON.stringify(query)}).get();`,
      "db.close();",
      "process.stdout.write(JSON.stringify(counts));",
    ].join("\n");
    return JSON.parse(
      docker(["exec", "-i", appId(items), "node", "--input-type=module"], {
        input,
        reason: "Synthetic delivery state unavailable",
      }),
    );
  }
  async function probe() {
    const items = await owned(record, rt);
    const ca = await verifyFiles(t, dir);
    await waitForService(t, ca);
    const key = readIngestKeys(
      readProtected(appId(items), t.files.ingest),
      t,
    ).get("shop-api-staging").key;
    const [ui, operator, publicOperator, publicUi, preflight, projects] =
      await Promise.all([
        loopback(t.privateOrigin, ca, "/"),
        loopback(t.privateOrigin, ca, "/api/operator/project-counts"),
        loopback(t.ingestOrigin, ca, "/api/operator/project-counts"),
        loopback(t.ingestOrigin, ca, "/"),
        loopback(t.ingestOrigin, ca, "/api/1/envelope/", {
          method: "OPTIONS",
          headers: {
            "X-Sentry-Auth": "Sentry sentry_version=7, sentry_key=" + key,
          },
        }),
        loopback(t.privateOrigin, ca, "/api/projects"),
      ]);
    check(
      ui.body.includes("SentryBox") &&
        operator.status === 200 &&
        JSON.parse(operator.body).v === 1,
      "Private UI or operator route failed",
    );
    check(projects.status === 200, "Synthetic catalogue unavailable");
    check(
      preflight.status === 204,
      "Unexpected ingestion preflight status " + preflight.status,
    );
    return {
      ready: true,
      catalogue: JSON.parse(projects.body),
      privateUi: ui.status,
      operator: operator.status,
      publicOperator: publicOperator.status,
      publicUi: publicUi.status,
      publicIngest: preflight.status,
    };
  }
  async function remove(item) {
    if (item.kind === "app" || item.kind === "proxy")
      docker(["container", "rm", "--force", item.id], {
        reason: "Partial cleanup of container",
      });
    else if (item.kind === "volume")
      docker(["volume", "rm", item.name], {
        reason: "Partial cleanup of storage",
      });
    else
      docker(["network", "rm", item.id], {
        reason: "Partial cleanup of network",
      });
  }
  async function access(fn, preview) {
    const current = await owned(record, rt);
    const id = appId(current);
    const ca = await verifyFiles(t, dir);
    const bootFile = join(dir, "boot.json");
    await fileInfo(bootFile, true);
    const clock = previewClock(t, JSON.parse(await readFile(bootFile, "utf8")));
    const keys = readIngestKeys(readProtected(id, t.files.ingest), t);
    const provision = readProtected(id, t.files.provision)
      .split("\n")
      .find((line) => line.startsWith("SENTRYBOX_PROJECT_PROVISION_TOKEN="))
      ?.split("=")[1];
    check(/^[a-f0-9]{64}$/u.test(provision), "Missing synthetic authorization");
    let active = true;
    const guard = () => check(active, "Expired preview access");
    const spki = createHash("sha256")
      .update(
        new X509Certificate(ca).publicKey.export({
          type: "spki",
          format: "der",
        }),
      )
      .digest("base64");
    try {
      return await fn(
        Object.freeze({
          preview,
          spki,
          clock,
          privateOrigin: t.privateOrigin,
          ingestOrigin: t.ingestOrigin,
          profile: t.profile,
          authorization() {
            guard();
            return provision;
          },
          operator(path, options) {
            guard();
            return loopback(t.privateOrigin, ca, path, options);
          },
          ingest(slug, environment, payload) {
            guard();
            const entry = keys.get(slug + "-" + environment);
            check(entry, "Unknown synthetic project");
            return loopback(
              t.ingestOrigin,
              ca,
              "/api/" + entry.projectId + "/envelope/",
              {
                method: "POST",
                headers: {
                  "Content-Type": "application/x-sentry-envelope",
                  "X-Sentry-Auth":
                    "Sentry sentry_version=7, sentry_key=" + entry.key,
                },
                body: payload,
              },
            );
          },
          async restart() {
            guard();
            const live = await owned(record, rt);
            check(
              live.length === kindOrder.length && appId(live) === id,
              "Preview ownership changed",
            );
            docker(["container", "restart", "--time", "20", id], {
              reason: "Isolated restart failed",
            });
            return lifecycle("status", record, rt);
          },
        }),
      );
    } finally {
      active = false;
      keys.clear();
    }
  }

  const rt = {
    access,
    dispose: () => disposeFiles(t, dir),
    verify,
    inspect: inspectResources,
    launch,
    probe,
    delivery,
    remove,
    async checkPorts() {
      for (const port of [t.privatePort, t.ingestPort]) await checkPort(port);
    },
  };
  return rt;
}

export async function withVerifiedPreview(record, operation) {
  validateRecord(record);
  return withRuntime(record, async (rt) => {
    const preview = await lifecycle("status", record, rt);
    check(preview.ready, "No verified preview ownership");
    return rt.access(operation, preview);
  });
}

async function cli(args) {
  const [command, option, path] = args;
  check(
    args.length === 3 &&
      option === "--record" &&
      ["verify", "start", "status", "stop"].includes(command),
    "Use verify, start, status or stop with --record and an absolute path",
  );
  const result = await runPreview(command, await readPreviewRecord(path));
  process.stdout.write(JSON.stringify(result) + "\n");
  if (command === "status" && !result.ready) process.exitCode = 1;
}
if (
  process.argv[1] &&
  import.meta.url === pathToFileURL(resolve(process.argv[1])).href
) {
  process.umask(0o077);
  cli(process.argv.slice(2)).catch((error) => {
    process.stderr.write(
      (error instanceof PreviewError
        ? error.message
        : "Preview unavailable. Check protected files and the approved runtime.") +
        "\n",
    );
    process.exitCode = 1;
  });
}
