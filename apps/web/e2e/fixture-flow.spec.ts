import { readFile } from "node:fs/promises";
import { gunzipSync } from "node:zlib";
import { expect, test } from "@playwright/test";

const baseURL = "http://127.0.0.1:4174";
const title = "TypeError: Cannot read properties of undefined";
const combinedFilters = new URLSearchParams({
  project: "intexuraos",
  status: "all",
  service: "worker-service",
  release: "2026.07.29-b",
  environment: "production",
  from: "2026-07-30T11:30:00.000Z",
  to: "2026-07-30T11:32:00.000Z",
  query: "undefined",
  sort: "events-asc",
});

test.use({ baseURL });

test("fixture mode disables the proxy even when an upstream target is configured", async ({
  request,
}) => {
  const response = await request.get("/api/proxy-probe", {
    headers: { Accept: "application/json" },
  });
  expect(response.status()).toBe(404);
});

test("fixture investigations and both download formats stay in the browser", async ({
  page,
}) => {
  const unexpectedRequests: string[] = [];
  const errors: string[] = [];
  page.on("request", (request) => {
    if (
      !request.url().startsWith(`${baseURL}/`) ||
      new URL(request.url()).pathname.startsWith("/api/")
    ) {
      unexpectedRequests.push(request.url());
    }
  });
  page.on("pageerror", (error) => errors.push(error.message));
  await page.goto(`/?${combinedFilters.toString()}`);
  await expect(page).toHaveTitle("SentryBox");
  await expect(page.getByText("1 of 143 events match")).toBeVisible();
  const row = page.getByRole("link", { name: title });
  await row.focus();
  await page.keyboard.press("Enter");
  await expect(page.getByRole("heading", { name: title })).toBeFocused();
  await expect(page).toHaveURL(/event=fixture-41-1/);
  const rail = page.getByRole("complementary", { name: "Occurrences" });
  await expect(rail.getByLabel("Selected occurrence metadata")).toContainText(
    "11:31:00 UTC",
  );
  await expect(page.getByLabel("Selected occurrence metadata")).toContainText(
    "worker-service",
  );

  const eventDownload = page.waitForEvent("download");
  await rail
    .getByRole("link", {
      name: "Download occurrence from 2026-07-30T11:31:00.000Z",
    })
    .click();
  const event = await eventDownload;
  expect(event.suggestedFilename()).toBe("event-fixture-41-1.json");
  const parsed = JSON.parse(
    await readFile(await event.path(), "utf8"),
  ) as Record<string, unknown>;
  expect(parsed).toMatchObject({
    id: "fixture-41-1",
    release: "2026.07.29-b",
    environment: "production",
    serverName: "worker-service",
  });

  await page.getByLabel("More issue actions").click();
  const issueDownload = page.waitForEvent("download");
  await page.getByRole("link", { name: "Download issue" }).click();
  const issue = await issueDownload;
  expect(issue.suggestedFilename()).toBe("issue-41.ndjson.gz");
  const records = gunzipSync(await readFile(await issue.path()))
    .toString("utf8")
    .trimEnd()
    .split("\n")
    .map((line) => JSON.parse(line) as Record<string, unknown>);
  expect(records).toHaveLength(143);
  expect(records.every((event) => event.environment === "production")).toBe(
    true,
  );
  expect(new Set(records.map((item) => item.id)).size).toBe(143);
  expect(records.at(-1)).toMatchObject({
    id: "fixture-41-0",
    environment: "production",
  });
  expect(records).toContainEqual(parsed);

  await page
    .getByRole("navigation", { name: "Breadcrumb" })
    .getByText("Issues")
    .click();
  await expect(page).toHaveURL(`${baseURL}/?${combinedFilters.toString()}`);
  await expect(page.getByRole("heading", { name: "Issues" })).toBeVisible();
  await expect(row).toBeFocused();
  await page.getByRole("button", { name: "Billing Portal" }).click();
  await expect(
    page.getByRole("link", {
      name: "Invoice export failed during PDF rendering",
    }),
  ).toBeVisible();
  await expect(row).toHaveCount(0);
  expect(unexpectedRequests).toEqual([]);
  expect(errors).toEqual([]);
});

test("ordinary issue links open newest evidence and deep links select a retained event outside the first page", async ({
  page,
}) => {
  await page.goto("/?project=intexuraos&status=unresolved");
  await expect(page.getByRole("link", { name: title })).toHaveCount(2);
  await page
    .getByRole("link", { name: title })
    .and(page.locator('a[href*="issue=41"]'))
    .click();
  const rail = page.getByRole("complementary", { name: "Occurrences" });
  await expect(rail.getByLabel("Selected occurrence metadata")).toContainText(
    "11:56:00 UTC",
  );
  expect(new URL(page.url()).searchParams.get("event")).toBe("fixture-41-0");

  await page.goto("/organizations/example/issues/41/events/fixture-41-80/");
  await expect(rail.getByLabel("Selected occurrence metadata")).toContainText(
    "2026-07-29 02:36:00 UTC",
  );
  await rail.getByRole("button", { name: "History", exact: true }).click();
  await expect(page.getByRole("option", { selected: true })).toContainText(
    "fixture-41-80",
  );
  await page.getByRole("button", { name: "Load older" }).click();
  await expect(page.getByRole("listbox").getByRole("option")).toHaveCount(60);
  await expect(
    page.getByRole("option", { name: /2026-07-29 02:36:00 UTC/ }),
  ).toHaveCount(1);
  await page.keyboard.press("Escape");

  await page.goto("/organizations/example/issues/41/events/expired/");
  await expect(
    page.getByRole("heading", { name: "Occurrence no longer retained" }),
  ).toBeVisible();
  await expect(
    rail.getByRole("link", { name: /Download occurrence/ }),
  ).toHaveCount(0);
  await expect(page.getByLabel("Selected occurrence metadata")).toHaveCount(0);
  await page
    .getByRole("button", { name: "Open latest retained occurrence" })
    .click();
  await expect(rail.getByLabel("Selected occurrence metadata")).toContainText(
    "11:56:00 UTC",
  );
  await expect(page).toHaveURL(/event=fixture-41-0/);
});

test("keyboard and mobile batch actions stay on the fixture project", async ({
  page,
}) => {
  const unexpectedApi: string[] = [];
  page.on("request", (request) => {
    if (new URL(request.url()).pathname.startsWith("/api/"))
      unexpectedApi.push(request.url());
  });
  await page.goto("/?project=intexuraos&status=all");
  const master = page.getByRole("checkbox", {
    name: /^Select displayed issues/,
  });
  await master.focus();
  await page.keyboard.press("Space");
  await expect(page.getByText("1 issue already resolved")).toBeVisible();
  const resolve = page.getByRole("button", { name: "Resolve 4 issues" });
  await resolve.focus();
  await page.keyboard.press("Enter");
  await expect(
    page
      .getByRole("status")
      .filter({ hasText: "Resolve: 4 confirmed, 1 already resolved." }),
  ).toBeFocused();
  await expect(
    page.getByRole("button", { name: "Delete 5 issues" }),
  ).toHaveCount(0);

  await page.setViewportSize({ width: 390, height: 844 });
  const first = page.getByRole("checkbox", { name: /^Select issue 41:/ });
  const second = page.getByRole("checkbox", { name: /^Select issue 42:/ });
  await expect(first).toBeVisible();
  await first.check();
  await second.check();
  const deleteTwo = page.getByRole("button", { name: "Delete 2 issues" });
  await deleteTwo.click();
  const dialog = page.getByRole("dialog", {
    name: "Delete 2 issues permanently?",
  });
  await expect(dialog.getByRole("button", { name: "Cancel" })).toBeFocused();
  await expect(dialog).toContainText("all their events");
  await page.keyboard.press("Shift+Tab");
  await expect(
    dialog.getByRole("button", { name: "Delete 2 issues permanently" }),
  ).toBeFocused();
  await page.keyboard.press("Escape");
  await expect(deleteTwo).toBeFocused();
  await expect(first).toBeChecked();
  await deleteTwo.click();
  await dialog
    .getByRole("button", { name: "Delete 2 issues permanently" })
    .click();
  await expect(first).toHaveCount(0);
  await expect(second).toHaveCount(0);
  await expect(
    page.getByRole("status").filter({ hasText: "Delete: 2 confirmed." }),
  ).toBeFocused();
  expect(
    await page.evaluate(() => document.documentElement.scrollWidth),
  ).toBeLessThanOrEqual(390);
  expect(unexpectedApi).toEqual([]);
});
