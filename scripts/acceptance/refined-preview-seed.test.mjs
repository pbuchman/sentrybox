import { Buffer } from "node:buffer";
import test from "node:test";
import assert from "node:assert/strict";
import { gunzipSync, gzipSync } from "node:zlib";
import {
  buildSeed,
  seedPreview,
  batches,
  ordering,
  filterValues,
  neighbours,
  verifyExport,
  verifyPersistence,
  readHistoryIds,
} from "./refined-preview-seed.mjs";

const fixedNow = new Date("2026-07-30T12:00:00.000Z");
const variants = ["queue", "filtered", "history", "large", "exceptions"];
const plan = buildSeed(fixedNow, "queue");
const shop = plan.groups.filter((g) => g.project === "shop-api");

test("a fixed clock yields disjoint repeatable QA and UX input, scoped by project", () => {
  const seen = new Set();
  for (const variant of variants) {
    const sample = buildSeed(fixedNow, variant);
    assert.deepEqual(sample, buildSeed(fixedNow.toISOString(), variant));
    assert.equal(sample.clock, fixedNow.toISOString());
    assert.equal(sample.variant, variant);
    for (const group of sample.groups) {
      for (const event of group.events) {
        assert.match(event.id, /^[0-9a-f]{32}$/);
        const key = group.project + "/" + event.id;
        assert(!seen.has(key));
        seen.add(key);
        assert(Date.parse(event.occurredAt) <= +fixedNow);
      }
    }
  }
  assert.throws(() => buildSeed("yesterday", "queue"));
  assert.throws(() => buildSeed(fixedNow, "shared"));
  assert.notDeepEqual(buildSeed(new Date(+fixedNow + 1000), "queue"), plan);
});
test("compares 13 issues with three pairs of distinct services, explicit project states, equal times and wrapping titles", () => {
  assert.equal(shop.length, 13);
  const titles = new Set(shop.map((g) => g.title));
  assert.equal(titles.size, 10);
  assert.equal(shop.filter((g) => g.title.length > 100).length, 2);
  let pairs = 0;
  for (const title of titles) {
    const same = shop.filter((g) => g.title === title);
    if (same.length === 2) {
      pairs++;
      assert.notEqual(same[0].events[0].service, same[1].events[0].service);
    }
  }
  assert.equal(pairs, 3);
  assert.deepEqual(
    shop.slice(2, 4).map((g) => g.events.length),
    [74, 76],
  );
  assert.equal(shop[2].events[0].occurredAt, shop[3].events[0].occurredAt);
  assert.deepEqual(
    plan.projects.slice(0, 2).map((p) => p.name.length),
    [30, 95],
  );
  assert.equal(plan.projects.find((p) => p.slug === "disabled").enabled, false);
  assert.equal(
    plan.groups.some((g) => g.project === "empty"),
    false,
  );
  assert.equal(plan.groups.filter((g) => g.project === "billing").length, 1);
  assert.equal(
    plan.groups.find((g) => g.project === "done" && g.status === "resolved")
      .events.length,
    7,
  );
});
test("the full eight-value filter and history answer come from the intended occurrence", () => {
  const p = buildSeed(fixedNow, "filtered");
  assert.equal(filterValues.length, 8);
  const match = (e) =>
    e.environment === "staging" &&
    ["whatsapp-service", "checkout-worker"].includes(e.service) &&
    ["rev-0", "rev-1", "rev-2"].includes(e.release) &&
    e.level === "error" &&
    Date.parse(e.occurredAt) > +fixedNow - 30 * 86400000;
  const matching = p.groups.filter(
    (g) => g.project === "shop-api" && g.events.some(match),
  );
  assert.deepEqual(matching, p.groups.slice(0, 8));
  assert.deepEqual(
    p.filteredKeys,
    matching.map((g) => g.key),
  );
  const group = p.webhookEvents;
  assert.equal(group.length, 143);
  assert.equal(group.filter(match).length, 48);
  assert.equal(new Set(group.map((e) => e.service)).size, 1);
  assert.equal(group[0].release, "later");
  for (const g of p.groups)
    assert.equal(new Set(g.events.map((e) => e.environment)).size, 1);
  const ids = group.map((e) => e.id);
  assert.deepEqual(neighbours(group, ids[74]), {
    newer: ids[73],
    older: ids[75],
  });
  assert.equal(neighbours(group, ids[0]).newer, null);
  assert.equal(neighbours(group, ids[142]).older, null);
  assert.throws(() => neighbours(group, "missing"));
});
test("large data crosses three pages with ties, backdated events and a repeated SDK ID in another project", () => {
  const p = buildSeed(fixedNow, "large");
  const all = p.groups
    .filter((g) => g.project === "shop-api")
    .map((g, i) => ({ ...g, id: 300 - i }));
  assert.equal(all.length, 113);
  assert.equal(
    p.groups.find((g) => g.project === "billing").events[0].id,
    p.webhookEvents[0].id,
  );
  const sorted = ordering(all, "last-desc");
  assert.equal(
    sorted[49].events[0].occurredAt,
    sorted[50].events[0].occurredAt,
  );
  assert.notEqual(sorted[49].id, sorted[50].id);
  for (const mode of [
    "last-desc",
    "last-asc",
    "first-desc",
    "first-asc",
    "events-desc",
    "events-asc",
    "severity-desc",
  ]) {
    const ids = ordering(all, mode).map((g) => g.id);
    assert.equal(new Set(ids).size, 113);
    assert.deepEqual(
      ids,
      ordering(all.toReversed(), mode).map((g) => g.id),
    );
  }
  assert.throws(() => ordering(all, "unknown"));
  assert(
    p.webhookEvents.some(
      (e, i, a) => i > 0 && a[i - 1].occurredAt === e.occurredAt,
    ),
  );
  assert(
    all.some(
      (g) => g.events[0].service === null && g.events[0].release === null,
    ),
  );
  assert(
    all.some(
      (g) => g.events[0].service === "~v1:n" && g.events[0].release === "~v1:n",
    ),
  );
});
test("envelopes contain only test events for one bound environment, with no free destination", () => {
  const parts = batches(plan.groups);
  assert(parts.length < 100);
  const actual = [];
  for (const { project, environment, body } of parts) {
    const lines = body.split("\n");
    assert.deepEqual(JSON.parse(lines.shift()), {});
    while (lines.length) {
      assert.equal(JSON.parse(lines.shift()).type, "event");
      const e = JSON.parse(lines.shift());
      assert.equal(e.environment, environment);
      actual.push(project + "/" + e.event_id);
    }
  }
  const expected = plan.groups.flatMap((g) =>
    g.events.map((e) => g.project + "/" + e.id),
  );
  assert.deepEqual(actual.sort(), expected.sort());
});
test("exceptions include a missing frame, Unicode, nine timestamps spanning UTC midnight, one unknown and truncated evidence", () => {
  const data = buildSeed(fixedNow, "exceptions");
  const inputs = batches(data.groups).flatMap((b) =>
    b.body
      .split("\n")
      .filter((_, i) => i > 0 && i % 2 === 0)
      .map((s) => JSON.parse(s)),
  );
  assert(inputs.some((e) => !e.exception?.values[0].stacktrace));
  const detail = inputs.find((e) => e.breadcrumbs);
  const times = detail.breadcrumbs.map((e) => e.timestamp);
  assert.equal(times.length, 10);
  assert.equal(times[9], undefined);
  assert.notEqual(times[0].slice(0, 10), times[8].slice(0, 10));
  for (let i = 1; i <= 8; i++)
    assert.equal(Date.parse(times[i]) - Date.parse(times[i - 1]), 5000);
  assert.match(
    detail.exception.values[0].stacktrace.frames.at(-1).filename,
    /żółć/,
  );
  assert(inputs.some((e) => e.message?.length > 4096));
  assert(!inputs.some((e) => e.event_id === data.expiredId));
});
test("rejects unverified targets and changed inputs before sending any data", async () => {
  let sent = 0;
  const foreign = {
    target: { privateOrigin: "https://shared.invalid" },
    ingest() {
      sent++;
    },
  };
  await assert.rejects(seedPreview(foreign, plan), /ownership/i);
  await assert.rejects(seedPreview(foreign, { ...plan, groups: [] }), /seed/i);
  assert.equal(sent, 0);
});
test("a lost acknowledgment is reconciled by reads in a new session and after restart", async () => {
  let effects = 0;
  const store = { groups: [] };
  const loseReply = async () => {
    effects++;
    store.groups.push(51);
    throw new Error("disconnected");
  };
  await assert.rejects(loseReply(), /disconnected/);
  const expected = {
    resolved: 51,
    deleted: [],
    project: "sample-qa",
    counts: { "shop-api": 12 },
  };
  const seen = [];
  const session = (name) => ({
    operator: async (path, { method = "GET" } = {}) => {
      assert.equal(method, "GET");
      seen.push(name);
      const data =
        path === "/api/projects"
          ? { items: [{ slug: "sample-qa", enabled: true }] }
          : path === "/api/operator/project-counts"
            ? { counts: { "shop-api": 12 } }
            : { id: store.groups[0], status: "resolved" };
      return { status: 200, body: Buffer.from(JSON.stringify(data)) };
    },
  });
  await verifyPersistence(session("second"), expected);
  await verifyPersistence(session("restart"), expected);
  assert.deepEqual([...new Set(seen)], ["second", "restart"]);
  assert.equal(effects, 1);
  await assert.rejects(
    verifyPersistence(session("wrong"), { ...expected, resolved: 52 }),
  );
});
test("compares exact downloaded membership, redaction and multiplicity independently", () => {
  const group = plan.webhookEvents;
  const rows = group.map((e) => ({
    id: e.id,
    environment: e.environment,
    serverName: e.service,
    release: e.release,
    occurredAt: e.occurredAt,
    payload: { extras: { operation: "[REDACTED]" } },
  }));
  const encode = (values) =>
    gzipSync(values.map((item) => JSON.stringify(item)).join("\n") + "\n");
  const gzip = encode(rows.toReversed());
  assert.equal(gunzipSync(gzip).toString().split("\n").length, 144);
  verifyExport(gzip, group, "group");
  verifyExport(Buffer.from(JSON.stringify(rows[0])), [group[0]], "event");
  for (const data of [
    encode([rows[0], ...rows.slice(0, -1)]),
    encode(rows.slice(0, -1)),
    encode(
      rows.map((r, i) =>
        i ? r : { ...r, payload: { extras: { operation: "unredacted" } } },
      ),
    ),
    Buffer.from("broken"),
  ])
    assert.throws(() => verifyExport(data, group, "group"));
});
test("history membership checks reject a repeated cursor before another page", async () => {
  let calls = 0;
  const s = {
    operator: async () => {
      calls++;
      return {
        status: 200,
        body: Buffer.from(
          JSON.stringify({
            asOf: plan.clock,
            items: [{ id: "seen" }],
            olderCursor: "same",
          }),
        ),
      };
    },
  };
  await assert.rejects(readHistoryIds(s, { id: 3, project: "shop-api" }));
  assert(calls <= 2);
});
