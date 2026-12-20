import { expect, test, type Page, type TestInfo } from "@playwright/test";
import { installSeed } from "./refined-seed.js";

const fixture = "http://127.0.0.1:4174/?project=intexuraos&issue=41";
const position = (n: number) => "fixture-41-" + String(n - 1);
const selected = (page: Page) =>
  page.getByLabel("Selected occurrence metadata");
const frames = (page: Page) =>
  page.getByRole("list", { name: "Application stack frames" });
const heading = (page: Page) => page.getByRole("heading", { level: 1 });
async function measure(page: Page, n: number, origin: string, info: TestInfo) {
  const { width, height } = page.viewportSize()!;
  await expect(
    selected(page).getByText(position(n), { exact: true }),
  ).toBeVisible();
  await expect(heading(page)).toBeFocused();
  await expect(frames(page)).toBeVisible();
  await page.evaluate(() => document.fonts.ready);
  const metrics = await page.evaluate(() => {
    const rows = Array.from(
      document.querySelectorAll('[aria-label="Application stack frames"] > li'),
      (el) => el.getBoundingClientRect(),
    );
    const selected = document
      .querySelector('[aria-label="Selected occurrence metadata"]')!
      .getBoundingClientRect();
    const next = document
      .querySelector(".breadcrumb-list")!
      .getBoundingClientRect();
    return {
      y: rows[0]!.y,
      complete: rows.filter((r) => r.top >= 0 && r.bottom <= innerHeight)
        .length,
      selectedVisible: selected.top >= 0 && selected.bottom <= innerHeight,
      next: next.top,
      overflow: document.documentElement.scrollWidth - innerWidth,
      scrollY,
    };
  });
  if (n === 75 && origin === "direct")
    await page.screenshot({
      path: info.outputPath("evidence-" + String(width) + ".png"),
    });
  console.log(JSON.stringify({ width, height, n, origin, ...metrics }));
  expect(metrics.scrollY).toBe(0);
  expect(metrics.y).toBeLessThanOrEqual(width === 390 ? 700 : 340);
  expect(metrics.selectedVisible).toBe(true);
  expect(metrics.overflow).toBe(0);
  if (width !== 390) {
    expect(metrics.complete).toBeGreaterThanOrEqual(2);
    expect(metrics.next).toBeLessThan(height);
  }
  const jump = page.getByRole("button", { name: "Jump to stack" });
  let tabs = 0;
  while (
    tabs < 6 &&
    !(await jump.evaluate((el) => el === document.activeElement))
  ) {
    await page.keyboard.press("Tab");
    tabs++;
  }
  await expect(jump).toBeFocused();
  await page.keyboard.press("Enter");
  await expect(page.getByRole("region", { name: "Stack trace" })).toBeFocused();
  console.log("Tab presses from heading to stack jump", tabs);
}
for (const [width, height] of [
  [1280, 800],
  [1440, 900],
  [390, 844],
] as const) {
  test(
    "V03 V08 direct and chosen occurrence geometry and keyboard access at " +
      String(width),
    async ({ page }, info) => {
      await page.setViewportSize({ width, height });
      const outgoing: string[] = [];
      page.on("request", (request) => {
        const url = new URL(request.url());
        if (url.hostname !== "127.0.0.1") outgoing.push(url.hostname);
      });
      for (const n of [1, 31, 75, 140]) {
        await page.goto(fixture + "&event=" + position(n));
        await measure(page, n, "direct", info);
        await expect(
          page.getByText("TypeError: Cannot read properties of undefined", {
            exact: true,
          }),
        ).toHaveCount(1);
        await expect(
          page.getByText("The operation did not complete successfully.", {
            exact: true,
          }),
        ).toBeVisible();
        await expect(frames(page).locator(".frame-function")).toHaveText([
          "processRequest",
          "handleWebhook",
        ]);
        await page.getByRole("button", { name: "Older", exact: true }).click();
        await expect(
          selected(page).getByText(position(n + 1), { exact: true }),
        ).toBeVisible();
        await page
          .getByRole("button", { name: "History", exact: true })
          .click();
        await page.keyboard.press("ArrowUp");
        await page.keyboard.press("Enter");
        await measure(page, n, "selected", info);
      }
      expect(outgoing).toEqual([]);
    },
  );
}

test.describe("touch laptops", () => {
  test.use({ hasTouch: true, colorScheme: "dark" });
  test("V08 preserves the frame budget and 44px event controls with a coarse pointer", async ({
    page,
  }, info) => {
    for (const [width, height] of [
      [1280, 800],
      [1440, 900],
    ] as const) {
      await page.setViewportSize({ width, height });
      await page.goto(fixture + "&event=" + position(75));
      expect(
        await page.evaluate(() => matchMedia("(pointer: coarse)").matches),
      ).toBe(true);
      await measure(page, 75, "direct", info);
      const controls = page
        .getByRole("complementary", { name: "Occurrences" })
        .locator("button, a");
      await expect(controls).toHaveCount(7);
      const smallest = await controls.evaluateAll((elements) =>
        Math.min(
          ...elements.map((el) => {
            const box = el.getBoundingClientRect();
            return Math.min(box.width, box.height);
          }),
        ),
      );
      expect(smallest).toBeGreaterThanOrEqual(44);
    }
  });

  test("V08 leaves room for the frame when the event is outside the filters", async ({
    page,
  }) => {
    await page.setViewportSize({ width: 1280, height: 800 });
    await installSeed(page);
    await page.goto("/?project=shop-api&environment=staging&release=rev-0");
    await page.getByRole("link", { name: /^shop-api#1 ·/ }).tap();
    await page.getByRole("button", { name: "All events", exact: true }).tap();
    await page.getByRole("button", { name: "Latest", exact: true }).tap();
    await expect(page.getByText("Outside the current filters")).toBeVisible();
    await expect(selected(page)).toContainText("later");
    await page.evaluate(() => document.fonts.ready);
    const first = frames(page).getByRole("listitem").first();
    await expect(first).toContainText("handleWebhook");
    expect(
      await first.evaluate((el) => el.getBoundingClientRect().top),
    ).toBeLessThanOrEqual(340);
    await page.getByRole("button", { name: "Return to matches" }).tap();
    await expect(selected(page)).toContainText("rev-0");
  });
});

test.describe("phone evidence", () => {
  const portrait = { width: 390, height: 844 };
  test.use({
    viewport: portrait,
    isMobile: true,
    hasTouch: true,
    deviceScaleFactor: 3,
  });

  test("V08 keeps the selected frame in view outside filters after reload and rotation", async ({
    page,
  }) => {
    // Fractional UTC seconds can put the service on the next line.
    const { facts } = await installSeed(
      page,
      "queue",
      new Date("2026-07-30T12:00:00.485Z"),
    );
    const [latest, match] = facts.groups.find(
      (group) => group.id === 1,
    )!.events;
    const scope = page.getByText("Outside the current filters", {
      exact: true,
    });
    const button = (name: string) =>
      page.getByRole("button", { name, exact: true });
    const checkOutside = async () => {
      await expect(selected(page)).toContainText(latest!.id);
      await expect(selected(page)).toContainText("later");
      await expect(selected(page)).toContainText("12:00:00.485 UTC");
      await expect(scope).toBeInViewport();
      await expect(button("Resolve")).toHaveAccessibleDescription(
        "Resolve affects all 143 events in this group. 95 events do not match the filters.",
      );
      await expect(
        page.getByText("48 of 143 retained events match"),
      ).toBeInViewport();
      const first = frames(page).getByRole("listitem").first();
      await expect(first).toContainText("handleWebhook");
      await page.evaluate(() => document.fonts.ready);
      expect(await page.evaluate(() => window.scrollY)).toBe(0);
      expect(
        await first.evaluate((el) => el.getBoundingClientRect().top),
      ).toBeLessThanOrEqual(700);
      await expect(first).toBeInViewport({ ratio: 1 });
      const back = await button("Return to matches").boundingBox();
      expect(Math.min(back!.width, back!.height)).toBeGreaterThanOrEqual(44);
    };

    await page.goto("/?project=shop-api&environment=staging&release=rev-0");
    await page.getByRole("link", { name: /^shop-api#1 ·/ }).tap();
    await expect(selected(page)).toContainText(match!.id);
    await button("All events").tap();
    await button("Latest").tap();
    await checkOutside();
    await page.reload();
    await checkOutside();
    await page.setViewportSize({ width: 844, height: 390 });
    await expect(selected(page)).toContainText(latest!.id);
    await page.setViewportSize(portrait);
    await checkOutside();
    await button("Return to matches").tap();
    await expect(selected(page)).toContainText(match!.id);
    await expect(scope).toHaveCount(0);
  });
});

test("V08 outside-filter counts still fit when a 390px viewport reserves a scrollbar", async ({
  page,
}) => {
  // 390 CSS pixels minus a classic 15px scrollbar. Headless browsers
  // normally hide the scrollbar, so exercise the actual available width.
  await page.setViewportSize({ width: 375, height: 844 });
  const { facts } = await installSeed(
    page,
    "queue",
    new Date("2026-07-30T12:00:00.485Z"),
  );
  const events = facts.groups.find((group) => group.id === 1)!.events;
  const latest = events[0]!;
  const match = events[1]!;
  const period = (from: string) =>
    new URLSearchParams({ window: "custom", from, to: match.occurredAt });
  const button = (name: string) =>
    page.getByRole("button", { name, exact: true });
  for (const [filters, count] of [
    ["environment=staging&release=rev-0", 48],
    [period(match.occurredAt), 1],
    [period(events.at(-1)!.occurredAt), 142],
  ] as const) {
    await page.goto("/?project=shop-api&issue=1&" + filters.toString());
    await expect(selected(page)).toContainText(match.id);
    await button("All events").click();
    await button("Latest").click();
    await expect(selected(page)).toContainText(latest.id);
    await expect(
      page.getByText("Outside the current filters"),
    ).toBeInViewport();
    await expect(
      page.getByText(
        `${count} of 143 retained events ${count === 1 ? "matches" : "match"}`,
        { exact: true },
      ),
    ).toBeInViewport();
    const first = frames(page).getByRole("listitem").first();
    await expect(first).toContainText("handleWebhook");
    await page.evaluate(() => document.fonts.ready);
    expect(await page.evaluate(() => window.scrollY)).toBe(0);
    expect
      .soft((await first.boundingBox())!.y, `${count} matches`)
      .toBeLessThanOrEqual(700);
    const back = await button("Return to matches").boundingBox();
    expect(Math.min(back!.width, back!.height)).toBeGreaterThanOrEqual(44);
    await button("Return to matches").click();
    await expect(selected(page)).toContainText(match.id);
    await expect(page.getByText("Outside the current filters")).toHaveCount(0);
  }
});

test("V02 before the split leaves 240px for a path, move the full source and line below", async ({
  page,
}) => {
  const { facts } = await installSeed(page);
  const long = facts.groups.find((g) =>
    g.events[0]?.title.includes("Long message 11"),
  )!;
  await page.goto("/?project=shop-api&issue=" + String(long.id));
  await expect(frames(page)).toBeVisible();
  const row = frames(page).getByRole("listitem").first();
  for (const width of [
    320, 390, 759, 760, 761, 768, 805, 831, 832, 980, 1280, 1440,
  ]) {
    await page.setViewportSize({ width, height: 800 });
    for (const name of ["run11", "Zażółć_gęślą_jaźń_".repeat(10)]) {
      await row.locator(".frame-function").evaluate((el, value) => {
        el.textContent = value;
      }, name);
      const result = await row.evaluate((el) => {
        const fn = el.querySelector(".frame-function")!.getBoundingClientRect();
        const file = el
          .querySelector(".frame-location")!
          .getBoundingClientRect();
        return {
          split: file.y < fn.bottom,
          available: file.width,
          overflow: document.documentElement.scrollWidth - innerWidth,
        };
      });
      console.log(JSON.stringify({ width, length: name.length, ...result }));
      expect(result.overflow).toBe(0);
      if (result.split) expect(result.available).toBeGreaterThanOrEqual(240);
      await expect(row.locator(".source-tail")).toHaveText("job.ts:119:9");
      const tail = await row.locator(".source-tail").boundingBox();
      expect(tail!.height).toBeLessThan(28);
      expect(
        (await row.locator(".frame-location").textContent())?.match(/żółć/g),
      ).toHaveLength(50);
    }
  }
});

test("U05 exact seconds cross midnight, unknown timestamps stay unknown, fallback logs stay local", async ({
  page,
}) => {
  const { facts } = await installSeed(page);
  const source = facts.groups.find((g) =>
    g.events[0]?.title.includes("Long message 11"),
  )!;
  const requests: string[] = [];
  page.on("request", (req) => {
    if (new URL(req.url()).hostname !== "127.0.0.1") requests.push("external");
  });
  await page.goto("/?project=shop-api&issue=" + String(source.id));
  const logs = page.getByRole("region", { name: "Matching logs" });
  await expect(logs).toContainText("Time and message fallback");
  await expect(logs).toContainText("2026-07-30");
  await expect(logs).toContainText("UTC");
  await expect(logs.locator("code")).toContainText("Long message 11");
  await expect(logs.getByRole("link")).toHaveCount(0);
  await page.context().grantPermissions(["clipboard-read", "clipboard-write"], {
    origin: new URL(page.url()).origin,
  });
  await logs.getByRole("button", { name: "Copy query" }).click();
  await expect(logs.getByRole("status")).toHaveText("Log query copied.");
  expect(await page.evaluate(() => navigator.clipboard.readText())).toBe(
    await logs.locator("code").textContent(),
  );
  await page.getByRole("button", { name: "Show 4 more" }).click();
  const crumbs = page.locator(".breadcrumb-list li");
  await expect(crumbs).toHaveCount(10);
  for (let i = 0; i < 9; i++) {
    const stamp = new Date(
      Date.parse("2026-07-29T23:59:40Z") + 5000 * i,
    ).toISOString();
    const time = crumbs.nth(i).locator("time");
    await expect(time).toHaveAttribute("datetime", stamp);
    // Native time exposes its content in the accessibility tree.
    expect(await time.ariaSnapshot()).toContain(stamp);
    await expect(time.locator('[aria-hidden="true"]')).toHaveText(
      stamp.slice(0, 10) + " " + stamp.slice(11, 19) + " UTC",
    );
    if (i === 0 || i === 4)
      await expect(time).toContainText(stamp.slice(0, 10));
  }
  await expect(crumbs.last()).toContainText("No timestamp");
  expect(requests).toEqual([]);
  const missing = facts.groups.find((g) => g.events[0]?.serverName === null)!;
  await page.goto("/?project=shop-api&issue=" + String(missing.id));
  await expect(
    page.getByText(/SDK did not mark an application frame/),
  ).toBeVisible();
  await expect(frames(page)).toHaveCount(0);
  const truncated = facts.groups.find((g) => g.events[0]?.truncated)!;
  await page.goto("/?project=shop-api&issue=" + String(truncated.id));
  await expect(page.getByText(/reached a retention limit/)).toBeVisible();
  await page.getByText("Raw event data").click();
  await expect(page.locator(".raw-event code")).toContainText(
    "truncationReasons",
  );
});

test("Dark evidence, application order, libraries, tags, extras and issue delivery", async ({
  page,
}, info) => {
  await page.emulateMedia({ colorScheme: "dark" });
  await page.goto(fixture + "&event=" + position(75));
  await expect(frames(page)).toBeVisible();
  await page.screenshot({ path: info.outputPath("dark-evidence.png") });
  const library = page.getByRole("list", { name: "Library stack frames" });
  await expect(library).toHaveCount(0);
  await page.getByText("Library frames").click();
  await expect(library).toContainText("dispatch");
  await page.getByText("Tags, context & extras").click();
  await expect(
    page.locator(".code-grid").getByText(/"region": "home-dev"/),
  ).toBeVisible();
  await expect(page.locator(".code-grid")).toContainText("REDACTED");
  await page.goto("http://127.0.0.1:4174/?project=intexuraos&issue=42");
  const summary = page.locator("summary").filter({ hasText: "Delivery" });
  await expect(summary).toContainText("1 failed");
  await expect(summary).toContainText("Issue");
});
