import { beforeAll, afterAll, it, expect } from "vitest";
import { createPrivateApp } from "../private-app.js";
import { createPublicApp } from "../public-app.js";
import { createOperationsContext } from "../operations.js";
import { openDatabase } from "../storage/database.js";
import {
  seedClock,
  seedOperatorDatabase,
  type SeedFacts,
} from "../../test/operator-seed.fixture.js";

const database = openDatabase(":memory:");
const options = {
  auth: { mode: "local" as const },
  database,
  operations: createOperationsContext(),
  privateOrigin: new URL("https://operator.test"),
  organizationSlug: "demo",
  allowedHosts: ["operator.test"],
  allowedOrigins: ["https://operator.test"],
  publicIngestHosts: ["ingest.test"],
  now: () => seedClock,
};
const app = createPrivateApp(options);
const worker = createPrivateApp({
  ...options,
  workerScope: { projectSlug: "shop-api" },
});
const ingest = createPublicApp({
  ...options,
  shadowForwarder: {
    enqueue() {
      throw Error("Unexpected forwarding");
    },
  },
  buildOutbox() {
    throw Error("Unexpected delivery");
  },
});
const get = (url: string, server = app, headers: Record<string, string> = {}) =>
  server.inject({
    method: "GET",
    url,
    headers: { host: "operator.test", ...headers },
  });
let facts: SeedFacts;
beforeAll(() => {
  facts = seedOperatorDatabase(database, seedClock, "queue");
});
afterAll(async () => {
  await Promise.all([app.close(), worker.close(), ingest.close()]);
  database.close();
});
const list = "/api/operator/issues?project=shop-api";
const counts = "/api/operator/project-counts";
const history = "/api/operator/issues/1/history?project=shop-api";
it.each([list, counts, history, "/api/operator/projects/1/ingest-state"])(
  "serves %s privately under existing host and origin rules",
  async (url) => {
    const res = await get(url);
    expect(res.statusCode).toBe(200);
    expect(res.headers["cache-control"]).toBe("no-store");
    expect(res.json().v).toBe(1);
    expect((await get(url, worker)).statusCode).toBe(404);
    expect((await get(url, ingest, { host: "ingest.test" })).statusCode).toBe(
      404,
    );
    for (const header of [
      { host: "ingest.test" },
      { origin: "https://other.test" },
    ]) {
      const denied = await get(url, app, header);
      expect(denied.statusCode).toBe(403);
      expect(denied.headers["cache-control"]).toBe("no-store");
    }
  },
);
it("exposes the same scoped validator and matching ID without changing legacy shapes", async () => {
  const params =
    "&environment=staging&release=rev-0&issueId=" + facts.webhookId;
  const r = (await get(list + params)).json().items[0];
  expect(r).toMatchObject({
    matchingCount: 48,
    occurrenceCount: 143,
    matchingEventId: facts.lastMatchId,
    source: { environment: "staging", service: "whatsapp-service" },
  });
  expect(r.bins).toHaveLength(24);
  expect(r).not.toHaveProperty("dot");
  expect(r).not.toHaveProperty("agentStatus");
  const h = (await get(history + params)).json();
  expect(h).toMatchObject({
    selectedId: facts.lastMatchId,
    validator: r.validator,
    retainedCount: 143,
    matchingCount: 48,
  });
  expect(h.items[0]).toMatchObject({
    id: h.selectedId,
    issueId: r.id,
    projectSlug: r.project.slug,
  });
  expect((await get(counts)).json().counts).toEqual({
    "shop-api": 13,
    billing: 1,
    done: 0,
    disabled: 1,
    empty: 0,
  });
  const legacy = (await get("/api/issues?project=shop-api")).json();
  expect(Object.keys(legacy).sort()).toEqual(["facets", "items", "nextCursor"]);
  expect(legacy.items[0]).not.toHaveProperty("validator");
  const catalogue = (await get("/api/projects")).json();
  expect(Object.keys(catalogue).sort()).toEqual(["canCreate", "items"]);
  expect(catalogue.items[0]).not.toHaveProperty("count");
});
it.each([
  [list + "&status=resolved&status=unresolved", 400],
  [list + "&project=billing", 400],
  [list + "&cursor=bad", 400],
  [counts + "?project=missing", 400],
  [history.replace("/1/", "/0/"), 400],
  [history.replace("shop-api", "billing"), 404],
  [history.replace("/1/", "/9999/"), 404],
] as const)("fails closed for %s", async (url, expected) => {
  const response = await get(url);
  expect(response.statusCode).toBe(expected);
  expect(response.json().error.code).toBe(
    expected === 400 ? "invalid_request" : "not_found",
  );
  expect(response.headers["cache-control"]).toBe("no-store");
});
it("streams a browser attachment as gzip while preserving legacy content coding", async () => {
  const path = "/api/issues/" + String(facts.webhookId) + "/download";
  const filename =
    "attachment; filename=issue-" + String(facts.webhookId) + ".ndjson.gz";
  const legacy = await get(path);
  expect(legacy.headers["content-type"]).toContain("application/x-ndjson");
  expect(legacy.headers["content-encoding"]).toBe("gzip");
  const url = path + "?archive=gzip";
  const download = await get(url);
  expect(download.statusCode).toBe(200);
  expect(download.headers["content-type"]).toBe("application/gzip");
  expect(download.headers["content-encoding"]).toBeUndefined();
  expect(download.headers["content-length"]).toBeUndefined();
  expect(download.headers["content-disposition"]).toBe(filename);
  expect(download.headers["cache-control"]).toBe("no-store");
  const { gunzipSync } = await import("node:zlib");
  const decoded = gunzipSync(download.rawPayload);
  expect(decoded).toEqual(gunzipSync(legacy.rawPayload));
  expect(decoded.toString().trimEnd().split("\n")).toHaveLength(143);
  expect((await get(url, worker)).statusCode).toBe(404);
  expect((await get(url, ingest, { host: "ingest.test" })).statusCode).toBe(
    404,
  );
  expect(
    (await get(url, app, { origin: "https://other.test" })).statusCode,
  ).toBe(403);
  const missing = await get("/api/issues/99999/download?archive=gzip");
  expect(missing.statusCode).toBe(404);
  expect(missing.headers["content-type"]).toContain("application/json");
});

it("serves a versioned operator detail without changing the legacy detail", async () => {
  const path = "/api/issues/" + String(facts.webhookId);
  const legacy = await get(path);
  const operator = await get(path + "?view=operator");
  const sameHistory = await get(history);
  expect(legacy.statusCode).toBe(200);
  expect(legacy.json()).not.toHaveProperty("groupValidator");
  expect(operator.statusCode).toBe(200);
  expect(operator.headers["cache-control"]).toBe("no-store");
  expect(operator.headers.etag).toBeUndefined();
  expect(operator.json()).toEqual({
    issue: legacy.json(),
    groupValidator: sameHistory.json().validator,
  });
  expect((await get(path + "?view=operator", worker)).statusCode).toBe(404);
  expect(
    (await get(path + "?view=operator", ingest, { host: "ingest.test" }))
      .statusCode,
  ).toBe(404);
  expect((await get("/api/issues/99999?view=operator")).statusCode).toBe(404);
});

it("T10 reads only the project receipt state", async () => {
  const path = (id: string) => "/api/operator/projects/" + id + "/ingest-state";
  expect((await get(path("1"))).json()).toEqual({ v: 1, state: "received" });
  expect((await get(path("0"))).statusCode).toBe(400);
  expect((await get(path("99999999"))).statusCode).toBe(404);
});
