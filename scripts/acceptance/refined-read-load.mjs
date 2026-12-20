/** Compare two local builds with the same immutable synthetic inputs. */
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { mkdtemp, rm, realpath } from "node:fs/promises";
import { arch, cpus, platform, tmpdir, totalmem } from "node:os";
import { join } from "node:path";
import { pathToFileURL } from "node:url";
import { parseArgs } from "node:util";

const { values } = parseArgs({
  options: { base: { type: "string" }, candidate: { type: "string" } },
});
assert(
  values.base && values.candidate,
  "Use --base <built checkout> --candidate <built checkout>",
);
const base = await realpath(values.base),
  candidate = await realpath(values.candidate);
assert.notEqual(base, candidate, "Use separate builds");
const instant = "2026-07-30T12:00:00.000Z";
const now = () => new Date(instant);
const iterations = 30;
const sorts = [
  "last-asc",
  "first-asc",
  "first-desc",
  "events-asc",
  "events-desc",
  "severity-desc",
];
const directory = await mkdtemp(join(tmpdir(), "refined-load-"));
function distribution(ms) {
  const ordered = [...ms].sort((a, b) => a - b);
  const at = (q) =>
    Number(ordered[Math.ceil(q * ordered.length) - 1].toFixed(2));
  return { n: ordered.length, p50: at(0.5), p95: at(0.95), max: at(1) };
}

async function fixture(root, kind, groups, repeats) {
  const load = (name) =>
    import(
      pathToFileURL(join(root, "apps/server/dist/src", name + ".js")).href
    );
  const { openDatabase } = await load("storage/database");
  const { migrateDatabase } = await load("storage/migrate");
  const { ProjectRepository } = await load("storage/project-repository");
  const { createOperationsContext } = await load("operations");
  const { createPublicApp } = await load("public-app");
  const { createPrivateApp } = await load("private-app");
  const { PhysicalSafetyMonitor } = await load("retention/physical-monitor");
  const { createPhysicalStorageSampler } = await load(
    "retention/physical-storage",
  );
  const { RetentionSweeper } = await load("retention/sweeper");
  const dataDirectory = await mkdtemp(join(directory, kind + "-"));
  const filename = join(dataDirectory, "case.sqlite");
  const database = openDatabase(filename);
  const reader = openDatabase(filename);
  const operations = createOperationsContext();
  const ingest = createPublicApp({
    database,
    operations,
    now,
    limits: {
      globalRateLimit: 20000,
      sourceRateLimit: 20000,
      projectRateLimit: 20000,
    },
    shadowForwarder: {
      enqueue() {
        throw Error("Unexpected forward");
      },
    },
    buildOutbox: () => ({
      mode: "disabled",
      deliveryId: randomUUID(),
      body: Buffer.from("{}"),
      targetUrl: null,
      signature: null,
      secretRef: null,
    }),
  });
  const app = createPrivateApp({
    auth: { mode: "local" },
    database: reader,
    operations,
    now,
    privateOrigin: new URL("https://load.test"),
    organizationSlug: "load",
    allowedHosts: ["load.test"],
    allowedOrigins: ["https://load.test"],
    publicIngestHosts: ["ingest.test"],
  });
  const close = async () => {
    await Promise.all([ingest.close(), app.close()]);
    reader.close();
    database.close();
  };
  const current = kind === "candidate";
  let serial = 0,
    queries = 0;
  const prepare = reader.prepare.bind(reader);
  reader.prepare = (sql) => {
    // Count statements at the actual HTTP boundary. Reading normalized summaries must never require a blob.
    assert.doesNotMatch(sql, /payload_gzip/i);
    queries++;
    return prepare(sql);
  };
  async function append() {
    const event_id = (++serial).toString(16).padStart(32, "0");
    const event = {
      event_id,
      server_name: "worker",
      environment: "load",
      release: "v" + (serial % 7),
      level: "error",
      platform: "node",
      timestamp: instant,
      fingerprint: ["load-" + (serial % groups)],
      exception: {
        values: [
          {
            type: "TypeError",
            value: "Synthetic workload",
            stacktrace: {
              frames: [{ in_app: true, function: "run", filename: "job.ts" }],
            },
          },
        ],
      },
    };
    const r = await ingest.inject({
      method: "POST",
      url: "/api/1/envelope/?sentry_key=load-fixture",
      headers: { "content-type": "application/x-sentry-envelope" },
      payload: [
        JSON.stringify({ event_id }),
        '{"type":"event"}',
        JSON.stringify(event),
      ].join("\n"),
    });
    assert.equal(r.statusCode, 200, "Disposable ingest failed");
  }
  async function read(sort = "last-desc", limit = 50) {
    const endpoint = current ? "/api/operator/issues" : "/api/issues";
    const url =
      endpoint +
      "?project=load&status=unresolved&limit=" +
      limit +
      (current ? "&sort=" + sort : "");
    queries = 0;
    const start = performance.now();
    const r = await app.inject({
      method: "GET",
      url,
      headers: { host: "load.test" },
    });
    const elapsed = performance.now() - start;
    assert.equal(r.statusCode, 200);
    const { items, facets } = r.json();
    assert.equal(items.length, Math.min(limit, groups));
    assert(facets.service.length);
    if (current)
      assert(
        items.every(
          (row) => row.bins.length === 24 && row.bins[23] === row.matchingCount,
        ),
      );
    return { elapsed, queries, ids: items.map((row) => row.id) };
  }
  try {
    migrateDatabase(database, instant);
    const projects = new ProjectRepository(database);
    projects.create({
      id: 1,
      slug: "load",
      name: "Synthetic load",
      enabled: true,
      createdAt: instant,
    });
    projects.setIngestKey({
      projectId: 1,
      environment: "load",
      publicKey: "load-fixture",
      allowedOrigins: [],
      forwardingMode: "disabled",
      forwardingSecretRef: null,
      webhookMode: "disabled",
      webhookTargetUrl: null,
      webhookSecretRef: null,
      enabledAt: null,
    });
    const readPhysicalUsage = createPhysicalStorageSampler({
      dataDirectory,
      databasePath: filename,
      maxDirectoryEntries: 1000,
    });
    const monitor = new PhysicalSafetyMonitor({
      database,
      operations,
      readPhysicalUsage,
      now,
    });
    const sweep = new RetentionSweeper({
      database,
      operations,
      readPhysicalUsage,
      clock: now,
    });
    assert((await sweep.run()).success);
    for (let n = 0; n < groups * repeats; n++) {
      if (n % 100 === 0) assert(await monitor.sample());
      await append();
    }
    assert(await monitor.sample());
    assert.equal(
      database.prepare("SELECT COUNT(*) FROM issues").pluck().get(),
      groups,
    );
    assert.equal(
      database.prepare("SELECT COUNT(*) FROM events").pluck().get(),
      groups * repeats,
    );
    const one = await read("last-desc", 1);
    const many = await read("last-desc", 100);
    assert.equal(one.queries, many.queries);
    for (let n = 0; n < 4; n++) await read();
    return { read, close, append, queries: one.queries };
  } catch (err) {
    await close();
    throw err;
  }
}

async function compare(groups, repeats) {
  const a = await fixture(base, "base", groups, repeats);
  try {
    const b = await fixture(candidate, "candidate", groups, repeats);
    try {
      const timings = new Map([
        [a, []],
        [b, []],
      ]);
      for (let i = 0; i < iterations; i++) {
        const [first, second] = i % 2 ? [a, b] : [b, a];
        const x = await first.read(),
          y = await second.read();
        assert.deepEqual(x.ids, y.ids);
        timings.get(first).push(x.elapsed);
        timings.get(second).push(y.elapsed);
      }
      const baseline = distribution(timings.get(a)),
        operator = distribution(timings.get(b));
      const others = {};
      for (const sort of sorts) {
        const ms = [];
        for (let i = 0; i < iterations; i++)
          ms.push((await b.read(sort)).elapsed);
        others[sort] = distribution(ms);
      }
      const concurrent = {};
      for (const [name, app] of [
        ["base", a],
        ["candidate", b],
      ]) {
        const reads = [],
          writes = [];
        for (let i = 0; i < iterations; i++) {
          const start = performance.now();
          const [r] = await Promise.all([
            app.read(),
            app.append().then(() => writes.push(performance.now() - start)),
          ]);
          reads.push(r.elapsed);
        }
        concurrent[name] = {
          read: distribution(reads),
          ingest: distribution(writes),
        };
      }
      const exceeds =
        operator.p95 > baseline.p95 * 1.2 && operator.p95 - baseline.p95 > 50;
      console.log(
        JSON.stringify({
          groups,
          events: groups * repeats,
          queries: { base: a.queries, candidate: b.queries },
          baseline,
          operator,
          others,
          concurrent,
          exceeds,
        }),
      );
      if (exceeds) process.exitCode = 1;
    } finally {
      await b.close();
    }
  } finally {
    await a.close();
  }
}
try {
  console.log(
    JSON.stringify({
      platform: platform(),
      arch: arch(),
      cpu: cpus()[0].model,
      cores: cpus().length,
      memory: totalmem(),
      node: process.version,
      instant,
      units: "ms",
    }),
  );
  await compare(13, 10);
  await compare(1000, 10);
} finally {
  await rm(directory, { recursive: true, force: true });
}
