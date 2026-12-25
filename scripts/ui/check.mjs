/* global console, URL, document, window, requestAnimationFrame, innerHeight, innerWidth, getComputedStyle */
import assert from "node:assert/strict";
import { createRequire } from "node:module";
import { fileURLToPath } from "node:url";
import { join } from "node:path";
import { mkdir, mkdtemp, realpath } from "node:fs/promises";
import { tmpdir } from "node:os";
import { env, argv } from "node:process";
import { chromium } from "playwright";
import { compare } from "./images.mjs";

const mode = argv[2];
assert.ok(["a11y", "visual", "all", "capture"].includes(mode));
const candidate = mode === "capture";
assert.ok(!candidate || !env.CI, "CI cannot accept new references");
const visual = mode !== "a11y";
const accessibility = mode === "a11y" || mode === "all";
const require = createRequire(import.meta.url);
const folder =
  env.UI_OUTPUT ?? (await mkdtemp(join(tmpdir(), "sentrybox-ui-")));
await mkdir(folder, { recursive: true });
assert.notEqual(
  await realpath(folder),
  await realpath(new URL("./references/", import.meta.url)),
  "Place artifacts outside the committed reference directory",
);
console.log("UI artifacts", folder);
const failures = [];
const web = fileURLToPath(new URL("../../apps/web/", import.meta.url));
const { createServer } = await import(
  createRequire(join(web, "package.json")).resolve("vite")
);
env.VITE_SENTRYBOX_FIXTURES = "1";
// Accept an external loopback fixture server only for local before/after captures.
const port = candidate && env.UI_PORT ? Number(env.UI_PORT) : null;
const server = port
  ? null
  : await createServer({
      root: web,
      logLevel: "error",
      server: { host: "127.0.0.1", port: 4186, strictPort: false, hmr: false },
    });
await server?.listen();
const origin = "http://127.0.0.1:" + (port || server.httpServer.address().port);
const button = (page, name) => page.getByRole("button", { name, exact: true });

async function run(browser, mobile, colorScheme, width, height, large = false) {
  const reference = !large && (width === 390 || width === 1440);
  const id = [
    mobile ? "mobile" : "web",
    colorScheme,
    width,
    large ? "200pct" : "100pct",
  ].join("-");
  const page = await browser.newPage({
    viewport: { width, height },
    colorScheme,
    locale: "en-US",
    timezoneId: "UTC",
    reducedMotion: "reduce",
    serviceWorkers: "block",
  });
  page.setDefaultTimeout(7500);
  page.on("pageerror", (error) => failures.push(id + " " + error.message));
  page.on("console", (msg) => {
    if (["warning", "error"].includes(msg.type()))
      failures.push(id + " " + msg.text());
  });
  await page.route("**/*", (route) => {
    const url = new URL(route.request().url());
    if (url.origin === origin && !url.pathname.startsWith("/api/"))
      return route.continue();
    return route.abort();
  });
  async function check(state) {
    const name = id + "-" + state;
    await page.mouse.move(0, 0);
    await page.evaluate(async () => {
      await document.fonts.ready;
      await new Promise((resolve) =>
        requestAnimationFrame(() => requestAnimationFrame(resolve)),
      );
    });
    assert.equal(await page.locator("vite-error-overlay").count(), 0);
    const overflow = await page.evaluate(
      () => document.documentElement.scrollWidth - innerWidth,
    );
    if (overflow > 1)
      failures.push(name + " horizontal overflow " + overflow + "px");
    if (!mobile && width === 320) {
      // A popup can extend off the left edge without increasing scrollWidth.
      const offscreen = await page.evaluate(() => {
        const scope =
          document.querySelector("dialog[open]") ??
          document.querySelector("main");
        return Array.from(
          scope.querySelectorAll("button, summary, select, input, a[href]"),
        )
          .filter((el) => {
            const { left, right } = el.getBoundingClientRect();
            return (
              el.checkVisibility({ visibilityProperty: true }) &&
              !el.closest("[inert]") &&
              (left < -1 || right > innerWidth + 1)
            );
          })
          .map(
            (el) =>
              el.getAttribute("aria-label") || el.innerText || el.className,
          );
      });
      if (offscreen.length)
        failures.push(
          name +
            " controls outside viewport " +
            [...new Set(offscreen)].join(", "),
        );
    }
    if (mobile && !candidate) {
      // A labelled checkbox or switch is also activated by tapping its label.
      const small = await page.evaluate(() => {
        const scope = document.querySelector("dialog[open]") ?? document;
        return Array.from(
          scope.querySelectorAll(
            "button, summary, input, select, textarea, a[href], [role=switch]",
          ),
        )
          .filter(
            (el) =>
              el.checkVisibility({ visibilityProperty: true }) &&
              !el.closest("[inert]"),
          )
          .flatMap((el) => {
            const targets = [el, ...(el.labels ?? [])];
            const fits = targets.some((target) => {
              const { width, height } = target.getBoundingClientRect();
              return width >= 48 && height >= 48;
            });
            if (fits) return [];
            const { width, height } = el.getBoundingClientRect();
            return [
              el.tagName + "." + el.className + " " + width + "×" + height,
            ];
          });
      });
      if (small.length)
        failures.push(
          name + " small touch targets " + [...new Set(small)].join(", "),
        );
    }
    if (reference && visual) {
      const image = await page.screenshot({
        path: join(folder, name + ".png"),
        animations: "disabled",
        caret: "hide",
      });
      try {
        await compare(name, image, folder, candidate);
      } catch (error) {
        failures.push(error.message);
      }
    }
    if (reference && accessibility) {
      const issues = await page.evaluate(async () => {
        const result = await window.axe.run(document, {
          runOnly: {
            type: "tag",
            values: ["wcag2a", "wcag2aa", "wcag21a", "wcag21aa", "wcag22aa"],
          },
          resultTypes: ["violations"],
        });
        return result.violations
          .filter((issue) => ["serious", "critical"].includes(issue.impact))
          .map((issue) => [
            issue.id,
            issue.nodes.map((node) => node.target.join(" ")),
            issue.nodes[0].failureSummary,
          ]);
      });
      for (const issue of issues)
        failures.push(name + " " + JSON.stringify(issue));
    }
  }
  try {
    await page.goto(
      origin + (mobile ? "/test/mobile-ux/?scenario=V21-list" : "/"),
    );
    assert.equal(new URL(page.url()).origin, origin);
    assert.equal(await page.title(), mobile ? "SentryBox QA" : "SentryBox");
    if (large)
      await page.addStyleTag({
        content: "html { font-size: 200% !important }",
      });
    if (reference && accessibility)
      await page.addScriptTag({ path: require.resolve("axe-core/axe.min.js") });
    if (mobile) await button(page, "Issues").click();
    else await page.getByText(/Demo · Synthetic data/).waitFor();
    const issue = mobile
      ? page.getByRole("button", { name: /#319/ })
      : page.getByRole("link", { name: /intexuraos#41/ });
    await issue.waitFor();
    const scheme = await page.evaluate(
      () => getComputedStyle(document.documentElement).colorScheme,
    );
    assert.ok(
      scheme.includes(colorScheme),
      "Unexpected color scheme: " + scheme,
    );
    await check("list");
    if (!mobile && large) {
      // A fixed pixel line height can clip enlarged labels without making the page scroll.
      const clipped = await page
        .locator(".queue-time, .queue-identity .issue-title")
        .evaluateAll((nodes) =>
          nodes
            .filter((node) => {
              const { fontSize, lineHeight } = getComputedStyle(node);
              return (
                node.checkVisibility() &&
                Number.parseFloat(lineHeight) < Number.parseFloat(fontSize)
              );
            })
            .map((node) => node.className),
        );
      if (clipped.length)
        failures.push(id + " clipped text " + [...new Set(clipped)].join(", "));
      const brand = await page
        .locator(".rail-heading .brand span")
        .boundingBox();
      const toggle = await page
        .locator(".rail-heading .rail-collapse")
        .boundingBox();
      if (
        brand &&
        toggle &&
        brand.x + brand.width > toggle.x &&
        brand.y + brand.height > toggle.y &&
        toggle.y + toggle.height > brand.y
      )
        failures.push(id + " navigation toggle overlaps the brand");
    }
    if (!mobile && !large && width >= 1366) {
      // All seven data rows fully visible on 6a2e00c at each desktop size.
      const heights = await page
        .locator("[data-issue-row]")
        .evaluateAll((nodes) =>
          nodes
            .filter((node) => {
              const { top, bottom } = node.getBoundingClientRect();
              return top >= 0 && bottom <= innerHeight;
            })
            .map((node) => node.getBoundingClientRect().height),
        );
      const meanHeight =
        heights.reduce((sum, h) => sum + h, 0) / heights.length;
      console.log(
        id,
        heights.length + "/7 complete rows, mean height",
        meanHeight.toFixed(2),
        "CSS px",
      );
      if (heights.length !== 7 || 62 / meanHeight < 0.9)
        failures.push(
          id +
            " density below 90%: " +
            heights.length +
            "/7, mean row height " +
            meanHeight +
            "px vs 62px",
        );
    }
    if (!mobile) {
      if (width === 320)
        await page
          .getByRole("combobox", { name: "Active project" })
          .selectOption({ label: "IntexuraOS" });
      else await page.getByRole("button", { name: /^IntexuraOS/i }).click();
      await page.getByText("4 issues", { exact: true }).waitFor();
    }
    const filters = button(page, "Filters");
    await filters.click();
    const dialog = page.getByRole("dialog", { name: "Filters" });
    await dialog.waitFor();
    await check("filters");
    await page.keyboard.press("Escape");
    await dialog.waitFor({ state: "hidden" });
    await page.waitForFunction(() => document.activeElement?.matches("button"));
    assert.ok(
      await filters.evaluate((el) => el === document.activeElement),
      "Filters did not regain focus",
    );
    await filters.click();
    if (mobile) {
      await button(dialog, "prod").click();
      await button(dialog, "Apply filters").click();
    } else {
      await dialog.getByRole("checkbox", { name: /^production / }).check();
      await button(dialog, "Show issues").click();
    }
    await dialog.waitFor({ state: "hidden" });
    const applied = mobile
      ? page.getByText(/^environment: prod$/i)
      : page.getByRole("button", { name: /^Remove environment production/i });
    await applied.waitFor();
    await issue.click();
    const stack = page.getByRole("region", { name: "Stack trace" });
    await stack.waitFor();
    // Mobile displays a shortened ID with the complete value under Identifiers.
    const expectedEvent = mobile
      ? "9f8c0000000000000000000000003a1b"
      : "fixture-41-0";
    await page
      .getByText(expectedEvent, { exact: true })
      .first()
      .waitFor({ state: "attached" });
    await check("detail");
    if (mobile) {
      await stack.getByRole("button", { name: /09 createIssue/ }).click();
      await stack
        .getByRole("button", { name: /09 createIssue/, expanded: true })
        .waitFor();
      await button(page, "Issue actions").click();
      await page.getByRole("dialog", { name: "Issue #319 actions" }).waitFor();
    } else {
      const library = stack
        .locator("summary")
        .filter({ hasText: "Library frames" });
      await library.click();
      assert.ok(await library.evaluate((el) => el.parentElement.open));
      await page.getByLabel("More issue actions").click();
      await button(page, "Archive here").waitFor();
    }
    await check("actions");
    if (mobile) await page.keyboard.press("Escape");
    else await page.getByLabel("More issue actions").click();
    await button(page, mobile ? "Back" : "Issues").click();
    await issue.waitFor();
    await applied.waitFor();
    console.log(id, "list → filters → details → stack → actions → list");
  } catch (error) {
    failures.push(id + " " + error.message);
    await page
      .screenshot({ path: join(folder, id + "-failure.png") })
      .catch(() => {});
  } finally {
    await page.close();
  }
}

let browser;
try {
  browser = await chromium.launch({
    channel: env.UI_CHROME === "1" ? "chrome" : undefined,
  });
  const cases = [
    [true, 390, 844],
    [false, 1440, 900],
  ];
  if (visual && !candidate)
    cases.push(
      [true, 320, 640],
      [true, 430, 932],
      [true, 768, 1024],
      [false, 1366, 768],
      [false, 1920, 1080],
      [true, 390, 844, true],
      [false, 1440, 900, true],
      [false, 320, 640, true],
    );
  for (const theme of ["light", "dark"]) {
    for (const [mobile, width, height, large] of cases)
      await run(browser, mobile, theme, width, height, large);
  }
} finally {
  await browser?.close();
  await server?.close();
}
if (failures.length) throw new Error(failures.join("\n"));
