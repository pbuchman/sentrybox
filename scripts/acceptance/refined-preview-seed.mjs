import process from "node:process";
import assert from "node:assert/strict";
import { isDeepStrictEqual } from "node:util";
import { gunzipSync } from "node:zlib";
import { resolve } from "node:path";
import { URLSearchParams, pathToFileURL } from "node:url";
import {
  readPreviewRecord,
  withVerifiedPreview,
} from "../../deploy/preview/preview.mjs";

const variants = ["queue", "filtered", "history", "large", "exceptions"];
const projects = [
  { slug: "shop-api", name: "P".repeat(30), enabled: true },
  { slug: "billing", name: "P".repeat(95), enabled: true },
  { slug: "done", name: "Resolved examples", enabled: true },
  { slug: "empty", name: "Empty project", enabled: true },
  { slug: "disabled", name: "Disabled project", enabled: false },
];
export const filterValues = Object.freeze(
  [
    ["release", "rev-0"],
    ["release", "rev-1"],
    ["release", "rev-2"],
    ["environment", "staging"],
    ["service", "whatsapp-service"],
    ["service", "checkout-worker"],
    ["level", "error"],
    ["window", "30d"],
  ].map((entry) => Object.freeze(entry)),
);
const timestamp = (ms) => new Date(ms).toISOString();
const eventOrder = (a, b) =>
  b.occurredAt.localeCompare(a.occurredAt) || b.id.localeCompare(a.id);
const idFor = (variant, project, n, j) =>
  [variants.indexOf(variant) + 1, project, n, j]
    .map((i) => i.toString(16).padStart(8, "0"))
    .join("");
function message(n) {
  if (n < 6)
    return [
      "Webhook response missing",
      "Order lookup failed",
      "Invoice unavailable",
    ][Math.floor(n / 2)];
  if (n === 8) return "Discount 100%_off";
  if (n === 11 || n === 12)
    return (
      "Task " +
      n +
      " failed while preparing the configured webhook notification. The remote service returned an incomplete response during the second attempt."
    );
  return "Task " + n + " stopped";
}

export function buildSeed(now, variant) {
  if (!variants.includes(variant)) throw Error("Unknown seed variant");
  const clock = now instanceof Date ? now.toISOString() : now;
  if (
    typeof clock !== "string" ||
    !Number.isFinite(Date.parse(clock)) ||
    timestamp(Date.parse(clock)) !== clock
  )
    throw Error("Invalid seed clock");
  const anchor = Date.parse(clock);
  const groups = [];
  function add(p, n, count, status = "unresolved") {
    const project = projects[p - 1].slug;
    const type = n < 6 ? "TypeError" : "Error";
    const title = type + ": " + message(n);
    const service =
      n === 9
        ? null
        : n === 10
          ? "~v1:n"
          : n % 2
            ? "checkout-worker"
            : "whatsapp-service";
    const events = [];
    for (let j = 0; j < count; j++) {
      const environment =
        n === 0
          ? j % 3 === 1
            ? "staging"
            : "production"
          : n < 8
            ? "staging"
            : "production";
      const level =
        n === 0
          ? environment === "staging"
            ? "error"
            : "fatal"
          : n < 8
            ? "error"
            : ["warn", "error", "fatal"][n % 3];
      const release =
        n === 9
          ? null
          : n === 10
            ? "~v1:n"
            : environment === "staging"
              ? "rev-" + (n % 3)
              : "later";
      const span = n < 8 ? Math.floor(n / 2) : Math.ceil(n / 2);
      const occurredAt = timestamp(
        anchor - 1000 * (5 + span * 100 + (j === 75 ? 74 : j)),
      );
      const identity = p === 2 && variant === "large" ? 1 : p;
      const id = idFor(variant, identity, n, j + 1);
      events.push({ id, environment, service, occurredAt, level, release });
    }
    groups.push({
      key: project + "/" + n,
      project,
      n,
      status,
      type,
      title,
      message: message(n),
      events: events.sort(eventOrder),
    });
  }
  for (let n = 0; n < (variant === "large" ? 113 : 13); n++)
    add(1, n, n === 0 ? 143 : n === 2 ? 74 : n === 3 ? 76 : 1 + (n % 5));
  add(2, 0, 1);
  add(3, 1, 7, "resolved");
  const webhookEvents = groups[0].events;
  const matchingEvents = webhookEvents.filter(
    (e) => e.environment === "staging",
  );
  return {
    clock,
    variant,
    projects: projects.map((project) => ({ ...project })),
    groups,
    webhookEvents,
    filteredKeys: groups.slice(0, 8).map((g) => g.key),
    matchingEvents,
    expiredId: idFor(variant, 1, 0, 99999),
    landing:
      variant === "filtered"
        ? "/?project=shop-api&" + new URLSearchParams(filterValues)
        : "/?project=shop-api",
  };
}
export function neighbours(events, id) {
  const index = events.findIndex((e) => e.id === id);
  if (index < 0) throw Error("Unknown seed occurrence");
  return {
    newer: events[index - 1]?.id ?? null,
    older: events[index + 1]?.id ?? null,
  };
}
const levels = { warn: 0, error: 1, fatal: 2 };
export const sortKeys = Object.freeze([
  "last-desc",
  "last-asc",
  "first-desc",
  "first-asc",
  "events-desc",
  "events-asc",
  "severity-desc",
]);
export function ordering(groups, mode) {
  if (!sortKeys.includes(mode)) throw Error("Unknown seed order");
  const [field, direction] = mode.split("-");
  const value = (g) => {
    switch (field) {
      case "last":
        return Date.parse(g.events[0].occurredAt);
      case "first":
        return Date.parse(g.events.at(-1).occurredAt);
      case "events":
        return g.events.length;
      case "severity":
        return Math.max(...g.events.map((e) => levels[e.level]));
    }
  };
  return groups.toSorted((a, b) => {
    const primary = (value(a) - value(b)) * (direction === "asc" ? 1 : -1);
    if (primary) return primary;
    if (field === "events" || field === "severity") {
      const time = b.events[0].occurredAt.localeCompare(a.events[0].occurredAt);
      if (time) return time;
    }
    return b.id - a.id;
  });
}
function breadcrumbs(time) {
  let midnight = Date.parse(time.slice(0, 10) + "T00:00:00.000Z");
  if (midnight + 20000 > Date.parse(time)) midnight -= 86400000;
  return [
    ...Array.from({ length: 9 }, (_, i) => ({
      category: "webhook",
      timestamp: timestamp(midnight - 20000 + i * 5000),
      message: "Step " + (i + 1),
    })),
    { message: "No timestamp provided" },
  ];
}
function payload(group, e) {
  const n = group.n;
  const frames = [
    {
      in_app: false,
      filename: "node:events",
      function: "emit",
      lineno: 10,
      colno: 5,
    },
    {
      in_app: true,
      filename: "src/checkout.ts",
      function: "submitOrder",
      lineno: 51,
      colno: 4,
    },
    {
      in_app: true,
      filename:
        "src/" +
        (n === 11 ? "żółć/".repeat(52) : "") +
        (n === 0 ? "webhook.ts" : "job.ts"),
      function:
        n === 0
          ? "handleWebhook"
          : n === 11
            ? "przetwórz".repeat(20)
            : "run" + n,
      lineno: 119,
      colno: 9,
    },
  ];
  return {
    event_id: e.id,
    server_name: e.service ?? undefined,
    environment: e.environment,
    timestamp: e.occurredAt,
    release: e.release ?? undefined,
    level: e.level,
    platform: "node",
    fingerprint: ["preview-" + group.n],
    title: group.title,
    message: n === 12 ? group.message + " Details".repeat(650) : group.message,
    exception: {
      values: [
        {
          type: group.type,
          value: group.message,
          stacktrace: n === 9 ? undefined : { frames },
        },
      ],
    },
    breadcrumbs: n === 11 ? breadcrumbs(e.occurredAt) : undefined,
    extra: {
      operation: "observer@example.invalid",
      requestId: "preview-" + e.id,
    },
  };
}

// The public protocol accepts multiple independently identified event items per envelope.
// Keep each batch within a single project and environment and use no envelope-wide event ID.
export function batches(groups) {
  const keys = new Map();
  for (const group of groups)
    for (const event of group.events) {
      const key = group.project + "/" + event.environment;
      if (!keys.has(key)) keys.set(key, []);
      keys.get(key).push(payload(group, event));
    }
  const result = [];
  for (const [key, events] of keys) {
    const [project, environment] = key.split("/");
    for (let i = 0; i < events.length; i += 16) {
      const items = events.slice(i, i + 16);
      const body = [
        "{}",
        ...items.flatMap((e) => ['{"type":"event"}', JSON.stringify(e)]),
      ].join("\n");
      result.push({ project, environment, body, first: items[0].event_id });
    }
  }
  return result;
}
export async function ingestGroups(session, groups) {
  for (const { project, environment, body, first } of batches(groups)) {
    const response = await session.ingest(project, environment, body);
    // Never retry an uncertain write. A partial seed is retired with the run.
    if (response.status !== 200 || JSON.parse(response.body).id !== first)
      throw Error("Unconfirmed synthetic ingestion " + response.status);
  }
}
export function nextEvent(plan, group, sequence = 1) {
  assert(Number.isInteger(sequence) && sequence > 0 && sequence < 1000);
  return {
    ...group.events[0],
    id: idFor(plan.variant, 20, group.n, sequence),
    occurredAt: timestamp(Date.parse(plan.clock) + sequence),
  };
}
export function receiverGroup(plan) {
  const group = plan.groups[1];
  return {
    ...group,
    key: "receiver/1",
    project: "receiver",
    events: [{ ...group.events[0], id: idFor(plan.variant, 5, 1, 1) }],
  };
}
export async function readJson(session, path, options) {
  const response = await session.operator(path, options);
  if (response.status !== 200)
    throw Error("Preview request failed " + response.status);
  return JSON.parse(response.body);
}
async function pages(fetchPage, params, key) {
  const rows = [],
    seen = new Set();
  for (let number = 0; number < 10; number++) {
    const page = await fetchPage(params);
    rows.push(...page.items);
    const cursor = page[key];
    if (cursor === null) return rows;
    if (typeof cursor !== "string" || !cursor || seen.has(cursor))
      throw Error("Invalid or repeated seed cursor");
    seen.add(cursor);
    params.set("cursor", cursor);
    params.set("asOf", page.asOf);
    if (key === "olderCursor") params.set("direction", "older");
  }
  throw Error("Seed page bound exceeded");
}
export async function listRows(session, project, extra = []) {
  const query = new URLSearchParams([
    ["project", project],
    ["limit", "50"],
    ...extra,
  ]);
  return pages(
    (q) => readJson(session, "/api/operator/issues?" + q),
    query,
    "nextCursor",
  );
}
export async function readHistory(session, group, extra = []) {
  const query = new URLSearchParams([
    ["project", group.project],
    ["limit", "31"],
    ...extra,
  ]);
  return readJson(
    session,
    "/api/operator/issues/" + group.id + "/history?" + query,
  );
}
export async function readHistoryIds(session, group, extra = []) {
  const query = new URLSearchParams([
    ["project", group.project],
    ["limit", "31"],
    ...extra,
  ]);
  const result = await pages(
    (q) =>
      readJson(session, "/api/operator/issues/" + group.id + "/history?" + q),
    query,
    "olderCursor",
  );
  return result.map((row) => row.id);
}
const ids = (rows) => rows.map((row) => row.id);
export function verifyExport(bytes, events, kind) {
  assert(kind === "event" || kind === "group");
  const items =
    kind === "event"
      ? [JSON.parse(bytes)]
      : gunzipSync(bytes, { maxOutputLength: 16 * 1024 * 1024 })
          .toString("utf8")
          .trimEnd()
          .split("\n")
          .map((line) => JSON.parse(line));
  assert.equal(items.length, events.length);
  const expected = kind === "event" ? events : events.toReversed();
  for (const [i, row] of items.entries()) {
    const event = expected[i];
    assert(
      row.id === event.id &&
        row.environment === event.environment &&
        row.serverName === event.service &&
        row.release === event.release &&
        row.occurredAt === event.occurredAt,
      "Unexpected export membership",
    );
    assert(
      row.payload?.extras?.operation === "[REDACTED]" &&
        !JSON.stringify(row).includes("observer@example.invalid"),
      "Missing synthetic redaction",
    );
  }
  return ids(items);
}
export async function verifyPersistence(session, expected) {
  const { resolved, deleted, counts, project } = expected;
  const detail = await readJson(session, "/api/issues/" + resolved);
  assert.equal(detail.id, resolved);
  assert.equal(detail.status, "resolved");
  for (const id of deleted)
    assert.equal((await session.operator("/api/issues/" + id)).status, 404);
  const catalogue = await readJson(session, "/api/projects");
  assert.equal(
    catalogue.items.filter((p) => p.slug === project && p.enabled).length,
    1,
  );
  const current = (await readJson(session, "/api/operator/project-counts"))
    .counts;
  for (const [slug, count] of Object.entries(counts))
    assert.equal(current[slug], count);
}

function joinFacts(groups, rows) {
  assert.equal(groups.length, rows.length, "Unexpected seed group count");
  const assigned = new Set();
  return groups.map((group) => {
    const found = rows.filter(
      (r) =>
        r.project.slug === group.project &&
        r.matchingEventId === group.events[0].id,
    );
    assert.equal(found.length, 1, "Cannot bind synthetic SDK identity");
    const row = found[0];
    assert(Number.isSafeInteger(row.id) && row.id > 0 && !assigned.has(row.id));
    assigned.add(row.id);
    assert.equal(row.occurrenceCount, group.events.length);
    assert.equal(row.title, group.title);
    assert.equal(row.source.service, group.events[0].service);
    assert.equal(row.source.release, group.events[0].release);
    assert.equal(row.matchingCount, group.events.length);
    assert.equal(
      row.bins.reduce((x, y) => x + y, 0),
      group.events.length,
    );
    return { ...group, id: row.id, validator: row.validator };
  });
}
async function catalogueCheck(session, plan) {
  const { items, canCreate } = await readJson(session, "/api/projects");
  assert(canCreate);
  const expected =
    session.profile === "receiver"
      ? [
          ...plan.projects,
          { slug: "receiver", enabled: true, name: "Isolated receiver" },
        ]
      : plan.projects;
  assert.equal(items.length, expected.length, "A fresh preview is required");
  for (const { slug, name, enabled } of expected) {
    assert(
      items.some(
        (p) => p.name === name && p.slug === slug && p.enabled === enabled,
      ),
      "Unexpected preview catalogue",
    );
  }
  const all = await readJson(session, "/api/operator/issues?scope=all&limit=1");
  assert.equal(all.items.length, 0, "A fresh preview is required");
}
async function bindSeed(session, plan) {
  const groups = [];
  for (const slug of ["shop-api", "billing", "done"]) {
    groups.push(
      ...joinFacts(
        plan.groups.filter((g) => g.project === slug),
        await listRows(session, slug),
      ),
    );
  }
  assert.equal(new Set(ids(groups)).size, groups.length);
  const done = groups.find((g) => g.project === "done");
  const result = await readJson(
    session,
    "/api/issues/" + done.id + "/resolve",
    {
      method: "POST",
      headers: {
        Origin: session.privateOrigin,
        "Content-Type": "application/json",
        "If-Match": done.validator,
      },
      body: "{}",
    },
  );
  assert(result.id === done.id && result.status === "resolved");
  const shop = groups.filter((g) => g.project === "shop-api");
  const webhook = shop[0];
  const counts = Object.fromEntries(
    plan.projects.map((p) => [
      p.slug,
      groups.filter((g) => g.project === p.slug && g.status === "unresolved")
        .length,
    ]),
  );
  let receiver = null;
  if (session.profile === "receiver") {
    const expected = receiverGroup(plan);
    await ingestGroups(session, [expected]);
    [receiver] = joinFacts([expected], await listRows(session, "receiver"));
    counts.receiver = 1;
  }
  const latest = plan.webhookEvents[0].id,
    latestMatch = plan.matchingEvents[0].id;
  const filtered = shop
    .filter((g) => plan.filteredKeys.includes(g.key))
    .map((g) => ({
      ...g,
      events: g.events.filter((e) => e.environment === "staging"),
    }));
  const filteredIds = ids(ordering(filtered, "last-desc"));
  assert.deepEqual(
    (await readJson(session, "/api/operator/project-counts")).counts,
    counts,
  );
  assert.deepEqual(
    ids(await listRows(session, "shop-api", filterValues)),
    filteredIds,
  );
  for (const group of [...groups, ...(receiver ? [receiver] : [])]) {
    assert.deepEqual(await readHistoryIds(session, group), ids(group.events));
  }
  assert.deepEqual(
    await readHistoryIds(session, webhook, filterValues),
    ids(plan.matchingEvents),
  );
  return {
    clock: plan.clock,
    variant: plan.variant,
    commit: session.preview.commit,
    runId: session.preview.runId,
    counts,
    shop,
    groups,
    webhook,
    done,
    receiver,
    billing: groups.find((g) => g.project === "billing"),
    latest,
    latestMatch,
    filteredIds,
    neighbours: neighbours(plan.webhookEvents, latestMatch),
    exports: ids(plan.webhookEvents).toReversed(),
  };
}
export async function seedPreview(record, plan) {
  // Recreate the plan before opening the runtime. No caller-defined URLs or payloads.
  const canonical = buildSeed(plan?.clock, plan?.variant);
  if (!isDeepStrictEqual(plan, canonical)) throw Error("Unexpected seed plan");
  return withVerifiedPreview(record, async (session) => {
    assert.equal(
      canonical.clock,
      session.clock,
      "Seed clock differs from preview",
    );
    const age = Date.now() - Date.parse(session.clock);
    assert(age >= 0 && age < 3 * 86400000, "Stale preview clock");
    await catalogueCheck(session, canonical);
    await ingestGroups(session, canonical.groups);
    return bindSeed(session, canonical);
  });
}
async function seedRun() {
  if (process.argv.length !== 3) throw Error("Expected one seed variant");
  const record = await readPreviewRecord(process.env.PREVIEW_RECORD);
  const clock = await withVerifiedPreview(record, async (s) => s.clock);
  const plan = buildSeed(clock, process.argv[2]);
  const facts = await seedPreview(record, plan);
  const { variant, commit, counts } = facts;
  process.stdout.write(
    JSON.stringify({
      variant,
      commit,
      clock,
      counts,
      issue: facts.webhook.id,
      matching: plan.matchingEvents.length,
      retained: facts.exports.length,
    }) + "\n",
  );
}
if (
  process.argv[1] &&
  import.meta.url === pathToFileURL(resolve(process.argv[1])).href
) {
  process.umask(0o077);
  seedRun().catch(() => {
    process.stderr.write(
      "Seed not confirmed. Reconcile the protected run before proceeding.\n",
    );
    process.exitCode = 1;
  });
}
