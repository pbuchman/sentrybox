import { expect, test } from "@playwright/test";
const demo = "http://127.0.0.1:4174/?project=intexuraos";
test("the filter footer, draft and semantic focus survive rotation and short screens", async ({
  page,
}) => {
  await page.goto(demo);
  const button = page.getByRole("button", { name: "Filters", exact: true });
  await button.click();
  const panel = page.getByRole("dialog", { name: "Filters" });
  const staging = panel.getByRole("checkbox", { name: /staging/ });
  await staging.check();
  await staging.focus();
  for (const [width, height] of [
    [1280, 800],
    [390, 844],
    [844, 390],
    [320, 568],
    [1280, 800],
  ] as const) {
    await page.setViewportSize({ width, height });
    await expect(staging).toBeChecked();
    await expect(staging).toBeFocused();
    await expect(
      panel.getByRole("button", { name: "Show issues" }),
    ).toBeInViewport({ ratio: 1 });
    expect(
      await page.evaluate(
        () => document.documentElement.scrollWidth <= innerWidth,
      ),
    ).toBe(true);
    await page.keyboard.press("Tab");
    await expect(panel.locator(":focus")).toBeInViewport();
    await page.keyboard.press("Shift+Tab");
  }
  await page.keyboard.press("Escape");
  await expect(button).toBeFocused();
  await expect(page).not.toHaveURL(/environment/);
});
test("saves structured views without text by default, renames, reopens and removes them", async ({
  page,
}) => {
  await page.goto(demo);
  const search = page.getByRole("searchbox", { name: "Search issues" });
  await search.fill("environment:staging TypeError");
  await search.press("Enter");
  const views = page.getByRole("button", { name: "Saved views" });
  await views.click();
  const panel = page.getByRole("dialog", { name: "Saved views" });
  const name = panel.getByLabel("View name");
  await expect(panel.getByText(/omitted by default/i)).toBeVisible();
  await name.fill("Staging");
  await panel.getByRole("button", { name: "Save view" }).click();
  expect(
    await page.evaluate(() =>
      JSON.stringify(localStorage).includes("TypeError"),
    ),
  ).toBe(false);
  await panel.getByRole("button", { name: "Rename Staging" }).click();
  await name.fill("QA");
  await panel.getByRole("button", { name: "Save name" }).click();
  await page.keyboard.press("Escape");
  await page.getByRole("button", { name: "Clear all" }).click();
  await views.click();
  await panel.getByRole("button", { name: "Open QA" }).click();
  await expect(search).toHaveValue("");
  await expect(page).toHaveURL(/environment=staging/);
  await views.click();
  await panel.getByRole("button", { name: "Remove QA" }).click();
  await expect(panel.getByRole("button", { name: "Open QA" })).toHaveCount(0);
});
test("failed storage does not create a saved view", async ({ page }) => {
  await page.addInitScript(() => {
    Storage.prototype.setItem = () => {
      throw Error("blocked");
    };
  });
  await page.goto(demo);
  await page.getByRole("button", { name: "Saved views" }).click();
  const panel = page.getByRole("dialog", { name: "Saved views" });
  await panel.getByLabel("View name").fill("Staging");
  await panel.getByRole("button", { name: "Save view" }).click();
  await expect(panel.getByRole("alert")).toContainText("not saved");
  await expect(panel.getByRole("button", { name: "Open Staging" })).toHaveCount(
    0,
  );
});
import {
  eightFilters,
  installSeed,
  issueOrder,
  queueQuery,
  rowIds,
} from "./refined-seed.js";
test("each server order returns exactly three stable pages without loading ahead", async ({
  page,
}) => {
  const { facts, reads } = await installSeed(page, "large");
  await page.goto("/?" + queueQuery);
  const sort = page.getByRole("combobox", { name: "Sort issues" });
  const more = page.getByRole("button", { name: "Load more" });
  for (const name of [
    "last-desc",
    "first-asc",
    "first-desc",
    "severity-desc",
    "events-desc",
    "events-asc",
    "last-asc",
  ]) {
    const expected = issueOrder(facts.groups, name);
    if (name !== "last-desc") await sort.selectOption(name);
    await expect.poll(() => rowIds(page)).toEqual(expected.slice(0, 50));
    expect(reads.at(-1)?.has("cursor")).toBe(false);
    const start = reads.length;
    await more.click();
    await expect.poll(() => rowIds(page)).toEqual(expected.slice(0, 100));
    expect(reads.length).toBe(start + 1);
    await more.click();
    await expect.poll(() => rowIds(page)).toEqual(expected);
    await expect(more).toHaveCount(0);
    expect(reads.length).toBe(start + 2);
    expect(reads.at(-1)?.get("asOf")).toEqual(reads.at(-2)?.get("asOf"));
  }
  expect(reads.length).toBe(21);
});
test("T12 distinguishes waiting, retention, resolution, filters and browser-only hiding", async ({
  page,
}) => {
  const { reads, requests } = await installSeed(page);
  await page.goto("/?project=empty");
  await expect(
    page.getByRole("heading", { name: "Waiting for your first event" }),
  ).toBeVisible();
  expect(reads.at(-1)?.get("limit")).toBe("1");
  const endpoint = "**/api/operator/projects/5/ingest-state";
  await page.getByRole("button", { name: "View integration guide" }).click();
  await expect(page.getByText(/process.env.SENTRY_DSN/)).toBeVisible();
  for (const state of ["unknown", "received"]) {
    await page.route(
      endpoint,
      (route) => route.fulfill({ json: { v: 1, state } }),
      { times: 1 },
    );
    const check = page.waitForResponse(endpoint);
    await page.getByRole("button", { name: "Check again" }).click();
    await check;
    await expect(
      page.getByRole("heading", { name: "No events in the retention period" }),
    ).toBeVisible();
    await expect(
      page.getByRole("button", { name: "View integration guide" }),
    ).toHaveCount(0);
  }
  await page.goto("/?project=done");
  await expect(
    page.getByRole("heading", { name: "No open issues" }),
  ).toBeVisible();
  await page.getByRole("button", { name: "Show all", exact: true }).click();
  await expect.poll(() => rowIds(page)).toHaveLength(1);
  await page.goto("/?" + queueQuery + "&query=no-such-event");
  await expect(
    page.getByRole("heading", { name: "No issues match these filters" }),
  ).toBeVisible();
  await page.getByRole("button", { name: "Clear filters" }).click();
  await expect(page).toHaveURL("/?" + queueQuery);
  await expect.poll(() => rowIds(page)).toHaveLength(13);
  await page.goto("/?" + eightFilters);
  await expect.poll(() => rowIds(page)).toHaveLength(8);
  await page.getByRole("checkbox", { name: /Select displayed/ }).check();
  await page.getByRole("button", { name: "Archive here" }).click();
  await expect(
    page.getByText("Loaded issues are hidden on this browser"),
  ).toBeVisible();
  await page.reload();
  await expect(
    page.getByText("Loaded issues are hidden on this browser"),
  ).toBeVisible();
  await page
    .getByRole("button", { name: "Hidden on this browser", exact: true })
    .click();
  await expect.poll(() => rowIds(page)).toHaveLength(8);
  await page.getByRole("checkbox", { name: /Select displayed/ }).check();
  await page.getByRole("button", { name: "Unarchive", exact: true }).click();
  await expect(
    page.getByRole("heading", { name: "No hidden issues in these results" }),
  ).toBeVisible();
  await page.getByRole("button", { name: "Show open issues" }).click();
  await expect.poll(() => rowIds(page)).toHaveLength(8);
  expect(requests.every((url) => !url.pathname.endsWith("/resolve"))).toBe(
    true,
  );
});
test("F02 preserves pending and committed search across the 350 ms threshold", async ({
  page,
}) => {
  await installSeed(page);
  await page.clock.install({ time: new Date("2026-07-30T11:59:00Z") });
  await page.clock.pauseAt(new Date("2026-07-30T12:00:00Z"));
  for (const delay of [0, 300, 349, 351, 600]) {
    for (const term of ["absent-needle", "TimeoutError"]) {
      const empty = term === "absent-needle";
      await page.goto(empty ? "/?" + queueQuery : demo);
      await expect.poll(() => rowIds(page)).toHaveLength(empty ? 13 : 4);
      const search = page.getByRole("searchbox", { name: "Search issues" });
      await search.fill(term);
      await page.clock.runFor(delay);
      await page.getByRole("button", { name: "Filters", exact: true }).click();
      const panel = page.getByRole("dialog", { name: "Filters" });
      await panel
        .getByRole("combobox", { name: "Time range" })
        .selectOption("30d");
      await panel.getByRole("button", { name: "Show issues" }).click();
      await page.clock.runFor(700);
      const applied = new URL(page.url()).searchParams;
      expect(applied.get("query")).toBe(term);
      expect(applied.get("window")).toBe("30d");
      await expect(search).toHaveValue(term);
      await expect(
        page.getByText(empty ? /^0 issues$/ : /^1 issue$/),
      ).toBeVisible();
      expect(await rowIds(page)).toEqual(empty ? [] : [42]);
    }
  }
});
test("F03 switching projects drops only uncommitted text and Back restores the previous commitment", async ({
  page,
}) => {
  const { reads } = await installSeed(page);
  await page.clock.install({ time: new Date("2026-07-30T11:59:00Z") });
  await page.clock.pauseAt(new Date("2026-07-30T12:00:00Z"));
  for (const delay of [70, 400]) {
    await page.goto("/?" + queueQuery);
    await expect.poll(() => rowIds(page)).toHaveLength(13);
    const search = page.getByRole("searchbox", { name: "Search issues" });
    await search.fill("absent-needle");
    await page.clock.runFor(delay);
    await page
      .getByRole("button", { name: "P".repeat(95), exact: true })
      .click();
    await page.clock.runFor(750);
    await expect.poll(() => rowIds(page)).toEqual([14]);
    expect(new URL(page.url()).searchParams.has("query")).toBe(false);
    await expect(search).toHaveValue("");
    await page.goBack();
    await expect(search).toHaveValue(delay > 350 ? "absent-needle" : "");
    await expect.poll(() => rowIds(page)).toHaveLength(delay > 350 ? 0 : 13);
  }
  const billing = reads.filter((q) => q.get("project") === "billing");
  expect(billing.length).toBe(2);
  expect(billing.every((query) => !query.has("query"))).toBe(true);
});
