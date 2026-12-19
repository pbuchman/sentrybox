import { expect, test, type Page } from "@playwright/test";
import { seedClock } from "../../server/test/operator-seed.fixture.js";
import { installSeed } from "./refined-seed.js";

const historyPath = "/api/operator/issues/1/history";
const detailPath = "/api/issues/1";
const queue = "/?project=shop-api&status=all&environment=staging";
const status = (page: Page) =>
  page
    .getByRole("navigation", { name: "Breadcrumb" })
    .locator(".detail-state-line .status");
const evidence = (page: Page) =>
  page.getByLabel("Selected occurrence metadata");

test("a Resolve between detail and history rereads the issue without losing scope, event or focus", async ({
  page,
}) => {
  let changes = 0;
  const { facts, requests, issues } = await installSeed(
    page,
    "queue",
    seedClock,
    (url, repository) => {
      if (url.pathname !== historyPath || changes) return;
      expect(repository.getById(1)?.status).toBe("unresolved");
      const resolved = repository.resolve(1, seedClock.toISOString());
      expect(resolved).toMatchObject({
        occurrenceCount: 143,
        status: "resolved",
      });
      changes++;
    },
  );
  expect(facts.webhookId).toBe(1);
  const writes: string[] = [];
  page.on("request", (request) => {
    if (request.method() !== "GET") writes.push(request.method());
  });
  await page.goto(queue);
  const row = page.locator('a[href*="issue=1&"]').first();
  await row.focus();
  await page.keyboard.press("Enter");
  await expect(evidence(page)).toContainText(facts.lastStagingId);
  await expect(status(page)).toHaveText("Resolved");
  await expect(
    page.getByRole("heading", { name: /Webhook response missing/ }),
  ).toBeFocused();
  await expect(
    page.getByRole("button", { name: "Resolve", exact: true }),
  ).toHaveCount(0);
  expect(
    requests.filter(({ pathname }) => pathname === detailPath),
  ).toHaveLength(2);
  expect(
    requests.filter(({ pathname }) => pathname === historyPath),
  ).toHaveLength(2);
  expect(
    requests.filter(({ pathname }) => pathname.endsWith("/events/by-id")),
  ).toHaveLength(1);
  expect(issues.getById(1)?.occurrenceCount).toBe(143);
  const { searchParams } = new URL(page.url());
  expect(searchParams.get("project")).toBe("shop-api");
  expect(searchParams.get("environment")).toBe("staging");
  expect(searchParams.get("event")).toBe(facts.lastStagingId);
  await page.goBack();
  await expect(page).toHaveURL(queue);
  await expect(row).toBeFocused();
  expect(writes).toEqual([]);
});

test("a second revision mismatch stops automatic reads and leaves an explicit retry", async ({
  page,
}) => {
  let changes = 0;
  const { facts, requests } = await installSeed(
    page,
    "queue",
    seedClock,
    (url, repository) => {
      if (url.pathname !== historyPath || changes >= 2) return;
      const date = new Date(
        seedClock.getTime() + ++changes * 1000,
      ).toISOString();
      const updated =
        changes === 1
          ? repository.resolve(1, date)
          : repository.reopen(1, date);
      expect(updated?.occurrenceCount).toBe(143);
    },
  );
  const production = facts.groups.find((group) => group.id === 1)!.events[0]!;
  await page.goto(queue + "&issue=1&event=" + production.id);
  await expect(page.getByRole("alert")).toContainText(/group changed/i);
  await expect(evidence(page)).toHaveCount(0);
  const historyReads = () =>
    requests.filter(({ pathname }) => pathname === historyPath);
  expect(historyReads()).toHaveLength(2);
  expect(
    requests.filter(({ pathname }) => pathname.endsWith("/events/by-id")),
  ).toHaveLength(0);
  await page.getByLabel("More issue actions").click();
  await expect(
    page.getByRole("button", { name: "Reopen", exact: true }),
  ).toBeDisabled();
  await expect(
    page.getByRole("button", { name: "Delete permanently" }),
  ).toBeDisabled();
  await page.getByRole("button", { name: "Try again", exact: true }).click();
  await expect(status(page)).toHaveText("Open");
  await expect(evidence(page)).toContainText(production.id);
  await expect(page.getByText("Outside the current filters")).toBeVisible();
  expect(historyReads()).toHaveLength(3);
  expect(historyReads().map((url) => url.searchParams.get("anchor"))).toEqual(
    Array(3).fill(production.id),
  );
});
