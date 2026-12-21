import { expect, test, type Page } from "@playwright/test";
import { installSeed, queueQuery, rowIds } from "./refined-seed.js";

const links = (page: Page) => page.locator(".queue-row a");
const row = (page: Page, id: number) =>
  page.locator('[data-issue-row="' + String(id) + '"]');
const issues = (page: Page) =>
  page
    .getByRole("navigation", { name: "Breadcrumb" })
    .getByText("Issues", { exact: true });

test("U02 Issues, Back, Forward and a third-page return restore the queue and focused row", async ({
  page,
}) => {
  await page.setViewportSize({ width: 980, height: 700 });
  const { reads } = await installSeed(page, "large");
  const query = queueQuery + "&window=30d&sort=events-desc";
  await page.goto("/?" + query);
  await expect(links(page)).toHaveCount(50);
  for (const rank of [7, 8, 9, 106]) {
    if (rank > 100) {
      await page.getByRole("button", { name: "Load more" }).click();
      await expect(links(page)).toHaveCount(100);
      await page.getByRole("button", { name: "Load more" }).click();
      await expect(links(page)).toHaveCount(113);
    }
    const link = links(page).nth(rank - 1);
    const id = (await rowIds(page))[rank - 1]!;
    await row(page, id).getByRole("checkbox").check();
    await link.evaluate((el) => el.scrollIntoView({ block: "center" }));
    const before = (await link.boundingBox())!.y;
    await link.click();
    await expect(issues(page)).toBeVisible();
    const href = page.url();
    const count = reads.length;
    if (rank === 8) await page.goBack();
    else await issues(page).click();
    await expect(page).toHaveURL("/?" + query);
    await expect(row(page, id).getByRole("link")).toBeFocused();
    await expect(links(page)).toHaveCount(rank > 100 ? 113 : 50);
    expect(
      Math.abs((await link.boundingBox())!.y - before),
    ).toBeLessThanOrEqual(2);
    await expect(page.locator("[data-issue-checkbox]:checked")).toHaveCount(0);
    const restored = reads.slice(count);
    expect(restored).toHaveLength(rank > 100 ? 3 : 1);
    expect(
      restored.every((q) => q.get("asOf") === "2026-07-30T12:00:00.000Z"),
    ).toBe(true);
    await page.goForward();
    await expect(page).toHaveURL(href);
    await expect(issues(page)).toBeVisible();
    await page.goBack();
    await expect(row(page, id).getByRole("link")).toBeFocused();
  }
});

test("a removed anchor falls back to a neighbour without implicit selection", async ({
  page,
}) => {
  await installSeed(page);
  await page.goto("/?" + queueQuery);
  await expect(links(page)).toHaveCount(13);
  const ids = await rowIds(page);
  await links(page).nth(6).click();
  await expect(issues(page)).toBeVisible();
  // Another reader of the same browser profile hides the group while the detail is open.
  await page.evaluate(
    ({ marker }) => {
      const prefs = {
        v: 1,
        theme: "system",
        expanded: true,
        shortcuts: true,
        refresh: 30,
        favourites: [],
        recent: [],
        lastScope: null,
        views: [],
        archive: [marker],
      };
      localStorage.setItem("sentrybox.v1.live", JSON.stringify(prefs));
    },
    { marker: "shop-api#" + String(ids[6]) + "@2026-07-30T12:00:00.000Z/1" },
  );
  await page.reload();
  await expect(issues(page)).toBeVisible();
  await page.goBack();
  await expect(row(page, ids[6]!)).toHaveCount(0);
  await expect(row(page, ids[7]!).getByRole("link")).toBeFocused();
  await expect(page.locator("[data-issue-checkbox]:checked")).toHaveCount(0);
});

test("Quick look follows J and K while the previous preview is open", async ({
  page,
}) => {
  const { requests } = await installSeed(page);
  await page.goto("/?" + queueQuery);
  await expect(links(page)).toHaveCount(13);
  await page.evaluate(() => document.fonts.ready);
  const preview = page.getByRole("region", { name: "Quick look" });
  const lookups = () =>
    requests.filter((url) => url.pathname.endsWith("by-id"));
  expect(lookups()).toHaveLength(0);

  for (const [key, id, frame] of [
    ["j", 2, "run1"],
    ["j", 1, "handleWebhook"],
    ["j", 4, "run3"],
    ["k", 1, "handleWebhook"],
  ] as const) {
    const link = row(page, id).getByRole("link");
    await page.keyboard.press(key);
    await expect(link).toBeFocused();
    const top = await link.evaluate((el) => el.getBoundingClientRect().top);
    await expect(
      preview.getByText("shop-api#" + String(id), { exact: true }),
    ).toBeVisible();
    await expect(preview.getByRole("status")).toContainText(frame);
    await expect(link).toBeFocused();
    expect(await link.evaluate((el) => el.getBoundingClientRect().top)).toBe(
      top,
    );
  }
  expect(lookups()).toHaveLength(4);
  await page.keyboard.press("Escape");
  await expect(preview).toHaveCount(0);
  await expect(row(page, 1).getByRole("link")).toBeFocused();
  await page.keyboard.press("Enter");
  await expect(page).toHaveURL(/issue=1(&|$)/);
});

test("shortcuts follow native control boundaries, survive resize and can be disabled", async ({
  page,
}) => {
  await installSeed(page);
  await page.goto("/?" + queueQuery);
  await expect(links(page)).toHaveCount(13);
  await page.keyboard.press("j");
  await expect(links(page).first()).toBeFocused();
  await page.keyboard.press("j");
  await expect(links(page).nth(1)).toBeFocused();
  await page.keyboard.press("k");
  await page.keyboard.press("Space");
  await expect(page.locator("[data-issue-checkbox]").first()).toBeChecked();
  await page.keyboard.press("Shift+J");
  await expect(links(page).first()).toBeFocused();
  await page.keyboard.press("/");
  const search = page.getByRole("searchbox", { name: "Search issues" });
  await expect(search).toBeFocused();
  await page.keyboard.type("jk?");
  await expect(search).toHaveValue("jk?");
  await page.keyboard.press("Escape");
  await expect(search).toHaveValue("");
  await links(page).nth(8).focus();
  const focused = links(page).nth(8);
  for (const width of [390, 844, 1280]) {
    await page.setViewportSize({ width, height: 800 });
    await expect(focused).toBeFocused();
    await expect(focused).toBeInViewport();
  }
  await expect(page.getByRole("button", { name: "Account menu" })).toHaveCount(
    0,
  );
  await page.keyboard.press("?");
  const dialog = page.getByRole("dialog", { name: "Keyboard shortcuts" });
  await expect(dialog).toBeVisible();
  await page.keyboard.press("j");
  await page.keyboard.press("/");
  await expect(dialog.getByRole("button", { name: "Close" })).toBeFocused();
  await dialog
    .getByRole("checkbox", { name: /Enable single-key shortcuts/ })
    .uncheck();
  await page.keyboard.press("Escape");
  await expect(focused).toBeFocused();
  await page.keyboard.press("j");
  await expect(focused).toBeFocused();
  await page.getByRole("button", { name: "Keyboard shortcuts" }).click();
  await expect(dialog).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(
    page.getByRole("button", { name: "Keyboard shortcuts" }),
  ).toBeFocused();
});
