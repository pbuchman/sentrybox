import { test, expect, type Page } from "@playwright/test";
import { installSeed } from "./refined-seed.js";

async function mixedQueue(page: Page, extra: number, resolved = 1) {
  const { facts, issues } = await installSeed(page, "large");
  const first = issues.getById(facts.webhookId)!;
  const production = facts.groups[0]!.events.find(
    (e) => e.environment === "production",
  )!;
  if (extra) {
    issues.recordOccurrences(
      Array.from({ length: extra }, (_, i) => ({
        projectId: first.projectId,
        event: {
          ...production,
          id: (0x10000000 + i).toString(16).padStart(32, "0"),
        },
        fingerprint: {
          version: 1 as const,
          digest: first.fingerprint,
          explanation: first.fingerprintExplanation,
        },
        buildOutbox: () => {
          throw Error("Expected a repeated occurrence");
        },
      })),
    );
  }
  const visible = facts.groups.filter(
    (group) =>
      group.slug === "shop-api" &&
      group.events.some((e) => e.environment === "production"),
  );
  for (const group of visible.slice(0, resolved))
    issues.resolve(group.id, production.receivedAt);
}

const header = (page: Page) =>
  page.getByRole("columnheader", { name: "Issue selection" });
const button = (page: Page, name: string) =>
  page.getByRole("button", { name, exact: true });

async function checkHeader(
  page: Page,
  touch: boolean,
  selected: number,
  widths: number[],
) {
  const actions = header(page);
  const label = selected + " " + (selected < 10 ? "issues " : "") + "selected";
  for (const width of widths) {
    await page.setViewportSize({ width, height: touch ? 390 : 800 });
    await expect(actions.getByText(label, { exact: true })).toBeVisible();
    const box = await actions.evaluate((el) => {
      const bar = el.getBoundingClientRect(),
        parent = el.parentElement!.getBoundingClientRect();
      return {
        height: bar.height,
        header: parent.height,
        inside: bar.top >= parent.top && bar.bottom <= parent.bottom,
        fits: document.documentElement.scrollWidth <= innerWidth,
      };
    });
    const where = label + " at " + width + "px";
    expect.soft(box.height, where).toBeLessThanOrEqual(touch ? 46 : 40);
    expect.soft(box.header, where).toBeLessThanOrEqual(touch ? 46 : 40);
    expect.soft(box, where).toMatchObject({ inside: true, fits: true });
  }
}

async function checkControls(
  page: Page,
  touch: boolean,
  count: number,
  resolved: number,
) {
  const more = page.getByLabel("More group actions");
  if (touch) {
    const targets = header(page).locator("button:visible,summary:visible");
    expect(
      await targets.evaluateAll((nodes) =>
        nodes.every((el) => {
          const r = el.getBoundingClientRect();
          return r.width >= 44 && r.height >= 44;
        }),
      ),
    ).toBe(true);
    const rect = (await more.boundingBox())!;
    await page.touchscreen.tap(
      rect.x + rect.width / 2,
      rect.y + rect.height - 2,
    );
  } else {
    await button(page, "Resolve " + (count - resolved) + " issues").focus();
    await page.keyboard.press("Tab");
    await expect(more).toBeFocused();
    await page.keyboard.press("Enter");
  }
  const reopen =
    resolved === 1 ? "Reopen 1 issue" : "Reopen " + resolved + " issues";
  await expect(button(page, reopen)).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(more).toBeFocused();
  await page.keyboard.press("Tab");
  await expect(button(page, "Delete " + count + " issues")).toBeFocused();
  await page.keyboard.press("Enter");
  await expect(button(page, "Cancel")).toBeFocused();
  await page.keyboard.press("Escape");
  await expect(page.getByRole("dialog")).toHaveCount(0);
}

async function checkQueue(
  page: Page,
  touch: boolean,
  count: number,
  scope: string,
  resolved = 1,
) {
  const master = page.getByRole("checkbox", {
    name: /^Select displayed issues/,
  });
  const rows = page.locator("[data-issue-row]");
  const top = () =>
    rows.first().evaluate((el) => el.getBoundingClientRect().top);
  const scrollHome = () =>
    page.evaluate(() => window.scrollTo({ top: 0, behavior: "instant" }));
  await page.setViewportSize({ width: 761, height: touch ? 390 : 800 });
  // First seen breaks the last-activity tie at the first page boundary.
  const query = "/?project=shop-api&status=all&sort=first-desc";
  await page.goto(query + (count === 113 ? "" : "&environment=production"));
  await expect(rows).toHaveCount(50);
  await page.evaluate(() => document.fonts.ready);
  if (count > 50) {
    await button(page, "Load more").click();
    await expect(rows).toHaveCount(100);
    await button(page, "Load more").click();
    await expect(rows).toHaveCount(count);
  }
  await scrollHome();
  const firstY = await top();
  if (count === 50 && resolved === 1) {
    const boxes = page.locator("[data-issue-checkbox]");
    await boxes.first().check();
    await boxes.nth(8).click({ modifiers: ["Shift"] });
    await checkHeader(page, touch, 9, [761]);
    await expect(
      header(page).getByText("1 issue already resolved"),
    ).toBeVisible();
    await boxes.nth(9).check();
    await checkHeader(page, touch, 10, [761]);
    await expect(header(page).getByText("1 already resolved")).toBeVisible();
    await button(page, "Clear selection").click();
    await expect(master).toBeFocused();
  }
  if (touch) {
    await page.setViewportSize({ width: 390, height: 844 });
    await master.tap();
  } else await master.check();
  await scrollHome();
  await checkHeader(
    page,
    touch,
    count,
    [761, 763, 764, 768, 778, 779, 803, 804, 844, 761],
  );
  await expect(
    header(page).getByText(resolved + " already resolved"),
  ).toBeVisible();
  if (touch) {
    for (const width of [760, 390]) {
      await page.setViewportSize({ width, height: 844 });
      await expect(header(page)).toHaveCount(0);
      await expect(button(page, "Delete " + count + " issues")).toBeVisible();
    }
    await checkHeader(page, true, count, [761]);
  }
  await expect(header(page).getByText(scope, { exact: true })).toBeVisible();
  expect(await top()).toBe(firstY);
  await checkControls(page, touch, count, resolved);
}

for (const touch of [false, true]) {
  test.describe("mixed queue with " + (touch ? "touch" : "mouse"), () => {
    test.use({ hasTouch: touch });
    for (const colorScheme of ["light", "dark"] as const) {
      test(
        colorScheme + " fits filtered pages and full groups",
        async ({ page }) => {
          await page.emulateMedia({ colorScheme });
          await mixedQueue(page, 0);
          await checkQueue(page, touch, 50, "All 290 events · 242 match");
          await checkQueue(page, touch, 106, "All 458 events · 410 match");
          await checkQueue(page, touch, 113, "Full groups · 621 events");
        },
      );
      test(colorScheme + " fits two-digit skipped counts", async ({ page }) => {
        await page.emulateMedia({ colorScheme });
        await mixedQueue(page, 0, 12);
        await checkQueue(page, touch, 106, "All 458 events · 410 match", 12);
        await checkQueue(page, touch, 113, "Full groups · 621 events", 12);
      });
      test(colorScheme + " fits four-digit event counts", async ({ page }) => {
        await page.emulateMedia({ colorScheme });
        await mixedQueue(page, 1000);
        await checkQueue(page, touch, 50, "All 1290 events · 1242 match");
        await checkQueue(page, touch, 106, "All 1458 events · 1410 match");
      });
    }
  });
}
