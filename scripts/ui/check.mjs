/* global getComputedStyle, console, URL, document, window, requestAnimationFrame, innerWidth */
import assert from "node:assert/strict";
import { createRequire } from "node:module";
import { fileURLToPath } from "node:url";
import { join } from "node:path";
import { mkdir, mkdtemp, realpath, readdir } from "node:fs/promises";
import { tmpdir } from "node:os";
import { env, argv } from "node:process";
import { chromium } from "playwright";
import { compare } from "./images.mjs";
import { issues } from "./issues.mjs";
import { journeys } from "./journeys.mjs";
import { motion } from "./motion.mjs";

const mode = argv[2];
assert.ok(["a11y", "visual", "all", "capture", "motion"].includes(mode));
const candidate = mode === "capture";
assert.ok(!candidate || !env.CI, "CI cannot accept new references");
const visual = ["visual", "all", "capture"].includes(mode);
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
const rendered = new Set();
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
      // Exercise one revision throughout a journey, including focus after Escape.
      server: {
        host: "127.0.0.1",
        port: 4186,
        strictPort: false,
        hmr: false,
        watch: null,
      },
    });
await server?.listen();
const origin = "http://127.0.0.1:" + (port || server.httpServer.address().port);
const button = (page, name) => page.getByRole("button", { name, exact: true });

async function run(
  browser,
  mobile,
  colorScheme,
  width,
  height,
  large = false,
  journey,
  reducedMotion = "reduce",
) {
  const moving = journey === motion;
  const reference = !moving && !large && (width === 390 || width === 1440);
  const id = [
    journey?.name ?? (mobile ? "mobile" : "web"),
    colorScheme,
    width,
    moving ? reducedMotion : large ? "200pct" : "100pct",
  ].join("-");
  const page = await browser.newPage({
    viewport: { width, height },
    colorScheme,
    locale: "en-US",
    timezoneId: "UTC",
    reducedMotion,
    recordVideo:
      moving && env.UI_MOTION_VIDEO === "1"
        ? { dir: folder, size: { width, height } }
        : undefined,
    serviceWorkers: "block",
  });
  page.setDefaultTimeout(7500);
  page.on("pageerror", (error) => failures.push(id + " " + error.message));
  page.on("console", (msg) => {
    if (["warning", "error"].includes(msg.type()))
      failures.push(id + " " + msg.text());
  });
  // Layout errors such as a ResizeObserver loop can reach window without
  // an exception for Playwright's pageerror event.
  await page.addInitScript(() => {
    window.addEventListener("error", (event) => {
      if (event.message && !event.error) console.error(event.message);
    });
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
    const geometry = await page.evaluate(
      ({ narrow, touch }) => {
        const overflow = document.documentElement.scrollWidth - innerWidth;
        const outside = [];
        const small = [];
        if (narrow || touch) {
          const overlays =
            'dialog[open], [role="dialog"][aria-modal="true"], [role="alertdialog"]';
          const scope =
            document.activeElement?.closest(overlays) ??
            [...document.querySelectorAll(overlays)].findLast((el) =>
              el.checkVisibility({ visibilityProperty: true }),
            ) ??
            document;
          for (const el of scope.querySelectorAll(
            "button, summary, input, select, textarea, a[href], [role=switch]",
          )) {
            if (
              !el.checkVisibility({ visibilityProperty: true }) ||
              el.closest("[inert]")
            )
              continue;
            const { left, right, width, height } = el.getBoundingClientRect();
            const name =
              el.getAttribute("aria-label") ||
              el.innerText ||
              el.tagName + "." + el.className;
            // A popup can extend off the left edge without increasing scrollWidth.
            if (narrow && (left < -1 || right > innerWidth + 1))
              outside.push(name);
            // A labelled checkbox or switch is also activated by tapping its label.
            if (
              touch &&
              ![el, ...(el.labels ?? [])].some((target) => {
                const rect = target.getBoundingClientRect();
                return rect.width >= 48 && rect.height >= 48;
              })
            )
              small.push(name + " " + width + "×" + height);
          }
        }
        return {
          overflow,
          outside: [...new Set(outside)],
          small: [...new Set(small)],
        };
      },
      { narrow: width === 320, touch: mobile && !candidate },
    );
    if (geometry.overflow > 1)
      failures.push(name + " horizontal overflow " + geometry.overflow + "px");
    if (geometry.outside.length)
      failures.push(
        name + " controls outside viewport " + geometry.outside.join(", "),
      );
    if (geometry.small.length)
      failures.push(name + " small touch targets " + geometry.small.join(", "));
    if (reference) {
      assert.ok(!rendered.has(name), "Repeated screenshot identifier " + name);
      rendered.add(name);
    }
    if (reference && visual) {
      const image = await page.screenshot({
        path: join(folder, name + ".png"),
        animations: "disabled",
        caret: "hide",
      });
      if (
        /^(mobile-light-390-100pct-filters|signIn-light-390-100pct-start|consoleTools-light-1440-100pct-(dot|sessions|preferences))$/.test(
          name,
        )
      ) {
        const layout = await page.evaluate(() => {
          const root = document.querySelector("dialog[open]") || document.body;
          return [root, ...root.querySelectorAll("*")]
            .filter((e) => e.clientHeight && e.clientWidth)
            .slice(0, 65)
            .map((e) => {
              const { x, y, width, height } = e.getBoundingClientRect();
              return [
                e.tagName,
                ...[x, y, width, height].map(Math.round),
                getComputedStyle(e).fontSize,
              ].join(" ");
            });
        });
        console.log("Geometry", name, JSON.stringify(layout));
      }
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
    if (reference && accessibility)
      await page.addInitScript({
        path: require.resolve("axe-core/axe.min.js"),
      });
    const flow = journey ?? issues;
    await flow({
      page,
      check,
      button,
      id,
      mobile,
      origin,
      large,
      width,
      failures,
      colorScheme,
      reducedMotion,
    });
    console.log(id, flow.name);
  } catch (error) {
    failures.push(id + " " + error.message);
    await page
      .screenshot({ path: join(folder, id + "-failure.png") })
      .catch(() => {});
  } finally {
    await page.close();
    const video = page.video();
    if (video) {
      await video.saveAs(join(folder, id + ".webm"));
      await video.delete();
    }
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
  // Each journey uses a fresh browser context. Limit concurrency to two pages.
  await Promise.all(
    ["light", "dark"].map(async (theme) => {
      if (mode === "motion" || (visual && !candidate)) {
        for (const preference of ["no-preference", "reduce"]) {
          for (const [mobile, width, height] of [
            [true, 390, 844],
            [false, 1440, 900],
            [false, 320, 640],
          ])
            await run(
              browser,
              mobile,
              theme,
              width,
              height,
              false,
              motion,
              preference,
            );
        }
      }
      if (mode === "motion") return;
      for (const [mobile, width, height, large] of cases)
        await run(browser, mobile, theme, width, height, large);
      for (const [client, journey] of journeys) {
        const mobile = client === "android";
        const small = mobile || client === "login";
        await run(
          browser,
          mobile,
          theme,
          small ? 390 : 1440,
          small ? 844 : 900,
          false,
          journey,
        );
        if (visual && !candidate)
          await run(browser, mobile, theme, 320, 640, false, journey);
      }
    }),
  );
} finally {
  await browser?.close();
  await server?.close();
}
if (failures.length) throw new Error(failures.join("\n"));
if (visual && !candidate) {
  const files = await readdir(new URL("./references/", import.meta.url));
  const stale = files.filter(
    (file) => file.endsWith(".tiles.png") && !rendered.has(file.slice(0, -10)),
  );
  assert.deepEqual(stale, [], "Unexercised references: " + stale.join(", "));
}
if (mode !== "motion")
  console.log(rendered.size, "primary viewport states checked");
