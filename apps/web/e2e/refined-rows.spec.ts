import { writeFile } from "node:fs/promises";
import { test, expect, type Locator, type Page } from "@playwright/test";
import {
  installSeed,
  queueQuery,
  eightFilters,
  issueOrder,
  rowIds,
} from "./refined-seed.js";

const issueLinks = (page: Page) => page.locator('a[href*="issue="]');
const master = (page: Page) =>
  page.getByRole("checkbox", { name: /^Select displayed issues/ });
const forIssue = (page: Page, id: number) =>
  page.locator('[data-issue-checkbox="' + String(id) + '"]');
async function ready(page: Page, query = queueQuery) {
  await page.goto("/?" + query);
  await expect(issueLinks(page).first()).toBeVisible();
  await page.evaluate(() => document.fonts.ready);
}
async function measure(page: Page) {
  return issueLinks(page).evaluateAll((links) => {
    const bar = document.querySelector(".issue-selection-actions");
    const bottom =
      bar && getComputedStyle(bar).position === "fixed"
        ? bar.getBoundingClientRect().top
        : innerHeight;
    const rects = links.map((link) =>
      link
        .closest("tr,article,[role=row],[role=article]")!
        .getBoundingClientRect(),
    );
    return {
      names: links.map((link) => link.getAttribute("aria-label")),
      firstY: rects[0]!.y,
      complete: rects.filter(
        (r) => r.height > 0 && r.y >= 0 && r.bottom <= bottom,
      ).length,
      width: document.documentElement.scrollWidth,
      height: rects[0]!.height,
    };
  });
}
async function hit(page: Page, target: Locator) {
  const box = await target.evaluate((el) => {
    const r = el.getBoundingClientRect(),
      x = r.x + r.width / 2,
      y = r.top + r.height / 2;
    const top = document.elementFromPoint(x, y);
    return {
      x,
      y,
      tag: top?.tagName,
      type: top?.getAttribute("type"),
      correct: el === top,
      withinRail: Boolean(top?.closest(".project-rail")),
    };
  });
  expect(box).toMatchObject({
    correct: true,
    tag: "INPUT",
    type: "checkbox",
    withinRail: false,
  });
  await page.mouse.click(box.x, box.y);
  await expect(target).toBeChecked();
  await expect(target).toBeFocused();
  await page.keyboard.press("Space");
  await expect(target).not.toBeChecked();
  expect(new URL(page.url()).searchParams.get("project")).toBe("shop-api");
  return box;
}

test("F01 master and visible rows own their centres beside both long names", async ({
  page,
}, info) => {
  await installSeed(page);
  await ready(page);
  const hits = [];
  for (const width of [761, 768, 1280, 1440, 1462, 1463, 1920]) {
    await page.setViewportSize({ width, height: 800 });
    await expect(page.getByRole("table", { name: "Issues" })).toBeVisible();
    const contained = await page
      .locator(".project-rail")
      .evaluate((rail) =>
        Array.from(rail.querySelectorAll("button.project-link")).every(
          (el) =>
            el.getBoundingClientRect().right <=
            rail.getBoundingClientRect().right,
        ),
      );
    expect(contained).toBe(true);
    for (const offset of [0, 120, 240]) {
      const reached = await page.evaluate((y) => {
        window.scrollTo({ top: y, behavior: "instant" });
        return scrollY;
      }, offset);
      if (offset && reached === 0) continue;
      const toggle = master(page);
      await expect(toggle).toBeInViewport({ ratio: 1 });
      const before = (await measure(page)).firstY;
      const all = await hit(page, toggle);
      const id = await page
        .locator("[data-issue-checkbox]")
        .evaluateAll(
          (els, minY) =>
            Number(
              els
                .find((el) => el.getBoundingClientRect().y > minY + 24)
                ?.getAttribute("data-issue-checkbox"),
            ),
          all.y,
        );
      expect(id).toBeGreaterThan(0);
      const one = await hit(page, forIssue(page, id));
      expect((await measure(page)).firstY).toBe(before);
      hits.push({ width, offset, reached, all, one });
    }
  }
  await writeFile(info.outputPath("hits.json"), JSON.stringify(hits));
  await info.attach("pointer centres", {
    body: JSON.stringify(hits),
    contentType: "application/json",
  });
});

test("V01 U01 stable density, names, source, exact chart and no eager detail access", async ({
  page,
}, info) => {
  const { facts, requests } = await installSeed(page);
  const results = [];
  for (const [width, height, minimum, filtered] of [
    [1280, 800, 8, false],
    [1440, 900, 9, false],
    [761, 800, 4, false],
    [1280, 800, 7, true],
    [1440, 900, 8, true],
    [390, 844, 1, true],
  ] as const) {
    await page.setViewportSize({ width, height });
    await ready(page, filtered ? eightFilters : queueQuery);
    const before = await measure(page);
    results.push({ width, height, filtered, ...before });
    await page.screenshot({
      path: info.outputPath(
        String(width) + (filtered ? "-filtered" : "") + ".png",
      ),
    });
    expect(before.names).toHaveLength(filtered ? 8 : 13);
    expect(new Set(before.names).size).toBe(before.names.length);
    const ids = await rowIds(page);
    ids.forEach((id, i) => {
      const event = facts.groups
        .find((g) => g.id === id)!
        .events.find(
          (e) =>
            !filtered || (e.environment === "staging" && e.level === "error"),
        )!;
      expect(before.names[i]).toBe(
        "shop-api#" +
          String(id) +
          " · " +
          (event.serverName ?? "Unknown service") +
          " · " +
          event.title,
      );
    });
    expect(before.complete).toBeGreaterThanOrEqual(minimum);
    if (width >= 761) expect(before.firstY).toBeLessThanOrEqual(220);
    if (width >= 1280) {
      expect(before.height).toBeGreaterThanOrEqual(56);
      expect(before.height).toBeLessThanOrEqual(64);
    }
    await expect(page.locator(".activity").first().locator("i")).toHaveCount(
      24,
    );
    await forIssue(page, ids[0]!).check();
    const selected = await measure(page);
    results.push({ width, height, filtered, selected: true, ...selected });
    expect(selected.firstY).toBe(before.firstY);
    expect(selected.complete).toBeGreaterThanOrEqual(minimum);
    await expect(
      page.getByRole("button", { name: "Resolve 1 issue" }),
    ).toBeInViewport();
    await page.screenshot({
      path: info.outputPath(
        String(width) + (filtered ? "-filtered" : "") + "-selected.png",
      ),
    });
  }
  expect(requests.filter((u) => u.pathname.includes("/events/"))).toHaveLength(
    0,
  );
  await writeFile(info.outputPath("density.json"), JSON.stringify(results));
  await info.attach("density", {
    body: JSON.stringify(results),
    contentType: "application/json",
  });
});

test("U04 dates and first three IDs follow the actual order for the matching event set", async ({
  page,
}) => {
  const { facts } = await installSeed(page);
  for (const subset of [false, true]) {
    await ready(page, subset ? eightFilters : queueQuery);
    for (const sort of ["first-asc", "first-desc", "last-asc", "last-desc"]) {
      const groups = facts.groups
        .map((g) => ({
          ...g,
          events: g.events.filter(
            (e) =>
              !subset || (e.environment === "staging" && e.level === "error"),
          ),
        }))
        .filter((g) => g.events.length);
      const ids = issueOrder(groups, sort);
      await page
        .getByRole("combobox", { name: "Sort issues" })
        .selectOption(sort);
      await expect.poll(() => rowIds(page)).toEqual(ids);
      const first = sort.startsWith("first");
      await expect(
        page.getByRole("columnheader", {
          name: first ? /First seen/ : /Last seen/,
        }),
      ).toBeVisible();
      for (const [i, id] of ids.slice(0, 3).entries()) {
        const events = groups.find((g) => g.id === id)!.events;
        const timestamp = events.at(first ? -1 : 0)!.occurredAt;
        const time = page.locator(".queue-row time").nth(i);
        await expect(time).toHaveAttribute("datetime", timestamp);
        await time.focus();
        await expect(time).toBeFocused();
        await expect(time.locator(".utc-hint")).toBeVisible();
        await expect(time).toHaveAccessibleDescription(
          new RegExp(timestamp.slice(0, 19).replace("T", " ")),
        );
      }
    }
  }
});

test("F06 focus, Escape, deliberate touch, copy and a single direct navigation", async ({
  page,
}) => {
  const { requests } = await installSeed(page);
  await ready(page);
  const title = page.getByRole("link", {
    name: /^shop-api#1 · whatsapp-service/,
  });
  const popup = page.getByRole("region", { name: "Quick look" });
  await title.focus();
  await expect(popup).toContainText("handleWebhook");
  await expect(popup).toContainText("staging");
  await expect(title).toBeFocused();
  await page.keyboard.press("Escape");
  await expect(popup).toHaveCount(0);
  await expect(title).toBeFocused();
  await page
    .getByRole("button", { name: "Copy ID shop-api#1", exact: true })
    .click();
  await expect(page).not.toHaveURL(/issue=/);
  await page
    .getByRole("button", { name: "Preview shop-api#10", exact: true })
    .click();
  await expect(popup).toContainText(/No application frame/);
  await page.keyboard.press("Escape");
  await expect(
    page.getByRole("button", { name: "Preview shop-api#10", exact: true }),
  ).toBeFocused();
  await title.hover();
  await expect(popup).toContainText("handleWebhook");
  await title.click();
  await expect(page).toHaveURL(/issue=1(&|$)/);
  expect(
    requests.filter((u) => u.pathname.endsWith("by-id")).length,
  ).toBeGreaterThan(0);
  await page.goBack();
  await title.focus();
  await page.keyboard.press("Enter");
  await expect(page).toHaveURL(/issue=1(&|$)/);
});

test("F06 dismissing a preview must not open the row under a stationary mouse", async ({
  page,
}) => {
  await page.clock.install();
  await page.setViewportSize({ width: 390, height: 844 });
  const { requests } = await installSeed(page);
  await ready(page, eightFilters);
  const trigger = page.getByRole("button", {
    name: "Preview shop-api#2",
    exact: true,
  });
  const title = page.getByRole("link", { name: /^shop-api#1 ·/ });
  const panel = page.getByRole("region", { name: "Quick look" });
  const previews = () => requests.filter((u) => u.pathname.endsWith("by-id"));
  for (const dismiss of ["Escape", "Close"]) {
    await page.mouse.move(2, 2);
    await trigger.evaluate((el) => el.scrollIntoView({ block: "center" }));
    await trigger.focus();
    await page.keyboard.press("Enter");
    await expect(panel).toContainText("checkout-worker");
    await expect(panel).toContainText("run1");
    const row = (await title.boundingBox())!;
    const x = row.x + row.width / 2;
    const y = row.y + row.height / 2;
    await page.mouse.move(x, y);
    expect(await panel.evaluate((el) => el.matches(":hover"))).toBe(true);
    // Chrome retargets the pointer when the panel disappears. Wait for
    // that event, rather than racing the display update with the test clock.
    const events = await title.evaluateHandle((el) => {
      const seen: string[] = [];
      for (const kind of ["pointerover", "pointermove"])
        el.addEventListener(kind, () => seen.push(kind), { once: true });
      return seen;
    });
    const reads = previews().length;
    if (dismiss === "Escape") await page.keyboard.press("Escape");
    else {
      await panel.getByRole("button", { name: "Close quick look" }).focus();
      await page.keyboard.press("Enter");
    }
    await expect(trigger).toBeFocused();
    await expect.poll(() => events.jsonValue()).toEqual(["pointerover"]);
    await page.clock.runFor(700);
    expect(await panel.count()).toBe(0);
    expect(previews()).toHaveLength(reads);
    await expect(page).not.toHaveURL(/issue=/);
    // An intentional movement, even within that link, still requests a preview.
    await page.mouse.move(x + 2, y);
    await expect(panel).toContainText("whatsapp-service");
    await page.keyboard.press("Escape");
    await expect(panel).toHaveCount(0);
  }
});

test("V05 V06 long filters and rotation keep selection, focus, sort and controls inside the page", async ({
  page,
}) => {
  await installSeed(page);
  await ready(page, queueQuery + "&sort=severity-desc");
  const target = forIssue(page, 1);
  await target.check();
  for (const width of [
    320, 390, 759, 760, 761, 768, 805, 831, 832, 980, 1280,
  ]) {
    await page.setViewportSize({ width, height: 800 });
    await expect(target).toBeChecked();
    await expect(target).toBeFocused();
    expect(
      await page.evaluate(
        () => document.documentElement.scrollWidth <= innerWidth,
      ),
    ).toBe(true);
    expect(
      await page
        .getByRole("combobox", { name: "Sort issues" })
        .evaluate((el) => el.scrollWidth <= el.clientWidth),
    ).toBe(true);
  }
  await page.keyboard.press("Tab");
  await expect(
    page
      .locator('a[href*="issue=1"]')
      .first()
      .and(page.locator(":focus"))
      .or(page.locator('[aria-label^="shop-api#1 ·"]:focus')),
  ).toHaveCount(1);
  const search = page.getByRole("searchbox", { name: "Search issues" });
  await search.fill("x".repeat(300));
  await search.press("Enter");
  for (const width of [320, 390, 759, 760, 761, 768, 805, 831, 832, 980]) {
    await page.setViewportSize({ width, height: 800 });
    expect(
      await page.evaluate(
        () => document.documentElement.scrollWidth <= innerWidth,
      ),
    ).toBe(true);
  }
});
test("V07 text, focus and selected states in Light and Dark have measurable contrast", async ({
  page,
}, info) => {
  await installSeed(page);
  await ready(page);
  for (const colorScheme of ["light", "dark"] as const) {
    await page.emulateMedia({ colorScheme });
    const first = forIssue(page, 2);
    await first.check();
    await first.focus();
    await page.keyboard.press("Tab");
    const link = page.getByRole("link", { name: /^shop-api#2 ·/ });
    await expect(link).toBeFocused();
    const sample = () =>
      page.evaluate(() => {
        function lum(color: string) {
          const [r, g, b] = color
            .match(/[0-9.]+/gu)!
            .slice(0, 3)
            .map((value) => Number(value) / 255)
            .map((v) =>
              v <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4,
            );
          return 0.2126 * r! + 0.7152 * g! + 0.0722 * b!;
        }
        const ratio = (a: string, b: string) =>
          (Math.max(lum(a), lum(b)) + 0.05) / (Math.min(lum(a), lum(b)) + 0.05);
        function background(el: Element): string {
          const color = getComputedStyle(el).backgroundColor;
          if (color === "rgba(0, 0, 0, 0)" && el.parentElement)
            return background(el.parentElement);
          return color;
        }
        const items = [
          ...document.querySelectorAll(
            ".issue-title,.queue-service,.queue-id,.queue-state,.queue-count,.queue-time>span:nth-child(2),.status-tabs button,.issue-selection-actions button,.project-link,.result-count",
          ),
        ].filter((el) => el.getBoundingClientRect().height);
        const active = document.activeElement!;
        return {
          focusColor: getComputedStyle(active).outlineColor,
          surface: background(active),
          focus: ratio(
            getComputedStyle(active).outlineColor,
            background(active),
          ),
          text: Math.min(
            ...items.map((el) =>
              ratio(getComputedStyle(el).color, background(el)),
            ),
          ),
          outline: getComputedStyle(active).outlineStyle,
          shadow: getComputedStyle(
            document.querySelector(".queue-row.is-selected")!,
          ).boxShadow,
        };
      });
    const immediate = await sample();
    await page.evaluate(() =>
      Promise.all(
        document
          .getAnimations()
          .filter((a) => a instanceof CSSTransition)
          .map((a) => a.finished.catch(() => undefined)),
      ),
    );
    const metrics = await sample();

    await writeFile(
      info.outputPath(colorScheme + ".json"),
      JSON.stringify({ immediate, metrics }),
    );
    await info.attach(colorScheme + " contrast", {
      body: JSON.stringify(metrics),
      contentType: "application/json",
    });
    expect(immediate.focus).toBeGreaterThanOrEqual(3);
    expect(immediate.text).toBeGreaterThanOrEqual(4.5);
    expect(metrics.outline).not.toBe("none");
    expect(metrics.shadow).not.toBe("none");
    expect(metrics.focus).toBeGreaterThanOrEqual(3);
    expect(metrics.text).toBeGreaterThanOrEqual(4.5);
    await page.screenshot({ path: info.outputPath(colorScheme + ".png") });
    await first.uncheck();
  }
  for (const severity of ["Warning", "Error", "Fatal"]) {
    await expect(
      page.getByRole("img", { name: severity, exact: true }).first(),
    ).toBeVisible();
  }
});

test("F06 ignores a late preview, permits modified clicks, and never makes a disabled project actionable", async ({
  page,
}, info) => {
  await installSeed(page);
  const delayed = Promise.withResolvers<void>();
  await page.route("**/api/issues/1/events/by-id?*", async (route) => {
    await delayed.promise;
    await route.fallback();
  });
  await ready(page);
  const preview = page.getByRole("region", { name: "Quick look" });
  const one = page.getByRole("button", {
    name: "Preview shop-api#1",
    exact: true,
  });
  await one.click();
  await expect(preview).toContainText("Loading frame");
  await page
    .getByRole("button", { name: "Preview shop-api#2", exact: true })
    .click();
  await expect(preview).toContainText("checkout-worker");
  await expect(preview).toContainText("run1");
  delayed.resolve();
  await expect(preview).not.toContainText("handleWebhook");
  await page.screenshot({ path: info.outputPath("preview.png") });
  await page.keyboard.press("Escape");
  const link = page.getByRole("link", { name: /^shop-api#2 ·/ });
  // Observe cancellation after the application click handler. Prevent this
  // specific synthetic event from actually opening platform-specific UI.
  expect(
    await link.evaluate((el) =>
      ["metaKey", "ctrlKey", "altKey", "shiftKey"].map((key) => {
        let native = false;
        window.addEventListener(
          "click",
          (e) => {
            native = !e.defaultPrevented;
            e.preventDefault();
          },
          { once: true },
        );
        el.dispatchEvent(
          new MouseEvent("click", {
            bubbles: true,
            cancelable: true,
            [key]: true,
          }),
        );
        return native;
      }),
    ),
  ).toEqual([true, true, true, true]);
  for (const kind of ["modified", "middle"]) {
    const popup = page.context().waitForEvent("page");
    if (kind === "modified") await link.click({ modifiers: ["ControlOrMeta"] });
    else await link.click({ button: "middle" });
    const other = await popup;
    await expect(other).toHaveURL(/issue=2&event=/);
    await other.close();
  }
  expect(new URL(page.url()).searchParams.has("issue")).toBe(false);
  await ready(page, "project=disabled");
  await expect(
    page.getByRole("checkbox", { name: /^Select issue/ }),
  ).toHaveCount(0);
  await expect(page.getByText(/disabled · Read only/)).toBeVisible();
});
test.describe("phone gestures", () => {
  test.use({ hasTouch: true, viewport: { width: 390, height: 844 } });
  test("V05 keeps each full status label inside its own phone target", async ({
    page,
  }) => {
    await installSeed(page);
    await page.setViewportSize({ width: 320, height: 640 });
    await ready(page, queueQuery + "&sort=severity-desc");
    const tabs = page
      .getByRole("group", { name: "Issue status" })
      .getByRole("button");
    await expect(tabs).toHaveCount(4);
    for (const tab of await tabs.all()) {
      await tab.tap();
      await expect(tab).toHaveAttribute("aria-pressed", "true");
      const bounds = await tabs.evaluateAll((buttons) =>
        buttons.map((button) => {
          const box = button.getBoundingClientRect();
          const range = document.createRange();
          range.selectNodeContents(button);
          const text = range.getBoundingClientRect();
          return {
            label: button.textContent,
            fits: text.left >= box.left && text.right <= box.right,
            target: box.width >= 44 && box.height >= 44,
          };
        }),
      );
      expect(bounds.filter((b) => !b.fits || !b.target)).toEqual([]);
      expect(
        await page.evaluate(() => document.documentElement.scrollWidth),
      ).toBe(320);
    }
  });

  test("touch layouts give the brand, issue links and UTC times separate 44px targets", async ({
    page,
  }) => {
    await installSeed(page);
    await ready(page);
    for (const [width, height] of [
      [320, 640],
      [390, 844],
      [844, 390],
      [1280, 800],
    ] as const) {
      await page.setViewportSize({ width, height });
      const times = page.locator(".queue-row time");
      await expect(times).toHaveCount(13);
      const targets = page
        .getByRole("link", { name: "SentryBox", exact: true })
        .or(issueLinks(page))
        .or(times);
      await expect(targets).toHaveCount(27);
      const small = await targets.evaluateAll((elements) =>
        elements
          .filter((el) => {
            const box = el.getBoundingClientRect();
            return box.width < 44 || box.height < 44;
          })
          .map((el) => el.className),
      );
      expect([...new Set(small)]).toEqual([]);
      const time = times.first();
      await time.tap();
      await expect(time).toBeFocused();
      await expect(time.locator(".utc-hint")).toBeVisible();
      await expect(page).not.toHaveURL(/issue=/);
    }
  });

  async function checkTouchTargets(scope: Locator) {
    const controls = scope.locator(
      ":is(button, select, input, a, time[tabindex], summary):visible",
    );
    await expect(controls.first()).toBeVisible();
    const small = await controls.evaluateAll((nodes) =>
      nodes.flatMap((node) => {
        const target = node.matches(
          'input[type="checkbox"], input[type="radio"]',
        )
          ? (node.closest("label") ?? node)
          : node;
        const { width, height } = target.getBoundingClientRect();
        if (width >= 44 && height >= 44) return [];
        const name =
          node.getAttribute("aria-label") || target.className || node.tagName;
        return [{ name, width, height }];
      }),
    );
    expect(small).toEqual([]);
  }

  async function tapNearEdge(page: Page, target: Locator, dy: number) {
    await expect(target).toBeVisible();
    const point = await target.evaluate((el, offset) => {
      el.scrollIntoView({ block: "center", behavior: "instant" });
      const { x, y, width, height } = el.getBoundingClientRect();
      const cx = Math.round(x + width / 2);
      const cy = Math.round(y + height / 2) + offset;
      return {
        x: cx,
        y: cy,
        width,
        height,
        hit: el.contains(document.elementFromPoint(cx, cy)),
      };
    }, dy);
    expect.soft(point.width).toBeGreaterThanOrEqual(44);
    expect.soft(point.height).toBeGreaterThanOrEqual(44);
    expect.soft(point.hit).toBe(true);
    await page.touchscreen.tap(point.x, point.y);
  }

  test("mixed selection fits the touch header after rotation", async ({
    page,
  }) => {
    await page.goto("http://127.0.0.1:4174/?project=intexuraos&status=all");
    await master(page).tap();
    await page.evaluate(() => document.fonts.ready);
    const actions = page.getByRole("columnheader", { name: "Issue selection" });
    for (const width of [761, 844, 768]) {
      await page.setViewportSize({ width, height: 390 });
      await expect(actions.getByText("5 issues selected")).toBeVisible();
      await expect(actions.getByText("1 issue already resolved")).toBeVisible();
      await expect(actions.getByText("Full groups · 221 events")).toBeVisible();
      await checkTouchTargets(actions);
      const fits = await actions.evaluate((el) => {
        const header = el.parentElement!.getBoundingClientRect();
        const bar = el.getBoundingClientRect();
        return (
          header.height <= 46 &&
          bar.top >= header.top &&
          bar.bottom <= header.bottom
        );
      });
      expect(fits, `selection inside the touch header at ${width}px`).toBe(
        true,
      );
    }
    await tapNearEdge(page, actions.getByLabel("More group actions"), 20);
    await expect(
      actions.getByRole("button", { name: "Reopen 1 issue" }),
    ).toBeVisible();
    await checkTouchTargets(actions);
  });

  test("touch opens uncertain outcomes at both edges and retries only the list read", async ({
    page,
  }) => {
    await installSeed(page);
    await ready(page);
    let commands = 0;
    await page.route("**/api/issues/1/resolve", async (route) => {
      commands++;
      await route.fulfill({ status: 503, json: { error: "Unavailable" } });
    });
    await page.route(
      (url) => url.pathname === "/api/operator/issues",
      (route) => route.fulfill({ status: 503, json: { error: "Unavailable" } }),
      { times: 1 },
    );
    await forIssue(page, 1).check();
    await page.getByRole("button", { name: "Resolve 1 issue" }).tap();
    const retry = page.getByRole("button", { name: "Retry refresh" });
    await expect(retry).toBeVisible();
    const summary = page.getByText("Issues needing attention (1)", {
      exact: true,
    });
    const outcome = page.locator(".batch-feedback li");
    for (const [width, height, offset] of [
      [320, 640, -20],
      [844, 390, 20],
      [390, 844, -20],
    ] as const) {
      await page.setViewportSize({ width, height });
      await tapNearEdge(page, summary, offset);
      await expect(outcome).toBeVisible();
      await expect(outcome).toContainText("#1: Outcome not confirmed");
      await tapNearEdge(page, summary, -offset);
      await expect(outcome).toBeHidden();
    }
    await tapNearEdge(page, retry, 20);
    await expect(retry).toHaveCount(0);
    await expect(issueLinks(page)).toHaveCount(13);
    expect(commands).toBe(1);
  });

  test("touch suggestions stay above the sticky queue header", async ({
    page,
  }) => {
    await installSeed(page);
    await page.setViewportSize({ width: 1280, height: 800 });
    await ready(page);
    await page.getByRole("searchbox", { name: "Search issues" }).fill("is:");
    const suggestion = page.getByRole("button", {
      name: "is:resolved",
      exact: true,
    });
    await tapNearEdge(page, suggestion, 20);
    await expect(page).toHaveURL(/[?&]status=resolved(?:&|$)/);
    await expect(suggestion).toHaveCount(0);
  });

  test("touch recovery, pagination and confirmation keep separate targets", async ({
    page,
  }) => {
    await installSeed(page, "large");
    await ready(page);
    const action = (name: string) =>
      page.getByRole("button", { name, exact: true });
    await action("Hidden on this browser").tap();
    await tapNearEdge(page, action("Show open issues"), -20);
    await expect(issueLinks(page)).toHaveCount(50);
    await page.setViewportSize({ width: 844, height: 390 });
    await tapNearEdge(page, action("Load more"), 20);
    await expect(issueLinks(page)).toHaveCount(100);
    await master(page).tap();
    await page.locator(".issue-selection-actions .button-danger").tap();
    const dialog = page.getByRole("dialog");
    await expect(action("Cancel")).toBeFocused();
    await checkTouchTargets(dialog);
    await tapNearEdge(page, action("Cancel"), -20);
    await expect(dialog).toHaveCount(0);
    await expect(issueLinks(page)).toHaveCount(100);
  });

  test("rotation keeps taps near the shared edge of Quick look and Copy ID on the intended action", async ({
    page,
  }) => {
    await installSeed(page);
    await ready(page);
    const writes = await page.evaluateHandle(() => {
      const ids: string[] = [];
      Object.defineProperty(navigator, "clipboard", {
        value: {
          writeText(id: string) {
            ids.push(id);
            return Promise.resolve();
          },
        },
      });
      return ids;
    });
    const preview = page.getByRole("button", {
      name: "Preview shop-api#1",
      exact: true,
    });
    const copy = page.getByRole("button", {
      name: "Copy ID shop-api#1",
      exact: true,
    });
    const panel = page.getByRole("region", { name: "Quick look" });
    async function tapOffset(target: Locator, dx: number) {
      const point = await target.evaluate((button) => {
        button.scrollIntoView({ block: "center", behavior: "instant" });
        const box = button.getBoundingClientRect();
        return { x: box.x + box.width / 2, y: box.y + box.height / 2 };
      });
      await page.touchscreen.tap(point.x + dx, point.y);
    }

    const expected: string[] = [];
    for (const [width, height] of [
      [390, 844],
      [844, 390],
      [390, 844],
    ] as const) {
      await page.setViewportSize({ width, height });
      await tapOffset(preview, -20);
      expect(await writes.jsonValue()).toEqual(expected);
      await expect(panel).toContainText("handleWebhook");
      await checkTouchTargets(panel);
      await page.getByRole("button", { name: "Close quick look" }).tap();
      await expect(panel).toHaveCount(0);
      await expect(preview).toBeFocused();
      await tapOffset(copy, 20);
      await expect(copy).toContainText("Copied");
      expected.push("shop-api#1");
      expect(await writes.jsonValue()).toEqual(expected);
      await expect(panel).toHaveCount(0);
      await expect(forIssue(page, 1)).not.toBeChecked();
      await expect(page).not.toHaveURL(/issue=/);
    }
  });

  test("landscape phone controls keep their 44px targets across selection and filtering", async ({
    page,
  }) => {
    await installSeed(page);
    await ready(page);
    await page.setViewportSize({ width: 844, height: 390 });
    await master(page).tap();
    await expect(master(page)).toBeChecked();
    await checkTouchTargets(page.locator(".project-rail, .issues-page"));
    await page.getByRole("button", { name: "Clear selection" }).tap();
    await expect(master(page)).toBeFocused();
    for (const name of ["Filters", "Saved views"]) {
      const trigger = page.getByRole("button", { name, exact: true });
      await trigger.tap();
      await checkTouchTargets(page.getByRole("dialog"));
      await page.keyboard.press("Escape");
      await expect(trigger).toBeFocused();
    }
    expect(
      await page.evaluate(() => document.documentElement.scrollWidth),
    ).toBe(844);
  });

  test("touch preview and ID copy are separate from the link", async ({
    page,
  }) => {
    await installSeed(page);
    await ready(page);
    const preview = page.getByRole("button", {
      name: "Preview shop-api#1",
      exact: true,
    });
    const copy = page.getByRole("button", {
      name: "Copy ID shop-api#1",
      exact: true,
    });
    for (const target of [
      preview,
      copy,
      page.locator('[data-issue-row="1"] label'),
    ]) {
      const box = await target.boundingBox();
      expect(box?.height).toBeGreaterThanOrEqual(44);
      expect(box?.width).toBeGreaterThanOrEqual(44);
    }
    await preview.tap();
    await expect(
      page.getByRole("region", { name: "Quick look" }),
    ).toContainText("handleWebhook");
    await page.getByRole("button", { name: "Close quick look" }).tap();
    await copy.tap();
    await expect(page).not.toHaveURL(/issue=/);
    await page.getByRole("link", { name: /^shop-api#1 ·/ }).tap();
    await expect(page).toHaveURL(/issue=1&event=/);
  });
});
test("selects a range in loaded order and clears the anchor after clearing selection", async ({
  page,
}) => {
  await installSeed(page);
  await ready(page);
  const ids = await rowIds(page);
  await forIssue(page, ids[2]!).click();
  await forIssue(page, ids[6]!).click({ modifiers: ["Shift"] });
  await expect(page.locator("[data-issue-checkbox]:checked")).toHaveCount(5);
  await page.getByRole("button", { name: "Clear selection" }).click();
  await forIssue(page, ids[8]!).click({ modifiers: ["Shift"] });
  await expect(page.locator("[data-issue-checkbox]:checked")).toHaveCount(1);
});

for (const colorScheme of ["light", "dark"] as const) {
  test(
    "offline status keeps selection controls clear in " + colorScheme,
    async ({ page }) => {
      await installSeed(page);
      await page.emulateMedia({ colorScheme });
      const signal = page
        .getByRole("status")
        .filter({ hasText: "Offline. Results may be stale." });
      const actions = page.locator(
        ".issue-selection-actions > button:visible, .issue-selection-actions summary:visible",
      );
      const states = () =>
        actions.evaluateAll((els) => els.map((el) => el.matches(":disabled")));
      for (const [width, height] of [
        [320, 640],
        [390, 844],
        [568, 320],
        [760, 780],
        [761, 800],
        [1280, 800],
        [1440, 900],
      ] as const) {
        await page.setViewportSize({ width, height });
        await ready(page, eightFilters);
        await master(page).check();
        await page.evaluate(() => window.scrollTo(0, 0));
        await expect(actions).toHaveCount(4);
        const before = await states();
        const firstY = () =>
          page
            .locator(".queue-row")
            .first()
            .evaluate((el) => el.getBoundingClientRect().top);
        const initialY = await firstY();
        await page.context().setOffline(true);
        await expect(
          signal.getByRole("button", { name: "Retry" }),
        ).toBeDisabled();
        await expect(master(page)).toBeChecked();
        expect(await firstY()).toBe(initialY);
        for (const offset of [0, 300]) {
          await page.evaluate(
            (y) => window.scrollTo({ top: y, behavior: "instant" }),
            offset,
          );
          const box = await signal.boundingBox();
          const where = String(width) + " at y=" + String(offset);
          expect.soft(await states(), where).toEqual(before);
          const blocked = await actions.evaluateAll(
            (els, box) =>
              els
                .filter((el) => {
                  const b = el.getBoundingClientRect();
                  const top = document.elementFromPoint(
                    b.x + b.width / 2,
                    b.y + b.height / 2,
                  );
                  return (
                    !el.contains(top) ||
                    (b.left < box.x + box.width &&
                      b.right > box.x &&
                      b.top < box.y + box.height &&
                      b.bottom > box.y)
                  );
                })
                .map((el) => el.getAttribute("aria-label") ?? el.textContent),
            box!,
          );
          expect.soft(blocked, where).toEqual([]);
          const visible = await signal.evaluate((el) =>
            [el, el.querySelector("button")!].every((e) => {
              const b = e.getBoundingClientRect();
              return (
                b.left >= 0 &&
                b.right <= innerWidth &&
                b.top >= 0 &&
                b.bottom <= innerHeight &&
                e.contains(
                  document.elementFromPoint(
                    b.x + b.width / 2,
                    b.y + b.height / 2,
                  ),
                )
              );
            }),
          );
          expect.soft(visible, where).toBe(true);
        }
        const lastVisible = await page
          .locator(".queue-row")
          .last()
          .evaluate((row) => {
            window.scrollTo(0, document.documentElement.scrollHeight);
            const bar = document.querySelector(".issue-selection-actions")!;
            const bottom =
              getComputedStyle(bar).position === "fixed"
                ? bar.getBoundingClientRect().top
                : innerHeight;
            return row.getBoundingClientRect().bottom <= bottom;
          });
        expect.soft(lastVisible, String(width)).toBe(true);
        await page.context().setOffline(false);
        await expect(signal).toHaveCount(0);
        await expect(master(page)).toBeChecked();
        expect(await states()).toEqual(before);
      }
    },
  );
}

for (const [width, height] of [
  [320, 640],
  [390, 844],
  [568, 320],
  [760, 780],
  [761, 800],
  [1280, 800],
] as const) {
  test.describe("Offline keyboard path at " + String(width), () => {
    test.use({ hasTouch: width <= 760, viewport: { width, height } });
    test("Tab reveals the actual control below the toolbar", async ({
      page,
    }) => {
      await installSeed(page);
      const signal = page.locator(".queue-signal");
      for (const select of [false, true]) {
        await ready(page, eightFilters);
        if (select) await master(page).check();
        await page.evaluate(() => window.scrollTo(0, 0));
        await page.context().setOffline(true);
        await expect(signal).toContainText("Offline.");
        await master(page).focus();
        // Selection contributes four actions before the five controls of each row.
        for (let i = select ? -4 : 0; i < 10; i++) {
          await page.keyboard.press("Tab");
          const target = await page.locator(":focus").evaluate((el) => {
            const b = el.getBoundingClientRect();
            const top = document.elementFromPoint(
              b.x + b.width / 2,
              b.y + b.height / 2,
            );
            const row = el.closest(".queue-row");
            return {
              row: row
                ? [...document.querySelectorAll(".queue-row")].indexOf(row)
                : -1,
              visible: el.matches(":focus-visible") && el.contains(top),
            };
          });
          expect
            .soft(
              target,
              "Tab " + String(i) + (select ? " selected" : " unselected"),
            )
            .toEqual({
              row: Math.floor(i / 5),
              visible: true,
            });
        }
        await page.context().setOffline(false);
        await expect(signal).toHaveCount(0);
      }
    });
  });
}

test("Shift+Tab keeps the focused row control below the sticky header", async ({
  page,
}) => {
  await installSeed(page);
  for (const [width, height] of [
    [320, 640],
    [568, 320],
    [761, 800],
  ] as const) {
    await page.setViewportSize({ width, height });
    await ready(page, eightFilters);
    const rows = page.locator(".queue-row");
    await expect(rows).toHaveCount(8);
    await rows.last().getByRole("button").last().focus();
    // Walk back through every row. The focused child, not its parent, has to clear the header.
    for (let i = 0; i < 39; i++) {
      await page.keyboard.press("Shift+Tab");
      const clear = await page.locator(":focus").evaluate((el) => {
        const rect = el.getBoundingClientRect();
        const header = document
          .querySelector(".queue-header")!
          .getBoundingClientRect();
        const top = document.elementFromPoint(
          rect.x + rect.width / 2,
          rect.y + rect.height / 2,
        );
        return (
          el.closest(".queue-row") !== null &&
          el.matches(":focus-visible") &&
          rect.top >= header.bottom &&
          el.contains(top)
        );
      });
      expect
        .soft(clear, String(width) + " reverse Tab " + String(i))
        .toBe(true);
    }
    await page.keyboard.press("Shift+Tab");
    await expect(master(page)).toBeFocused();
  }
});

function focusContrast(a: string, b: string) {
  function luminance(rgb: string) {
    const [r, g, b] = rgb
      .match(/[0-9.]+/gu)!
      .slice(0, 3)
      .map((value) => Number(value) / 255)
      .map((v) => (v <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4));
    return 0.2126 * r! + 0.7152 * g! + 0.0722 * b!;
  }
  const x = luminance(a),
    y = luminance(b);
  return (Math.max(x, y) + 0.05) / (Math.min(x, y) + 0.05);
}

for (const colorScheme of ["light", "dark"] as const) {
  test(
    "V07 refresh controls keep a visible focus ring in " + colorScheme,
    async ({ page }) => {
      await installSeed(page);
      await page.emulateMedia({ colorScheme });
      const signal = page.locator(".queue-signal");
      const queue = (url: URL) => url.pathname === "/api/operator/issues";
      for (const [width, height, collapsed] of [
        [320, 640, false],
        [390, 844, false],
        [761, 800, false],
        [761, 800, true],
        [1280, 800, false],
        [1280, 800, true],
      ] as const) {
        await page.setViewportSize({ width, height });
        for (const name of ["Retry", "Updates available"]) {
          const response = page.waitForResponse((r) => queue(new URL(r.url())));
          await ready(page, eightFilters);
          const first: unknown = await (await response).json();
          if (!first || typeof first !== "object")
            throw new Error("Missing queue");
          if (width > 760) {
            const toggle = page.getByRole("button", {
              name: collapsed ? "Collapse navigation" : "Expand navigation",
            });
            if (await toggle.isVisible()) await toggle.click();
            await expect(
              page.getByRole("button", {
                name: collapsed ? "Expand navigation" : "Collapse navigation",
              }),
            ).toBeVisible();
          }
          await page.mouse.move(2, 2);
          await page.context().setOffline(true);
          await expect(signal).toContainText("Offline.");
          await page.route(
            queue,
            async (route) => {
              expect(route.request().method()).toBe("GET");
              await route.fulfill(
                name === "Retry"
                  ? { status: 503, json: {} }
                  : { json: { ...first, revision: "synthetic-update" } },
              );
            },
            { times: 1 },
          );
          await page.context().setOffline(false);
          const action = signal.getByRole("button", { name });
          await expect(action).toBeEnabled();
          const before = await action.boundingBox();
          await action.focus();
          await page.keyboard.press("Shift+Tab");
          await page.keyboard.press("Tab");
          await expect(action).toBeFocused();
          const ring = await action.evaluate((el) => {
            const style = getComputedStyle(el);
            const rect = el.getBoundingClientRect();
            // A solid outer band separates an inset outline from the surrounding rail.
            const outer =
              style.boxShadow.match(/^(rgb\([^)]+\)) 0px 0px 0px 2px$/u)?.[1] ??
              getComputedStyle(el.parentElement!).backgroundColor;
            return {
              outline: style.outlineColor,
              inner: style.backgroundColor,
              outer,
              foreground: style.color,
              focus:
                el.matches(":focus-visible") && style.outlineStyle === "solid",
              hit: el.contains(
                document.elementFromPoint(
                  rect.x + rect.width / 2,
                  rect.y + rect.height / 2,
                ),
              ),
            };
          });
          expect(ring.focus && ring.hit).toBe(true);
          expect(await action.boundingBox()).toEqual(before);
          expect(
            focusContrast(ring.foreground, ring.inner),
          ).toBeGreaterThanOrEqual(4.5);
          const label = [
            name,
            width,
            collapsed ? "collapsed" : "expanded",
          ].join(" ");
          expect
            .soft(focusContrast(ring.outline, ring.inner), label + " inside")
            .toBeGreaterThanOrEqual(3);
          expect
            .soft(focusContrast(ring.outline, ring.outer), label + " outside")
            .toBeGreaterThanOrEqual(3);
        }
      }
    },
  );
}
