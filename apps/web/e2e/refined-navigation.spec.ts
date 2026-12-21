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

const shopProjects = [
  { id: "1", slug: "shop-dev", name: "Shop DEV", enabled: true },
  { id: "2", slug: "shop-prod", name: "Shop PROD", enabled: true },
];
const projectButton = (page: Page, slug: string) =>
  page.locator('.project-link[title$=" · ' + slug + '"]');
const allProjects = (page: Page) =>
  page.getByRole("button", { name: "All projects", exact: true });
const chooser = (page: Page) =>
  page.getByRole("dialog", { name: "Choose projects" });

async function installProjects(page: Page, items = shopProjects) {
  await installSeed(page);
  await page.route("**/api/projects", (route) =>
    route.fulfill({ json: { items, canCreate: true } }),
  );
  await page.route("**/api/operator/project-counts", (route) =>
    route.fulfill({
      json: {
        v: 1,
        counts: Object.fromEntries(items.map((p) => [p.slug, Number(p.id)])),
      },
    }),
  );
}

test("T08.1 shares one complete aggregate with the chooser and keeps All projects pinned", async ({
  page,
}) => {
  await installProjects(page);
  let countRequests = 0;
  page.on("request", (request) => {
    if (new URL(request.url()).pathname === "/api/operator/project-counts")
      countRequests++;
  });
  await page.goto("/?scope=all&status=resolved");
  const allCount = allProjects(page).locator(".project-count");
  await expect(allCount).toHaveText("3");
  await expect(allProjects(page)).toHaveAttribute("aria-current", "page");
  await expect(
    projectButton(page, "shop-dev").locator(".project-count"),
  ).toHaveText("1");
  await expect(
    projectButton(page, "shop-prod").locator(".project-count"),
  ).toHaveText("2");
  await page.getByRole("button", { name: "Choose projects" }).press("Enter");
  await expect(chooser(page).locator(".project-all .project-count")).toHaveText(
    "3",
  );
  await expect(
    chooser(page).locator(".project-option .project-count"),
  ).toHaveText(["1", "2"]);
  await expect(
    chooser(page).getByText(/retained open issues.*hidden on this browser/i),
  ).toBeVisible();
  expect(countRequests).toBe(1);
  await page.keyboard.press("Escape");
  await projectButton(page, "shop-prod").click();
  await expect(page).toHaveURL("/?project=shop-prod&status=unresolved");
  await expect(projectButton(page, "shop-prod")).toHaveAttribute(
    "aria-current",
    "page",
  );
  await allProjects(page).press("Enter");
  await expect(page).toHaveURL("/?scope=all&status=unresolved");
  expect(countRequests).toBe(1);
});

test("T08.1 keeps retained issue counts when filtered and hidden on this browser", async ({
  page,
}) => {
  const { requests } = await installSeed(page);
  await page.goto("/?" + queueQuery + "&environment=staging&release=rev-0");
  await expect(links(page)).toHaveCount(3);
  const retained = projectButton(page, "shop-api").locator(".project-count");
  await expect(retained).toHaveText("13");
  await expect(allProjects(page).locator(".project-count")).toHaveText("15");
  await page.locator("[data-issue-checkbox]").first().check();
  await page.getByRole("button", { name: "Archive here" }).click();
  await expect(links(page)).toHaveCount(2);
  await expect(retained).toHaveText("13");
  expect(
    requests.filter((r) => r.pathname.endsWith("/project-counts")),
  ).toHaveLength(1);
});

for (const failed of [false, true]) {
  test(
    "T08.2 leaves missing counts blank on " +
      (failed ? "failure" : "partial data"),
    async ({ page }) => {
      await installProjects(page);
      await page.route("**/api/operator/project-counts", (route) =>
        route.fulfill({
          status: failed ? 503 : 200,
          json: { v: 1, counts: { "shop-dev": 0 } },
        }),
      );
      await page.goto("/?scope=all");
      await expect(allProjects(page).locator(".project-count")).toHaveText("—");
      await page.getByRole("button", { name: "Choose projects" }).click();
      await expect(
        chooser(page).getByText(/counts unavailable/i),
      ).toBeVisible();
      await expect(
        chooser(page).locator(".project-option .project-count"),
      ).toHaveText([failed ? "—" : "0", "—"]);
      await expect(
        projectButton(page, "shop-prod").locator(".project-count"),
      ).toHaveText("—");
    },
  );
}

test("T08.3 shows the full focused project above the filter controls", async ({
  page,
}) => {
  await page.setViewportSize({ width: 761, height: 406 });
  await installSeed(page, "large");
  await page.goto("/");
  await expect(links(page)).toHaveCount(50);
  await page.locator(".project-link").first().focus();
  const hint = page.getByRole("tooltip");
  await expect(hint).toHaveCSS("pointer-events", "none");
  // Hit-test the hint's paint order where the filter buttons overlap.
  expect(
    await hint.evaluate((element) => {
      const rect = element.getBoundingClientRect();
      element.style.pointerEvents = "auto";
      const above =
        document.elementFromPoint(rect.left + 32, rect.top + 16) === element;
      element.style.removeProperty("pointer-events");
      return above;
    }),
  ).toBe(true);
  await page.keyboard.press("Escape");
  await expect(hint).toHaveCount(0);
});

test("T08.3 keeps paired DEV and PROD abbreviations tied to their slugs when the catalogue changes", async ({
  page,
}) => {
  const marks = {
    "shop-dev": "SH-D",
    "shop-prod": "SH-P",
    "sales-dev": "SA-D",
    "sales-prod": "SA-P",
  };
  const items = Object.keys(marks).map((slug, index) => ({
    id: String(index + 1),
    name: "Shared service " + slug,
    slug,
    enabled: true,
  }));
  await installProjects(page, items);
  await page.goto("/?scope=all");
  const checkMarks = async () => {
    for (const [slug, mark] of Object.entries(marks)) {
      const shortcut = projectButton(page, slug);
      await expect(shortcut.locator(".project-avatar")).toHaveText(mark);
    }
  };
  await checkMarks();
  await page.getByRole("button", { name: "Collapse navigation" }).click();
  items.reverse();
  items.unshift({ id: "5", name: "Accounts", slug: "accounts", enabled: true });
  await expect(page.locator(".project-link").first()).toHaveAttribute(
    "title",
    "Accounts · accounts",
  );
  await checkMarks();
  await projectButton(page, "sales-prod").press("Enter");
  await expect(page).toHaveURL("/?project=sales-prod&status=unresolved");
});

const similar = Array.from({ length: 50 }, (_, i) => ({
  id: String(i + 1),
  slug: i < 2 ? shopProjects[i]!.slug : "shop-" + String(i),
  name:
    "Sklep " +
    "Łódź dział wysyłek ".repeat(4) +
    (i === 0 ? "DEV" : i === 1 ? "PROD" : String(i)),
  enabled: true,
}));

test("T08.3 distinguishes 50 similar projects in both rail sizes and keeps keyboard selection exact", async ({
  page,
}) => {
  await page.setViewportSize({ width: 761, height: 406 });
  await installProjects(page, similar);
  await page.goto("/?scope=all");
  const dev = projectButton(page, "shop-dev");
  const prod = projectButton(page, "shop-prod");
  await expect(dev.locator(".project-avatar")).toHaveText("DEV");
  await expect(prod.locator(".project-avatar")).toHaveText("PROD");
  const marks = await page
    .locator(".project-link .project-avatar")
    .allTextContents();
  expect(new Set(marks).size).toBe(50);
  await dev.hover();
  await expect(page.getByRole("tooltip")).toContainText(
    similar[0]!.name + " · shop-dev",
  );
  await page.getByRole("button", { name: "Collapse navigation" }).click();
  await expect(allProjects(page)).toBeInViewport();
  await expect(prod.locator(".project-avatar")).toBeInViewport();
  await prod.focus();
  await expect(page.getByRole("tooltip")).toContainText(
    similar[1]!.name + " · shop-prod",
  );
  await page.keyboard.press("Enter");
  await expect(page).toHaveURL("/?project=shop-prod&status=unresolved");
  await expect(prod).toHaveAttribute("aria-current", "page");
  await page.getByRole("button", { name: "Choose projects" }).press("Enter");
  const picker = chooser(page);
  await picker.getByRole("searchbox").fill("shop-dev");
  await picker.getByRole("button", { name: /^Favourite / }).press("Enter");
  await picker.getByRole("checkbox", { name: similar[0]!.name }).press("Space");
  await picker.getByRole("searchbox").clear();
  await expect(picker.locator(".project-option").first()).toContainText(
    "shop-dev",
  );
  await expect(picker.locator(".project-option").nth(1)).toContainText(
    "shop-prod · Recent",
  );
  await picker.getByRole("button", { name: "Apply" }).press("Enter");
  await expect(page).toHaveURL(
    "/?scope=set&project=shop-prod&project=shop-dev&status=unresolved",
  );
});

test.describe("T08.3 touch project selection", () => {
  test.use({
    hasTouch: true,
    isMobile: true,
    viewport: { width: 390, height: 844 },
  });
  test("distinguishes duplicate names in the native selector and preserves unique labels", async ({
    page,
  }) => {
    await installProjects(page, [
      ...shopProjects.map((project) => ({ ...project, name: "Shop" })),
      { id: "3", name: "Billing", slug: "billing", enabled: true },
      { id: "4", name: "Legacy", slug: "legacy", enabled: false },
    ]);
    await page.goto("/?scope=all");
    const selection = page.getByRole("combobox", { name: "Active project" });
    await expect(selection.locator("option")).toHaveText([
      "Select project",
      "Shop · shop-dev",
      "Shop · shop-prod",
      "Billing",
      "Legacy (disabled)",
    ]);
    for (const slug of ["shop-prod", "shop-dev"]) {
      await selection.selectOption({ label: "Shop · " + slug });
      await expect(page).toHaveURL("/?project=" + slug + "&status=unresolved");
      await expect(selection).toHaveValue(slug);
    }
  });
  test("shows the full Unicode name and slug and switches to the tapped project", async ({
    page,
  }) => {
    await installProjects(page, similar);
    await page.goto("/?scope=all");
    const selection = page.getByRole("combobox", { name: "Active project" });
    await expect(selection.locator("option:checked")).toHaveText(
      "Select project",
    );
    await page.getByRole("button", { name: "Choose projects" }).tap();
    const picker = chooser(page);
    await expect(picker).toBeVisible();
    expect(
      (await picker.locator(".project-all").boundingBox())!.height,
    ).toBeLessThanOrEqual(52);
    await picker.getByRole("searchbox").fill("shop-dev");
    const option = picker.locator(".project-option");
    await expect(option).toContainText(similar[0]!.name);
    await expect(option.locator("small")).toHaveText("shop-dev");
    await expect(option).toBeInViewport({ ratio: 1 });
    expect(await picker.evaluate((el) => el.scrollWidth - el.clientWidth)).toBe(
      0,
    );
    await option.getByRole("checkbox").tap();
    await picker.getByRole("button", { name: "Apply" }).tap();
    await expect(page).toHaveURL("/?project=shop-dev&status=unresolved");
    await allProjects(page).tap();
    await expect(page).toHaveURL("/?scope=all&status=unresolved");
  });
});
