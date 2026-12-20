// Run after pnpm build. All state is confined to a new temporary directory.
import assert from "node:assert/strict";
import { mkdtemp, rm, statfs } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { monitorEventLoopDelay, performance } from "node:perf_hooks";
import {
  setImmediate as yieldControl,
  setTimeout as delay,
} from "node:timers/promises";
import { createPublicApp } from "../../apps/server/dist/src/public-app.js";
import { createPrivateApp } from "../../apps/server/dist/src/private-app.js";
import { createOperationsContext } from "../../apps/server/dist/src/operations.js";
import { createPhysicalStorageSampler } from "../../apps/server/dist/src/retention/physical-storage.js";
import { DEFAULT_RETENTION_CONFIG } from "../../apps/server/dist/src/retention/storage-budget.js";
import { RetentionSweeper } from "../../apps/server/dist/src/retention/sweeper.js";
import { PhysicalSafetyMonitor } from "../../apps/server/dist/src/retention/physical-monitor.js";
import { openDatabase } from "../../apps/server/dist/src/storage/database.js";
import { migrateDatabase } from "../../apps/server/dist/src/storage/migrate.js";
import { ProjectRepository } from "../../apps/server/dist/src/storage/project-repository.js";

const directory = await mkdtemp(join(tmpdir(), "sentrybox-load-"));
const databasePath = join(directory, "load.sqlite");
const database = openDatabase(databasePath);
const now = () => new Date("2026-01-01T00:00:00Z");
const operations = createOperationsContext({
  ...DEFAULT_RETENTION_CONFIG,
  batchSize: 25,
});
const readPhysicalUsage = createPhysicalStorageSampler({
  dataDirectory: directory,
  databasePath,
  maxDirectoryEntries: 1000,
});
const monitor = new PhysicalSafetyMonitor({
  database,
  operations,
  readPhysicalUsage,
});
const sweep = new RetentionSweeper({
  database,
  operations,
  readPhysicalUsage,
  yieldControl,
  clock: now,
});
const app = createPublicApp({
  database,
  operations,
  now,
  limits: {
    sourceRateLimit: 10000,
    projectRateLimit: 10000,
    globalRateLimit: 10000,
  },
  shadowForwarder: { enqueue() {} },
  buildOutbox: () => ({
    mode: "disabled",
    deliveryId: "11111111-1111-4111-8111-111111111111",
    body: Buffer.from("{}"),
    targetUrl: null,
    secretRef: null,
    signature: null,
  }),
});
const privateApp = createPrivateApp({
  auth: { mode: "local" },
  database,
  operations,
  now,
  privateOrigin: new URL("https://load.test"),
  organizationSlug: "load",
  allowedHosts: ["load.test"],
  publicIngestHosts: ["ingest.test"],
  allowedOrigins: ["https://load.test"],
});
let id = 0;
const write = () => {
  const event_id = (++id).toString(16).padStart(32, "0");
  const event = {
    event_id,
    environment: "load",
    level: "error",
    platform: "node",
    timestamp: now().toISOString(),
    exception: {
      values: [
        {
          type: "Error",
          value: "synthetic load",
          stacktrace: {
            frames: [{ in_app: true, function: "load", module: "storage" }],
          },
        },
      ],
    },
    extra: { context: "x".repeat(4096) },
  };
  return app.inject({
    method: "POST",
    url: "/api/1/envelope/?sentry_key=load-fixture",
    headers: { "content-type": "application/x-sentry-envelope" },
    payload: [
      JSON.stringify({ event_id }),
      '{"type":"event"}',
      JSON.stringify(event),
    ].join("\n"),
  });
};
const getPage = () =>
  privateApp.inject({
    method: "GET",
    headers: { host: "load.test" },
    url: "/api/0/organizations/load/issues/1/events/?per_page=100",
  });
const rounded = (value) => Number(value.toFixed(2));
try {
  migrateDatabase(database);
  const projects = new ProjectRepository(database);
  projects.create({
    id: 1,
    slug: "load",
    name: "Load",
    enabled: true,
    createdAt: now().toISOString(),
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
  assert((await sweep.run()).success);
  for (let n = 0; n < 2000; n++) {
    if (n % 100 === 0) assert(await monitor.sample());
    assert.equal((await write()).statusCode, 200);
  }
  assert(await monitor.sample());
  const dataset = database
    .prepare(
      "SELECT COUNT(*) AS rows, SUM(payload_bytes) AS normalizedBytes, SUM(compressed_payload_bytes) AS compressedBytes FROM events",
    )
    .get();
  const disk = await statfs(directory);
  const physical = await readPhysicalUsage();
  const histogram = monitorEventLoopDelay({ resolution: 1 });
  histogram.enable();
  await delay(5);
  const statuses = {};
  const start = performance.now();
  let sweeping = true;
  let durationMs;
  const running = sweep.run().finally(() => {
    durationMs = performance.now() - start;
    sweeping = false;
  });
  do {
    const { statusCode } = await write();
    statuses[statusCode] = (statuses[statusCode] ?? 0) + 1;
    await delay(5);
  } while (sweeping);
  const run = await running;
  const sweepP99 = histogram.percentile(99) / 1e6;
  assert(await monitor.sample());
  // Force a real public write inside one physical read, then issue another at
  // the first possible opportunity after the monitor finishes.
  let samples = 0;
  let interleavedStatus;
  const overlappingMonitor = new PhysicalSafetyMonitor({
    database,
    operations,
    readPhysicalUsage: async () => {
      const reading = await readPhysicalUsage();
      if (++samples === 1) interleavedStatus = (await write()).statusCode;
      return reading;
    },
  });
  const stable = await overlappingMonitor.sample();
  const followingStatus = (await write()).statusCode;
  assert(await monitor.sample());
  assert.equal((await getPage()).json().length, 100);
  histogram.reset();
  const cpu = process.cpuUsage();
  const pagesStart = performance.now();
  const pageStatuses = {};
  for (let n = 0; n < 75; n++) {
    const [page, event] = await Promise.all([getPage(), write()]);
    assert.equal(page.json().length, 100);
    pageStatuses[event.statusCode] = (pageStatuses[event.statusCode] ?? 0) + 1;
    await yieldControl();
  }
  const consumed = process.cpuUsage(cpu);
  const elapsed = performance.now() - pagesStart;
  histogram.disable();
  console.log(
    JSON.stringify(
      {
        dataset,
        diskCapacityBytes: disk.bsize * disk.blocks,
        freeBytes: physical.freeBytes,
        sqliteBytes: physical.totalBytes,
        batchSize: 25,
        sweep: {
          success: run.success,
          failure: run.failure,
          durationMs: rounded(durationMs),
          statuses,
          offeredPerSecond: rounded(
            (Object.values(statuses).reduce((a, b) => a + b, 0) * 1000) /
              durationMs,
          ),
          eventLoopP99Ms: rounded(sweepP99),
        },
        physicalMonitor: {
          samples,
          stable,
          interleavedStatus,
          followingStatus,
        },
        pages: {
          count: 75,
          size: 100,
          statuses: pageStatuses,
          cpuMs: rounded((consumed.user + consumed.system) / 1000),
          elapsedMs: rounded(elapsed),
          eventLoopP99Ms: rounded(histogram.percentile(99) / 1e6),
        },
      },
      null,
      2,
    ),
  );
  if (process.argv.includes("--check")) {
    assert(run.success, "warm sweep did not complete");
    assert.deepEqual(
      Object.keys(statuses),
      ["200"],
      "warm sweep rejected writes",
    );
    assert.deepEqual(
      { samples, stable, interleavedStatus, followingStatus },
      {
        samples: 2,
        stable: true,
        interleavedStatus: 200,
        followingStatus: 200,
      },
    );
    assert.deepEqual(
      pageStatuses,
      { 200: 75 },
      "summary reads interrupted ingest",
    );
  }
} finally {
  await privateApp.close();
  await app.close();
  database.close();
  await rm(directory, { recursive: true, force: true });
}
