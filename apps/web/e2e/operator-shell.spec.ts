import { expect, test, type Page } from "@playwright/test";
import type { Viewer } from "../src/api/session.js";
import { installSeed, queueQuery } from "./refined-seed.js";

test.use({ trace: "off", screenshot: "off", video: "off" });

const accountButton = (page: Page) =>
  page.getByRole("button", { name: "Account menu" });
const rows = (page: Page) => page.locator(".queue-row a");
const viewer = {
  email: "long.".repeat(12) + "name@example.test",
  name: "Sample Operator",
  picture: null,
};
async function installShell(
  page: Page,
  count: number,
  large = false,
  profile: Viewer = viewer,
) {
  await installSeed(page, large ? "large" : "queue");
  await page.route("**/auth/session", (route) =>
    route.fulfill({
      json: { mode: "google", csrf: "a".repeat(43), viewer: profile },
    }),
  );
  await page.route("**/auth/activity", (route) =>
    route.fulfill({ status: 204 }),
  );
  const items = Array.from({ length: count }, (_, i) => ({
    id: String(i + 1),
    slug: i === 0 ? "shop-api" : "project-" + String(i),
    name: "Synthetic " + "similar name ".repeat(5) + String(i),
    enabled: true,
  }));
  await page.route("**/api/projects", (route) =>
    route.fulfill({ json: { items, canCreate: true } }),
  );
  await page.route("**/api/operator/project-counts", (route) =>
    route.fulfill({
      json: {
        v: 1,
        counts: Object.fromEntries(
          items.map(({ slug }, i) => [slug, i === 0 ? (large ? 113 : 13) : 0]),
        ),
      },
    }),
  );
}

for (const count of [6, 50]) {
  test(`T04.1 short queue fits the viewport with ${count} projects`, async ({
    page,
  }) => {
    await installShell(page, count);
    await page.goto("/?" + queueQuery + "&environment=staging&release=rev-0");
    await expect(rows(page)).toHaveCount(3);
    await expect(page.locator(".project-link")).toHaveCount(count);
    await page.evaluate(() => document.fonts.ready);
    for (const [width, height] of [
      [1280, 800],
      [1440, 900],
      [1920, 930],
    ] as const) {
      await page.setViewportSize({ width, height });
      expect(
        await page.evaluate(
          () => document.documentElement.scrollHeight - innerHeight,
        ),
      ).toBeLessThanOrEqual(1);
      await expect(
        page.getByRole("link", { name: "SentryBox" }),
      ).toBeInViewport({ ratio: 1 });
      await expect(page.locator(".system-state")).toBeInViewport({ ratio: 1 });
      await expect(accountButton(page)).toBeInViewport({ ratio: 1 });
    }
  });

  test(`T04.2 long queue scrolls independently of ${count} projects`, async ({
    page,
  }) => {
    await page.setViewportSize({ width: 1280, height: 800 });
    await installShell(page, count, true);
    await page.goto("/?" + queueQuery);
    await expect(rows(page)).toHaveCount(50);
    const projects = page.locator(".project-navigation ul");
    await projects.locator(".project-link").last().scrollIntoViewIfNeeded();
    const railOffset = await projects.evaluate((el) => el.scrollTop);
    if (count === 50) expect(railOffset).toBeGreaterThan(0);
    expect(await page.evaluate(() => scrollY)).toBe(0);
    await page.getByRole("button", { name: "Load more" }).click();
    await expect(rows(page)).toHaveCount(100);
    const last = rows(page).last();
    await last.scrollIntoViewIfNeeded();
    expect(await page.evaluate(() => scrollY)).toBeGreaterThan(0);
    await expect(last).toBeInViewport({ ratio: 1 });
    await expect(accountButton(page)).toBeInViewport({ ratio: 1 });
    const before = (await last.boundingBox())!.y;
    await last.click();
    await expect(
      page.getByRole("navigation", { name: "Breadcrumb" }),
    ).toBeVisible();
    await expect(accountButton(page)).toBeInViewport({ ratio: 1 });
    await page.goBack();
    await expect(rows(page)).toHaveCount(100);
    await expect(last).toBeFocused();
    expect(
      Math.abs((await last.boundingBox())!.y - before),
    ).toBeLessThanOrEqual(2);
    expect(await projects.evaluate((el) => el.scrollTop)).toBe(railOffset);
  });
}

const button = (page: Page, name: string) =>
  page.getByRole("button", { name, exact: true });
const dialog = (page: Page, name: string) =>
  page.getByRole("dialog", { name, exact: true });

test("T04.3 shows initials on image failure and the full address in Account, even when collapsed", async ({
  page,
}) => {
  const picture = "https://lh3.googleusercontent.com/a/synthetic";
  await installShell(page, 50, false, { ...viewer, picture });
  const request = page.waitForRequest(picture);
  await page.route(picture, (route) =>
    route.fulfill({ contentType: "image/png", body: "invalid" }),
  );
  await page.goto("/?" + queueQuery);
  await expect(accountButton(page)).toContainText("SO");
  expect((await request).headers()["referer"]).toBeUndefined();
  await button(page, "Collapse navigation").click();
  await expect(accountButton(page)).toBeInViewport({ ratio: 1 });
  await expect(
    accountButton(page).getByText("SO", { exact: true }),
  ).toBeVisible();
  await accountButton(page).click();
  await button(page, "Settings").click();
  await expect(
    dialog(page, "Settings").getByText(viewer.email, { exact: true }),
  ).toBeVisible();
  await button(page, "Sessions").click();
  await expect(button(page, "Log out everywhere")).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(accountButton(page)).toBeFocused();
});

for (const viewport of [
  { width: 320, height: 640, scale: 1 },
  { width: 640, height: 400, scale: 2 },
  { width: 960, height: 465, scale: 2 },
]) {
  const { width, height, scale } = viewport;
  test.describe(`T04.3 ${width}×${height} CSS pixels at ${scale}×`, () => {
    // At 200% browser zoom, a desktop has half as many CSS pixels on each axis.
    test.use({ viewport: { width, height }, deviceScaleFactor: scale });
    test("account and menu stay reachable on both routes without horizontal scrolling", async ({
      page,
    }) => {
      await installShell(page, 50, false, { ...viewer, name: null });
      await page.goto("/?" + queueQuery);
      await expect(rows(page).first()).toBeVisible();
      for (const route of ["queue", "detail"]) {
        if (route === "detail") {
          await rows(page).first().click();
          await expect(
            page.getByRole("navigation", { name: "Breadcrumb" }),
          ).toBeVisible();
        }
        await expect(accountButton(page)).toBeInViewport({ ratio: 1 });
        await accountButton(page).click();
        await expect(dialog(page, "Account menu")).toBeInViewport({ ratio: 1 });
        for (const name of [
          "Settings",
          "Appearance",
          "Keyboard shortcuts",
          "Log out",
        ]) {
          await button(page, name).click({ trial: true });
        }
        await button(page, "Settings").click();
        const account = dialog(page, "Settings");
        await expect(
          account.getByText(viewer.email, { exact: true }),
        ).toBeInViewport({ ratio: 1 });
        expect(
          await account.evaluate((el) => el.scrollWidth - el.clientWidth),
        ).toBe(0);
        await page.keyboard.press("Escape");
        await expect(accountButton(page)).toBeFocused();
        expect(
          await page.evaluate(
            () => document.documentElement.scrollWidth - innerWidth,
          ),
        ).toBe(0);
      }
    });
  });
}

test("T04.4 keyboard and pointer dismiss only the active layer and restore focus", async ({
  page,
}) => {
  await installShell(page, 6);
  await page.goto("/?" + queueQuery);
  await expect(rows(page)).toHaveCount(13);
  const trigger = accountButton(page);
  await trigger.focus();
  await page.keyboard.press("Enter");
  await expect(button(page, "Settings")).toBeFocused();
  await page.keyboard.press("Tab");
  await expect(button(page, "Appearance")).toBeFocused();
  await page.keyboard.press("Enter");
  const settings = dialog(page, "Settings");
  await expect(settings).toBeVisible();
  await expect(button(page, "Preferences")).toHaveAttribute(
    "aria-pressed",
    "true",
  );
  await page.getByRole("radio", { name: "Dark" }).check();
  await expect(page.locator("html")).toHaveAttribute("data-theme", "dark");
  await page.keyboard.press("Escape");
  await expect(trigger).toBeFocused();
  await trigger.click();
  await button(page, "Settings").click();
  await button(page, "Preferences").click();
  await expect(page.getByRole("radio", { name: "Dark" })).toBeChecked();
  await button(page, "Close settings").click();
  await expect(trigger).toBeFocused();
  await trigger.click();
  await button(page, "Keyboard shortcuts").click();
  const help = dialog(page, "Keyboard shortcuts");
  await expect(help).toBeVisible();
  await page.keyboard.press("j");
  await page.keyboard.press("/");
  await page.keyboard.press("?");
  await expect(page.getByRole("dialog")).toHaveCount(1);
  await expect(help.getByRole("button", { name: "Close" })).toBeFocused();
  await page.keyboard.press("Escape");
  await expect(trigger).toBeFocused();
  await trigger.click();
  await page.mouse.click(600, 300);
  await expect(trigger).toBeFocused();
  await page.keyboard.press("?");
  await expect(help).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(trigger).toBeFocused();
  await trigger.click();
  await page.keyboard.press("Escape");
  await expect(trigger).toBeFocused();
  await expect(page).toHaveURL("/?" + queueQuery);
});

test("T04.3 account actions remain available when the project catalogue or issue is unavailable", async ({
  page,
}) => {
  await installShell(page, 6);
  await page.route("**/api/projects", (route) =>
    route.fulfill({ status: 503 }),
  );
  await page.goto("/?" + queueQuery);
  await expect(
    page.getByRole("alert", { name: "Projects are unavailable" }),
  ).toBeVisible();
  await accountButton(page).click();
  await expect(button(page, "Log out")).toBeVisible();
  await page.keyboard.press("Escape");
  await page.goto("/?" + queueQuery + "&issue=999");
  await expect(
    page.getByRole("heading", { name: "Issue no longer available" }),
  ).toBeVisible();
  await accountButton(page).click();
  await expect(button(page, "Log out")).toBeVisible();
});

test("T04.1 opening All projects keeps the queue visible below the operator navigation", async ({
  page,
}) => {
  await installSeed(page);
  await page.route("**/auth/session", (route) =>
    route.fulfill({ json: { mode: "google", csrf: "a".repeat(43), viewer } }),
  );
  for (const [width, height, minimum] of [
    [1280, 800, 8],
    [1440, 900, 9],
    [390, 844, 3],
  ] as const) {
    await page.setViewportSize({ width, height });
    await page.goto("/");
    await expect(page).toHaveURL("/?scope=all&status=unresolved");
    await expect(rows(page).first()).toBeVisible();
    await page.evaluate(() => document.fonts.ready);
    const metrics = await page.locator(".queue-row").evaluateAll((els) => {
      const boxes = els.map((el) => el.getBoundingClientRect());
      return {
        first: boxes[0]!.top,
        visible: boxes.filter((r) => r.top >= 0 && r.bottom <= innerHeight)
          .length,
        overflow: document.documentElement.scrollWidth - innerWidth,
      };
    });
    if (width >= 1280) expect(metrics.first).toBeLessThanOrEqual(220);
    expect(metrics.visible).toBeGreaterThanOrEqual(minimum);
    expect(metrics.overflow).toBe(0);
  }
});

test("T06.3 and T09.1 keep one aggregate restriction inside the heading at narrow widths", async ({
  page,
}) => {
  await installSeed(page);
  for (const [query, label] of [
    ["scope=all", "All projects"],
    ["scope=set&project=shop-api&project=billing", "shop-api, billing"],
  ] as const) {
    await page.goto("/?" + query);
    await expect(rows(page).first()).toBeVisible();
    await page.evaluate(() => document.fonts.ready);
    const main = page.getByRole("main");
    const header = main.locator(".issues-heading");
    const note = "Select one project to make changes";
    await expect(main.getByText(label, { exact: true })).toHaveCount(1);
    await expect(main.getByText(note, { exact: true })).toHaveCount(1);
    await expect(main.getByText(/Read only/)).toHaveCount(0);
    for (const [width, height] of [
      [1280, 800],
      [640, 400],
      [390, 844],
      [320, 568],
    ] as const) {
      await page.setViewportSize({ width, height });
      await expect(header.getByText(label, { exact: true })).toBeInViewport({
        ratio: 1,
      });
      await expect(header.getByText(note, { exact: true })).toBeInViewport({
        ratio: 1,
      });
      const fits = await header
        .locator(".project-context")
        .evaluate(
          (context) =>
            [context, ...context.children].every(
              (el) =>
                el.scrollWidth <= el.clientWidth &&
                el.scrollHeight <= el.clientHeight,
            ) && document.documentElement.scrollWidth <= innerWidth,
        );
      expect(fits, label + " at " + String(width)).toBe(true);
    }
  }
});

test("T04.3 Settings keeps focus when the pending issue finishes loading", async ({
  page,
}) => {
  await installShell(page, 6);
  const pending = Promise.withResolvers<void>();
  const release = Promise.withResolvers<void>();
  await page.route("**/api/issues/1?view=operator", async (route) => {
    pending.resolve();
    await release.promise;
    await route.fallback();
  });
  await page.goto("/?" + queueQuery + "&issue=1");
  await pending.promise;
  try {
    await expect(page.getByText("Loading issue evidence…")).toBeVisible();
    await accountButton(page).click();
    await button(page, "Settings").click();
    await expect(button(page, "Close settings")).toBeFocused();
  } finally {
    release.resolve();
  }
  await expect(page.locator("main.detail-page")).toBeVisible();
  await expect(dialog(page, "Settings")).toBeVisible();
  await expect(button(page, "Close settings")).toBeFocused();
  await page.keyboard.press("Escape");
  await expect(accountButton(page)).toBeFocused();
});

test("T04.3 the delete confirmation stays interactive outside the inert account shell", async ({
  page,
}) => {
  await installShell(page, 6);
  await page.goto("/?" + queueQuery + "&issue=1");
  const shell = page.locator(".product-shell");
  const more = page.getByLabel("More issue actions");
  await more.click();
  await button(page, "Delete permanently").click();
  await expect(shell).toHaveJSProperty("inert", true);
  await expect(button(page, "Cancel")).toBeFocused();
  await page.keyboard.press("Escape");
  await expect(shell).toHaveJSProperty("inert", false);
  await expect(more).toBeFocused();
  await accountButton(page).click();
  await expect(button(page, "Settings")).toBeFocused();
});

test("T08.3 keeps the account accessible at a short desktop height with 50 project shortcuts", async ({
  page,
}) => {
  await page.setViewportSize({ width: 761, height: 406 });
  await installShell(page, 50, true);
  await page.goto("/?" + queueQuery);
  await expect(rows(page)).toHaveCount(50);
  for (const action of ["Collapse navigation", "Expand navigation"]) {
    const last = page.locator(".project-link").last();
    await last.focus();
    await expect(last).toBeInViewport({ ratio: 1 });
    await expect(page.getByRole("tooltip")).toContainText(" · project-49");
    await expect(page.getByRole("tooltip")).toBeInViewport({ ratio: 1 });
    await expect(accountButton(page)).toBeInViewport({ ratio: 1 });
    await expect(button(page, "All projects")).toBeInViewport({ ratio: 1 });
    await accountButton(page).press("Enter");
    await expect(page.locator(".project-hint[role=tooltip]")).toHaveCount(0);
    await expect(button(page, "Settings")).toBeInViewport({ ratio: 1 });
    await page.keyboard.press("Escape");
    await button(page, action).click();
  }
});
