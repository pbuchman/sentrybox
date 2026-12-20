import type { Page } from "@playwright/test";
import { IssueRepository } from "../../server/src/storage/issue-repository.js";
import { openDatabase } from "../../server/src/storage/database.js";
import { createPrivateApp } from "../../server/src/private-app.js";
import { createOperationsContext } from "../../server/src/operations.js";
import {
  seedClock,
  seedOperatorDatabase,
  type SeedGroup,
} from "../../server/test/operator-seed.fixture.js";

export const queueQuery = "project=shop-api&status=unresolved";
export const eightFilters =
  queueQuery +
  "&window=30d&environment=staging&service=whatsapp-service&service=checkout-worker&level=error&release=rev-0&release=rev-1&release=rev-2";

export async function installSeed(
  page: Page,
  size: "queue" | "large" = "queue",
  clock = seedClock,
  beforeRead?: (url: URL, issues: IssueRepository) => void,
) {
  const database = openDatabase(":memory:");
  const facts = seedOperatorDatabase(database, clock, size);
  const issues = new IssueRepository(database);
  const app = createPrivateApp({
    auth: { mode: "local" },
    database,
    operations: createOperationsContext(),
    privateOrigin: new URL("https://operator.test"),
    organizationSlug: "demo",
    allowedHosts: ["operator.test"],
    allowedOrigins: ["https://operator.test"],
    publicIngestHosts: ["ingest.test"],
    now: () => clock,
  });
  await app.ready();
  const reads: URLSearchParams[] = [];
  const requests: URL[] = [];
  page.on("close", () => {
    void app.close().then(() => database.close());
  });
  await page.route("**/auth/session", (route) =>
    route.fulfill({ json: { mode: "local" } }),
  );
  await page.route(
    (url) => url.pathname.startsWith("/api/"),
    async (route) => {
      const url = new URL(route.request().url());
      requests.push(url);
      if (route.request().method() !== "GET")
        throw new Error("Unexpected write in read-only fixture");
      if (url.pathname === "/api/operator/issues") reads.push(url.searchParams);
      beforeRead?.(url, issues);
      const result = await app.inject({
        method: "GET",
        url: url.pathname + url.search,
        headers: { host: "operator.test" },
      });
      await route.fulfill({
        status: result.statusCode,
        contentType: String(result.headers["content-type"]),
        body: result.rawPayload,
      });
    },
  );
  return { facts, reads, requests, issues };
}

// Independent expected order from the raw occurrences, without using the list query.
export function issueOrder(groups: readonly SeedGroup[], sort: string) {
  const rank = { fatal: 3, error: 2, warn: 1 };
  const compare = (a: SeedGroup, b: SeedGroup) => {
    const last = b.events[0]!.occurredAt.localeCompare(a.events[0]!.occurredAt);
    const direction = sort.endsWith("asc") ? 1 : -1;
    const tie = b.id - a.id;
    if (sort.startsWith("first"))
      return (
        direction *
          a.events
            .at(-1)!
            .occurredAt.localeCompare(b.events.at(-1)!.occurredAt) || tie
      );
    if (sort.startsWith("last")) return -direction * last || tie;
    const value = (row: SeedGroup) =>
      sort === "severity-desc"
        ? Math.max(...row.events.map((e) => rank[e.level]))
        : row.events.length;
    return direction * (value(a) - value(b)) || last || tie;
  };
  return groups
    .filter((g) => g.slug === "shop-api")
    .sort(compare)
    .map((g) => g.id);
}
export function rowIds(page: Page) {
  return page
    .locator('a[href*="issue="]')
    .evaluateAll((links) =>
      links.map((link) =>
        Number(
          new URL((link as HTMLAnchorElement).href).searchParams.get("issue"),
        ),
      ),
    );
}
