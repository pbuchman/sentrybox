import { Buffer } from "node:buffer";
import process from "node:process";
import { URL, URLSearchParams } from "node:url";
import assert from "node:assert/strict";
import test from "node:test";
import { readFile } from "node:fs/promises";
import { setTimeout as delay } from "node:timers/promises";
import { chromium, expect } from "@playwright/test";
import {
  readPreviewRecord,
  withVerifiedPreview,
} from "../../../deploy/preview/preview.mjs";
import {
  buildSeed,
  seedPreview,
  verifyPersistence,
  verifyExport,
  readJson,
  listRows,
  readHistory,
  readHistoryIds,
  sortKeys,
  ordering,
  filterValues,
  neighbours,
  ingestGroups,
  nextEvent,
} from "../../../scripts/acceptance/refined-preview-seed.mjs";

// This integration suite never accepts a base URL. All requests go to a
// disposable C1 session with a verified image and its own short-lived TLS key.
async function launchIsolated(s) {
  const host = new URL(s.privateOrigin).hostname;
  return chromium.launch({
    headless: true,
    args: [
      "--no-proxy-server",
      "--host-resolver-rules=MAP " + host + " 127.0.0.1, MAP * ~NOTFOUND",
      "--ignore-certificate-errors-spki-list=" + s.spki,
    ],
  });
}
async function openPage(browser, s) {
  const context = await browser.newContext({
    viewport: { width: 1440, height: 900 },
    baseURL: s.privateOrigin,
    acceptDownloads: true,
    serviceWorkers: "block",
  });
  const page = await context.newPage();
  page.setDefaultTimeout(6500);
  page.setDefaultNavigationTimeout(12000);
  const issues = [];
  const writes = [];
  page.on("pageerror", () => issues.push("page error"));
  page.on("request", (request) => {
    const url = new URL(request.url());
    if (
      !["data:", "blob:"].includes(url.protocol) &&
      url.origin !== s.privateOrigin
    )
      issues.push("outside request");
    if (["POST", "DELETE"].includes(request.method()))
      writes.push({ method: request.method(), path: url.pathname });
  });
  return { context, page, writes, issues };
}
const button = (page, name) => page.getByRole("button", { name, exact: true });
const more = (page) => page.getByLabel("More issue actions");
const metadata = (page) => page.getByLabel("Selected occurrence metadata");
async function download(page, link) {
  const [item] = await Promise.all([
    page.waitForEvent("download"),
    link.click(),
  ]);
  try {
    const path = await item.path();
    return await readFile(path);
  } finally {
    await item.delete();
  }
}

const row = (page, id) => page.locator('[data-issue-row="' + id + '"]');
const rows = (page) => page.locator("[data-issue-row]");
const ids = (values) => values.map((item) => item.id);
const rowIds = (page) =>
  rows(page).evaluateAll((elements) =>
    elements.map((r) => Number(r.getAttribute("data-issue-row"))),
  );
const search = (page) => page.getByRole("searchbox", { name: "Search issues" });
const detailPath = (g) => "/?project=" + g.project + "&issue=" + g.id;
const readIssue = (s, g) => readJson(s, "/api/issues/" + g.id);
const poll = async (fn, done) => {
  const start = Date.now();
  while (Date.now() - start < 20000) {
    const result = await fn();
    if (done(result)) return result;
    await delay(240);
  }
  throw Error("Expected state did not settle");
};
async function checkedRows(page, expected) {
  await expect.poll(() => rowIds(page)).toEqual(expected);
}
async function openQueue(page, facts) {
  await page.goto("/?project=shop-api");
  const expected = ids(ordering(facts.shop, "last-desc")).slice(0, 50);
  await checkedRows(page, expected);
  return expected;
}
async function assertScope(state, slug) {
  assert.equal(new URL(state.page.url()).searchParams.get("project"), slug);
  assert.deepEqual(state.issues, []);
}
async function openDetail(page, g) {
  await page.goto(detailPath(g));
  await expect(metadata(page)).toContainText(g.events[0].id);
}
async function verifyDownloads(page, plan, facts) {
  await page.goto(
    "/?project=shop-api&environment=staging&release=rev-0&issue=" +
      facts.webhook.id,
  );
  await expect(metadata(page)).toContainText(facts.latestMatch);
  await expect(page.getByText("48 of 143 retained events match")).toBeVisible();
  await expect(page.getByText(/Resolve affects all 143 events/)).toBeVisible();
  const event = await download(
    page,
    page.getByRole("link", { name: /Download occurrence/ }),
  );
  assert.deepEqual(verifyExport(event, [plan.matchingEvents[0]], "event"), [
    facts.latestMatch,
  ]);
  await more(page).click();
  const archive = await download(
    page,
    page.getByRole("link", { name: "Download issue" }),
  );
  assert.deepEqual(
    verifyExport(archive, facts.webhook.events, "group"),
    facts.exports,
  );
}
async function verifyOrders(s, page, facts) {
  const sort = page.getByRole("combobox", { name: "Sort issues" });
  await openQueue(page, facts);
  for (const key of sortKeys) {
    const expected = ordering(facts.shop, key);
    const observed = await listRows(s, "shop-api", [["sort", key]]);
    assert.deepEqual(ids(observed), ids(expected));
    if (key !== "last-desc") await sort.selectOption(key);
    await checkedRows(page, ids(expected.slice(0, 50)));
    for (let offset = 50; offset < expected.length; offset += 50) {
      await button(page, "Load more").click();
      await checkedRows(page, ids(expected.slice(0, offset + 50)));
    }
    await expect(button(page, "Load more")).toHaveCount(0);
    if (key.startsWith("first") || key.startsWith("last")) {
      const first = key.startsWith("first");
      await expect(
        page.getByRole("columnheader", {
          name: first ? /First seen/ : /Last seen/,
        }),
      ).toBeVisible();
      for (const g of expected.slice(0, 3)) {
        const stamp = row(page, g.id).locator("time").first();
        await expect(stamp).toHaveAttribute(
          "datetime",
          g.events.at(first ? -1 : 0).occurredAt,
        );
      }
    }
  }
}
async function verifyHistory(s, page, plan, facts) {
  const group = facts.webhook;
  assert.deepEqual(await readHistoryIds(s, group), ids(plan.webhookEvents));
  assert.deepEqual(
    await readHistoryIds(s, group, filterValues),
    ids(plan.matchingEvents),
  );
  for (const n of [1, 31, 75, 140]) {
    const e = group.events[n - 1];
    const near = neighbours(group.events, e.id);
    const data = await readHistory(s, group, [["anchor", e.id]]);
    assert.equal(data.selectedId, e.id);
    assert.equal(data.firstId, group.events.at(-1).id);
    assert.equal(data.latestId, facts.latest);
    assert.equal(data.olderId, near.older);
    assert.equal(data.newerId, near.newer);
    await page.goto(detailPath(group) + "&event=" + e.id);
    await expect(metadata(page)).toContainText(e.id);
    await expect(metadata(page)).toContainText(e.release);
    await expect(
      page.getByRole("list", { name: "Application stack frames" }),
    ).toContainText("handleWebhook");
    await expect(page.getByRole("heading", { level: 1 })).toBeFocused();
    const jump = button(page, "Jump to stack");
    for (
      let tab = 0;
      tab < 6 &&
      !(await jump.evaluate((el) => el === globalThis.document.activeElement));
      tab++
    )
      await page.keyboard.press("Tab");
    await expect(jump).toBeFocused();
  }
  await page.goto(detailPath(group) + "&event=" + plan.expiredId);
  await expect(
    page.getByRole("heading", { name: "Occurrence no longer retained" }),
  ).toBeVisible();
  await expect(metadata(page)).toHaveCount(0);
  await button(page, "Open latest retained occurrence").click();
  await expect(metadata(page)).toContainText(facts.latest);
  await page.goto(
    "/?scope=set&project=shop-api&project=billing&environment=staging&release=rev-0&issue=" +
      group.id,
  );
  await expect(metadata(page)).toContainText(facts.latestMatch);
  await expect(button(page, "Resolve")).toBeDisabled();
  await button(page, "All events").click();
  await button(page, "Latest").click();
  await expect(metadata(page)).toContainText(facts.latest);
  await expect(page.getByText("Outside the current filters")).toBeVisible();
  await page.reload();
  await expect(metadata(page)).toContainText(facts.latest);
  await button(page, "Return to matches").click();
  await expect(metadata(page)).toContainText(facts.latestMatch);
}

async function filterPanel(page) {
  await button(page, "Filters").click();
  const panel = page.getByRole("dialog", { name: "Filters" });
  await panel.getByRole("combobox", { name: "Time range" }).selectOption("30d");
  await button(panel, "Show issues").click();
}
async function verifyFilterFocus(page, facts) {
  const results = [];
  await openQueue(page, facts);
  const start = page.url();
  const trigger = button(page, "Filters");
  const panel = page.getByRole("dialog", { name: "Filters" });
  const staging = panel.getByRole("checkbox", { name: /staging/ });
  const last = panel.getByRole("checkbox").last();
  const footer = panel.locator("footer");
  for (const [width, height] of [
    [1280, 800],
    [390, 844],
    [844, 390],
  ]) {
    await page.setViewportSize({ width, height });
    await trigger.click();
    await staging.check();
    await expect(footer).toBeInViewport({ ratio: 1 });
    const before = await footer.boundingBox();
    await last.focus();
    await page.keyboard.press("Tab");
    await expect(button(panel, "Clear")).toBeFocused();
    await expect(button(panel, "Clear")).toBeInViewport({ ratio: 1 });
    await page.keyboard.press("Shift+Tab");
    await expect(last).toBeFocused();
    await expect(last).toBeInViewport({ ratio: 1 });
    await expect(footer).toBeInViewport({ ratio: 1 });
    assert.deepEqual(await footer.boundingBox(), before);
    const scroll = await panel
      .locator(".filter-scroll")
      .evaluate((el) => el.scrollTop);
    if (height < 400) assert(scroll > 0);
    await expect(staging).toBeChecked();
    await page.keyboard.press("Escape");
    await expect(trigger).toBeFocused();
    assert.equal(page.url(), start);
    results.push({ width, height, scroll, bottom: before.y + before.height });
  }
  await page.setViewportSize({ width: 1440, height: 900 });
  return results;
}

async function verifyContrast(page, facts) {
  const results = [];
  const [id] = await openQueue(page, facts);
  const first = row(page, id);
  const input = first.getByRole("checkbox");
  const link = first.getByRole("link");
  for (const colorScheme of ["light", "dark"]) {
    await page.emulateMedia({ colorScheme });
    await input.check();
    await input.focus();
    await page.keyboard.press("Tab");
    await expect(link).toBeFocused();
    const sample = await link.evaluate((active) => {
      const style = (el) => globalThis.getComputedStyle(el);
      function background(el) {
        const bg = style(el).backgroundColor;
        return bg === "rgba(0, 0, 0, 0)" && el.parentElement
          ? background(el.parentElement)
          : bg;
      }
      function luminance(rgb) {
        const [red, green, blue] = rgb
          .match(/[0-9.]+/gu)
          .slice(0, 3)
          .map((c) => Number(c) / 255)
          .map((c) =>
            c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4,
          );
        return 0.2126 * red + 0.7152 * green + 0.0722 * blue;
      }
      function contrast(color, el) {
        const a = luminance(color),
          b = luminance(background(el));
        return (Math.max(a, b) + 0.05) / (Math.min(a, b) + 0.05);
      }
      const doc = active.ownerDocument;
      const elements = [
        ...doc.querySelectorAll(
          ".issue-title,.queue-service,.queue-id,.queue-state,.queue-count,.queue-time>span:nth-child(2),.status-tabs button,.issue-selection-actions button,.project-link,.result-count",
        ),
      ].filter((el) => el.getBoundingClientRect().height > 0);
      const selected = active.closest(".queue-row.is-selected");
      const shapes = [...doc.querySelectorAll(".severity-icon svg")].map(
        (el) => el.innerHTML,
      );
      return {
        surface: background(active),
        focus: contrast(style(active).outlineColor, active),
        text: Math.min(...elements.map((el) => contrast(style(el).color, el))),
        samples: elements.length,
        outline:
          style(active).outlineStyle !== "none" &&
          parseFloat(style(active).outlineWidth) > 0,
        selected: Boolean(selected && style(selected).boxShadow !== "none"),
        shapes: new Set(shapes).size,
      };
    });
    assert(sample.outline && sample.selected && sample.samples >= 13);
    assert(sample.focus >= 3 && sample.text >= 4.5);
    assert.equal(sample.shapes, 3);
    for (const name of ["Warning", "Error", "Fatal"])
      await expect(
        page.getByRole("img", { name, exact: true }).first(),
      ).toBeVisible();
    await expect(button(page, "Disabled project (disabled)")).toBeVisible();
    results.push({ colorScheme, ...sample });
    await input.uncheck();
  }
  assert.notEqual(results[0].surface, results[1].surface);
  await page.emulateMedia({ colorScheme: "light" });
  return results;
}

async function verifyFilterTiming(s, page, facts) {
  // Freeze the browser debounce only. The server still computes the 30-day range.
  const timed = await openPage(page.context().browser(), s);
  const delays = [0, 300, 349, 351, 600];
  try {
    const clock = timed.page.clock;
    const anchor = Date.parse(s.clock);
    await clock.install({ time: new Date(anchor - 60000) });
    await clock.pauseAt(new Date(anchor));
    for (const ms of delays) {
      for (const [query, expected] of [
        ["no-matching-title", []],
        ["Discount 100%_off", [facts.shop[8].id]],
      ]) {
        await openQueue(timed.page, facts);
        const term = search(timed.page);
        await term.fill(query);
        await clock.runFor(ms);
        await filterPanel(timed.page);
        await clock.runFor(700);
        const applied = new URL(timed.page.url()).searchParams;
        assert.equal(applied.get("query"), query);
        assert.equal(applied.get("window"), "30d");
        await expect(term).toHaveValue(query);
        await expect(
          timed.page.getByText(expected.length ? /^1 issue$/ : /^0 issues$/),
        ).toBeVisible();
        await checkedRows(timed.page, expected);
      }
    }
    assert.deepEqual(timed.issues, []);
    assert.deepEqual(timed.writes, []);
    return delays;
  } finally {
    await timed.context.close();
  }
}

async function verifyFilters(s, state, facts) {
  const { page, context } = state;
  await openQueue(page, facts);
  const term = search(page);
  await term.pressSequentially(
    "environment:staging service:whatsapp-service Webhook",
  );
  await term.press("Enter");
  await checkedRows(page, [facts.webhook.id]);
  assert.equal(new URL(page.url()).searchParams.get("query"), "Webhook");
  await button(page, "Clear all").click();
  await checkedRows(page, ids(ordering(facts.shop, "last-desc")).slice(0, 50));
  const text = filterValues
    .filter(([key]) => key !== "window")
    .map((pair) => pair.join(":"))
    .join(" ");
  // Use the headless browser's clipboard with synthetic, public filter text only.
  await context.grantPermissions(["clipboard-write"], {
    origin: s.privateOrigin,
  });
  await term.focus();
  await page.evaluate(async (input) => {
    globalThis.document.querySelector('input[type="search"]').addEventListener(
      "paste",
      (e) => {
        if (e.isTrusted)
          globalThis.document.documentElement.dataset.pasted = "true";
      },
      { once: true },
    );
    await globalThis.navigator.clipboard.writeText(input);
  }, text);
  await page.keyboard.press("ControlOrMeta+v");
  await expect(page.locator("html")).toHaveAttribute("data-pasted", "true");
  await expect(term).toHaveValue(text);
  await term.press("Enter");
  await checkedRows(page, facts.filteredIds);
  await filterPanel(page);
  const query = new URL(page.url()).searchParams;
  for (const [key, value] of filterValues) {
    const token = ["release", "service"].includes(key)
      ? "~v1:s:" + Buffer.from(value).toString("base64url")
      : value;
    assert(query.getAll(key).includes(token), "Filter lost during apply");
  }
  await checkedRows(page, facts.filteredIds);
  await button(page, "Saved views").click();
  const panel = page.getByRole("dialog", { name: "Saved views" });
  await panel.getByLabel("View name").fill("Verified staging");
  await button(panel, "Save view").click();
  if (await panel.isVisible()) await page.keyboard.press("Escape");
  await button(page, "Clear all").click();
  await button(page, "Saved views").click();
  await button(panel, "Open Verified staging").click();
  await checkedRows(page, facts.filteredIds);
  await row(page, facts.webhook.id).getByRole("link").click();
  await expect(metadata(page)).toContainText(facts.latestMatch);
  await expect(metadata(page)).toContainText("whatsapp-service");
  await expect(page.getByText("48 of 143 retained events match")).toBeVisible();
  await openQueue(page, facts);
  await term.fill("not-a-real-match");
  await filterPanel(page);
  await expect(
    page.getByRole("heading", { name: "No issues match these filters" }),
  ).toBeVisible();
  await expect(term).toHaveValue("not-a-real-match");
  assert.equal(
    new URL(page.url()).searchParams.get("query"),
    "not-a-real-match",
  );
  await checkedRows(page, []);
  for (const wait of [70, 400]) {
    await openQueue(page, facts);
    await term.fill("no-filter-leak");
    await delay(wait);
    await button(page, "P".repeat(95)).click();
    await checkedRows(page, [facts.billing.id]);
    await delay(735);
    await checkedRows(page, [facts.billing.id]);
    await expect(term).toHaveValue("");
    await assertScope(state, "billing");
    await page.goBack();
    await expect(term).toHaveValue(wait === 70 ? "" : "no-filter-leak");
  }
  for (const [input, group] of [
    ["100%_off", facts.shop[8]],
    ["service:unknown", facts.shop[9]],
    ['service:"~v1:n"', facts.shop[10]],
  ]) {
    await openQueue(page, facts);
    await term.fill(input);
    await term.press("Enter");
    await checkedRows(page, [group.id]);
  }
}
async function verifyNavigation(page, facts) {
  await page.setViewportSize({ width: 980, height: 700 });
  const order = ids(ordering(facts.shop, "last-desc"));
  await openQueue(page, facts);
  for (const rank of [7, 8, 9, ...(order.length > 100 ? [106] : [])]) {
    if (rank > 100) {
      for (const count of [100, 113]) {
        await button(page, "Load more").click();
        await expect(rows(page)).toHaveCount(count);
      }
    }
    const id = order[rank - 1];
    const item = row(page, id);
    const link = item.getByRole("link");
    await item.getByRole("checkbox").check();
    await link.evaluate((x) => x.scrollIntoView({ block: "center" }));
    const y = (await link.boundingBox()).y;
    await link.focus();
    await page.keyboard.press("Enter");
    await expect(metadata(page)).toBeVisible();
    if (rank === 8) await page.goBack();
    else
      await page
        .getByRole("navigation", { name: "Breadcrumb" })
        .getByText("Issues", { exact: true })
        .click();
    await expect(link).toBeFocused();
    assert(Math.abs((await link.boundingBox()).y - y) <= 2);
    await expect(page.locator("[data-issue-checkbox]:checked")).toHaveCount(0);
    await page.goForward();
    await expect(metadata(page)).toBeVisible();
    await page.goBack();
    await expect(link).toBeFocused();
  }
  await page.setViewportSize({ width: 1440, height: 900 });
}

async function verifyCatalogueAndArchive(s, state, facts) {
  const { page, writes } = state;
  const initial = writes.length;
  for (const [project, title] of [
    ["done", "No open issues"],
    ["empty", "No events in the retention period"],
  ]) {
    await page.goto("/?project=" + project);
    await expect(page.getByRole("heading", { name: title })).toBeVisible();
  }
  await page.goto("/?project=disabled");
  await expect(page.getByText(/disabled · Read only/).first()).toBeVisible();
  await page.goto("/?scope=all");
  await expect(rows(page).first()).toBeVisible();
  await expect(page.locator("[data-issue-checkbox]")).toHaveCount(0);
  await page.goto("/?project=shop-api&" + new URLSearchParams(filterValues));
  await checkedRows(page, facts.filteredIds);
  await page.getByRole("checkbox", { name: /^Select displayed/ }).check();
  await button(page, "Archive here").click();
  await expect(
    page.getByText("Loaded issues are hidden on this browser"),
  ).toBeVisible();
  await page.reload();
  await expect(
    page.getByText("Loaded issues are hidden on this browser"),
  ).toBeVisible();
  assert.deepEqual(
    (await readJson(s, "/api/operator/project-counts")).counts,
    facts.counts,
  );
  const other = await openPage(page.context().browser(), s);
  try {
    await other.page.goto(
      "/?project=shop-api&" + new URLSearchParams(filterValues),
    );
    await checkedRows(other.page, facts.filteredIds);
    assert.deepEqual(other.issues, []);
  } finally {
    await other.context.close();
  }
  await button(page, "Hidden on this browser").click();
  await checkedRows(page, facts.filteredIds);
  await page.getByRole("checkbox", { name: /^Select displayed/ }).check();
  await button(page, "Unarchive").click();
  await button(page, "Open").click();
  await checkedRows(page, facts.filteredIds);
  assert.equal(writes.length, initial);
}

async function verifyDensity(page, facts) {
  const results = [];
  for (const [width, height, minimum, filtered] of [
    [1280, 800, 8, false],
    [1440, 900, 9, false],
    [761, 800, 4, false],
    [1280, 800, 7, true],
    [1440, 900, 8, true],
    [390, 844, 1, true],
  ]) {
    await page.setViewportSize({ width, height });
    await page.goto(
      "/?project=shop-api" +
        (filtered ? "&" + new URLSearchParams(filterValues) : ""),
    );
    const expected = filtered
      ? facts.filteredIds
      : ids(ordering(facts.shop, "last-desc")).slice(0, 50);
    await checkedRows(page, expected);
    await page.evaluate(() => globalThis.document.fonts.ready);
    const names = await rows(page)
      .getByRole("link")
      .evaluateAll((els) => els.map((el) => el.getAttribute("aria-label")));
    assert.equal(new Set(names).size, expected.length);
    for (const [i, id] of expected.entries()) {
      const group = facts.shop.find((g) => g.id === id);
      const e = group.events.find(
        (event) =>
          !filtered ||
          (event.environment === "staging" && event.level === "error"),
      );
      assert.equal(
        names[i],
        "shop-api#" +
          id +
          " · " +
          (e.service ?? "Unknown service") +
          " · " +
          group.title,
      );
    }
    const measure = () =>
      rows(page).evaluateAll((items) => {
        const bar = globalThis.document.querySelector(
          ".issue-selection-actions",
        );
        const end =
          bar && globalThis.getComputedStyle(bar).position === "fixed"
            ? bar.getBoundingClientRect().top
            : globalThis.innerHeight;
        const rects = items.map((el) => el.getBoundingClientRect());
        return {
          first: rects[0].y,
          complete: rects.filter(
            (r) => r.height > 0 && r.y >= 0 && r.bottom <= end,
          ).length,
          overflow:
            globalThis.document.documentElement.scrollWidth -
            globalThis.innerWidth,
        };
      });
    const before = await measure();
    await row(page, expected[0]).getByRole("checkbox").check();
    const after = await measure();
    assert(before.overflow <= 0 && after.overflow <= 0);
    assert.equal(after.first, before.first);
    if (width >= 1280) assert(before.first <= 220);
    assert(before.complete >= minimum && after.complete >= minimum);
    results.push({
      width,
      filtered,
      y: Math.round(before.first),
      rows: after.complete,
    });
  }
  await page.setViewportSize({ width: 1440, height: 900 });
  return results;
}
async function verifyHitAreas(page, facts) {
  await openQueue(page, facts);
  const hit = async (target) => {
    const { x, y, correct } = await target.evaluate((el) => {
      const r = el.getBoundingClientRect(),
        x = r.left + r.width / 2,
        y = r.top + r.height / 2;
      const found = globalThis.document.elementFromPoint(x, y);
      return { x, y, correct: el === found && !el.closest(".project-rail") };
    });
    assert(correct);
    await page.mouse.click(x, y);
    await expect(target).toBeChecked();
    await expect(target).toBeFocused();
    await page.keyboard.press("Space");
    await expect(target).not.toBeChecked();
    return y;
  };
  let centres = 0;
  for (const width of [761, 768, 1280, 1440, 1462, 1463, 1920]) {
    await page.setViewportSize({ width, height: 800 });
    await expect(page.getByRole("table", { name: "Issues" })).toBeVisible();
    for (const y of [0, 120, 240]) {
      const reached = await page.evaluate((offset) => {
        globalThis.window.scrollTo({ top: offset, behavior: "instant" });
        return globalThis.scrollY;
      }, y);
      if (y && !reached) continue;
      const top = await hit(
        page.getByRole("checkbox", { name: /^Select displayed issues/ }),
      );
      const id = await page
        .locator("[data-issue-checkbox]")
        .evaluateAll(
          (boxes, y) =>
            boxes
              .find((el) => el.getBoundingClientRect().top > y + 24)
              ?.getAttribute("data-issue-checkbox"),
          top,
        );
      assert(id);
      await hit(row(page, id).getByRole("checkbox"));
      centres += 2;
      assert.equal(new URL(page.url()).searchParams.get("project"), "shop-api");
    }
  }
  await page.setViewportSize({ width: 1440, height: 900 });
  return centres;
}
async function verifyExceptions(page, facts) {
  await page.emulateMedia({ colorScheme: "dark" });
  await openDetail(page, facts.shop[11]);
  await button(page, "Show 4 more").click();
  const crumbs = page.locator(".breadcrumb-list li");
  await expect(crumbs).toHaveCount(10);
  const times = await crumbs
    .locator("time")
    .evaluateAll((nodes) => nodes.map((el) => el.dateTime));
  assert.equal(times.length, 9);
  assert.notEqual(times[0].slice(0, 10), times[8].slice(0, 10));
  for (let i = 1; i < 9; i++)
    assert.equal(Date.parse(times[i]) - Date.parse(times[i - 1]), 5000);
  await expect(crumbs.last()).toContainText("No timestamp");
  const frames = page.getByRole("list", { name: "Application stack frames" });
  await expect(frames).toContainText("żółć");
  for (const width of [320, 390, 759, 760, 761, 768, 805, 831, 832, 980]) {
    await page.setViewportSize({ width, height: 800 });
    await expect(frames).toBeVisible();
    assert(
      await page.evaluate(
        () =>
          globalThis.document.documentElement.scrollWidth <=
          globalThis.innerWidth,
      ),
    );
  }
  await page.setViewportSize({ width: 1440, height: 900 });
  await page
    .locator("summary")
    .filter({ hasText: /Library frames\s+1/ })
    .click();
  await expect(
    page.getByRole("list", { name: "Library stack frames" }),
  ).toContainText("emit");
  await page.getByText("Tags, context & extras", { exact: true }).click();
  await expect(page.locator(".code-grid")).toContainText("REDACTED");
  await openDetail(page, facts.shop[9]);
  await expect(
    page.getByText(/SDK did not mark an application frame/),
  ).toBeVisible();
  await expect(frames).toHaveCount(0);
  await openDetail(page, facts.shop[12]);
  await expect(page.getByText(/reached a retention limit/)).toBeVisible();
  await page.getByText("Raw event data").click();
  await expect(page.locator(".raw-event code")).toContainText(
    "truncationReasons",
  );
  await page.emulateMedia({ colorScheme: "light" });
}

// Interrupt only the reply, after the real isolated server has returned a status.
// CDP sees credentials in memory. No request bodies, headers or traces are logged.
async function loseResponse(page, path, operation) {
  const cdp = await page.context().newCDPSession(page);
  const target = new URL(path, page.url()).href;
  const result = [];
  let protocolError = false;
  cdp.on("Fetch.requestPaused", (event) => {
    const lose =
      event.request.url === target &&
      event.request.method === "POST" &&
      result.length === 0;
    if (lose) result.push(event.responseStatusCode);
    const action = lose
      ? cdp.send("Fetch.failRequest", {
          requestId: event.requestId,
          errorReason: "Failed",
        })
      : cdp.send("Fetch.continueRequest", { requestId: event.requestId });
    void action.catch(() => {
      protocolError = true;
    });
  });
  await cdp.send("Fetch.enable", {
    patterns: [{ urlPattern: target, requestStage: "Response" }],
  });
  try {
    await operation();
    assert(
      !protocolError && result.length === 1,
      "Response loss was not observed",
    );
    return result[0];
  } finally {
    await cdp.send("Fetch.disable");
    await cdp.detach();
  }
}
const createdSlug = "preview-qa";
async function verifyProvisioning(s, state) {
  const { page, writes } = state;
  await page.goto("/?project=empty");
  const attempts = [];
  const listener = (request) => {
    if (
      new URL(request.url()).pathname === "/api/projects" &&
      request.method() === "POST"
    ) {
      attempts.push(request.headers()["idempotency-key"]);
    }
  };
  page.on("request", listener);
  const form = page.getByRole("dialog", { name: "New project" });
  const name = "Zażółć " + String.fromCodePoint(0x10400) + " e\u0301";
  async function fill(slug) {
    await button(page, "New project").click();
    await form.getByLabel("Project name").fill(" " + name + " ");
    await form.getByLabel("Project slug").fill(slug);
    await form.getByLabel("Provisioning token").fill(s.authorization());
  }
  try {
    const before = writes.length;
    const field = form.getByLabel("Project name");
    const slug = form.getByLabel("Project slug");
    await page.setViewportSize({ width: 390, height: 844 });
    await button(page, "New project").click();
    await slug.fill("Bad_slug");
    await expect(slug).toHaveAttribute("aria-invalid", "true");
    for (const [value, size, invalid] of [
      ["   ", 0, true],
      [" Ż ", 1, false],
      ["Z\u0307".repeat(100), 100, false],
      [String.fromCodePoint(0x10400).repeat(101), 101, true],
      ["a\u0007b", 3, true],
    ]) {
      await field.fill(value);
      await expect(
        form.getByText(new RegExp("^" + size + " of 100 characters")),
      ).toBeVisible();
      await expect(field).toHaveAttribute("aria-invalid", String(invalid));
    }
    await field.fill(name);
    await page.setViewportSize({ width: 844, height: 390 });
    await expect(field).toBeFocused();
    await expect(field).toHaveValue(name);
    await page.keyboard.press("Tab");
    await expect(slug).toBeFocused();
    await expect(slug).toHaveValue("Bad_slug");
    await slug.fill("a".repeat(64));
    await expect(slug).toHaveAttribute("aria-invalid", "true");
    await slug.fill(createdSlug);
    await expect(slug).toHaveAttribute("aria-invalid", "false");
    await button(form, "Cancel").click();
    await page.setViewportSize({ width: 1440, height: 900 });
    assert.equal(writes.length, before);
    await fill(createdSlug);
    await button(form, "Cancel").click();
    await expect(form).toHaveCount(0);
    assert.equal(writes.length, before);
    await fill("shop-api");
    const submit = button(form, "Create project");
    await submit.click();
    await expect(form.getByRole("alert")).toContainText("already in use");
    assert((await form.getByLabel("Provisioning token").inputValue()) === "");
    await button(form, "Cancel").click();
    await fill(createdSlug);
    const status = await loseResponse(page, "/api/projects", async () => {
      await submit.click();
      await expect(form.getByRole("alert")).toContainText(
        "same project details",
      );
    });
    assert.equal(status, 201);
    assert.equal(attempts.length, 2);
    const created = async () =>
      (await readJson(s, "/api/projects")).items.filter(
        (p) => p.slug === createdSlug,
      );
    const first = await created();
    assert(first.length === 1 && first[0].name === name.normalize("NFC"));
    await page.reload();
    await fill(createdSlug);
    const answer = page.waitForResponse(
      (r) =>
        new URL(r.url()).pathname === "/api/projects" &&
        r.request().method() === "POST",
    );
    await submit.click();
    assert.equal((await answer).status(), 200);
    await expect(form.getByText("Staging ingest is ready")).toBeVisible();
    assert(
      attempts.length === 3 &&
        attempts[1] &&
        attempts[1] === attempts[2] &&
        attempts[0] !== attempts[1],
    );
    const clean = await form.getByTestId("project-dsn").evaluate(
      (el, { origin, id }) => {
        const raw = el.textContent;
        const url = new globalThis.URL(raw);
        return (
          url.origin === origin &&
          url.pathname === "/" + id &&
          /^[a-f0-9]{32}$/.test(url.username) &&
          [globalThis.localStorage, globalThis.sessionStorage].every(
            (store) =>
              !JSON.stringify(store).includes(raw) &&
              !JSON.stringify(store).includes(url.username) &&
              !/[a-f0-9]{64}/.test(JSON.stringify(Object.values(store))),
          )
        );
      },
      { origin: s.ingestOrigin, id: first[0].id },
    );
    assert(clean, "Receipt did not remain private");
    await button(form, "Done").click();
    assert.deepEqual(await created(), first);
    assert.equal(writes.length, before + 3);
  } finally {
    page.off("request", listener);
    attempts.length = 0;
  }
}

async function verifyDeliveries(s, state, facts) {
  const { page, writes } = state;
  const before = writes.length;
  await openDetail(page, facts.webhook);
  await page.getByText("Delivery", { exact: true }).click();
  await expect(button(page, "Retry delivery")).toHaveCount(0);
  const original = (await readIssue(s, facts.webhook)).deliveries;
  assert(
    original.length > 0 &&
      original.every(
        (d) =>
          d.state === "suppressed" &&
          d.attempts === 0 &&
          d.redrives.length === 0,
      ),
  );
  if (s.profile === "standard") {
    assert.equal(facts.receiver, null);
    assert.equal(writes.length, before);
    return 0;
  }
  const group = facts.receiver;
  assert(group);
  const current = async () => (await readIssue(s, group)).deliveries[0];
  const first = await poll(current, (d) => d?.state === "dead_letter");
  assert(
    first.attempts === 1 &&
      first.lastError?.includes("HTTP 400") &&
      first.redrives.length === 0,
  );
  await page.goto(
    "/?scope=set&project=receiver&project=shop-api&issue=" + group.id,
  );
  await expect(metadata(page)).toContainText(group.events[0].id);
  await page.getByText("Delivery", { exact: true }).click();
  const retry = button(page, "Retry delivery");
  await expect(retry).toBeDisabled();
  const openPrompt = async () => {
    await openDetail(page, group);
    await page.getByText("Delivery", { exact: true }).click();
    await retry.click();
    const dialog = page.getByRole("dialog", { name: "Retry delivery?" });
    await expect(dialog).toContainText("receiver");
    await expect(dialog).toContainText("#" + group.id);
    await expect(dialog).toContainText("#" + first.id);
    await expect(button(page, "Cancel")).toBeFocused();
  };
  await openPrompt();
  await page.keyboard.press("Escape");
  await expect(retry).toBeFocused();
  assert.equal(writes.length, before);
  const path = "/api/webhook-deliveries/" + first.id + "/retry";
  const confirm = button(page, "Queue retry");
  // Hold another independent confirmation open. Its snapshot must expire when this one commits.
  const rival = await openPage(page.context().browser(), s);
  try {
    await openDetail(rival.page, group);
    await rival.page.getByText("Delivery", { exact: true }).click();
    await button(rival.page, "Retry delivery").click();
    await expect(button(rival.page, "Queue retry")).toBeVisible();
    await retry.click();
    const response = page.waitForResponse(
      (r) => new URL(r.url()).pathname === path,
    );
    await confirm.dblclick();
    assert.equal((await response).status(), 202);
    await expect(
      page.getByText("Delivery retry queued.", { exact: true }),
    ).toBeVisible();
    await button(rival.page, "Queue retry").click();
    await expect(rival.page.getByText(/Delivery changed/)).toBeVisible();
    assert.deepEqual(rival.writes, []);
    assert.deepEqual(rival.issues, []);
  } finally {
    await rival.context.close();
  }
  const finished = async (count) =>
    poll(
      current,
      (d) =>
        d.redrives.length === count &&
        d.redrives.every(
          (x) =>
            x.state === "dead_letter" &&
            x.attempts === 1 &&
            x.originalOutboxId === first.id,
        ),
    );
  await finished(1);
  assert.deepEqual(writes.slice(before), [{ method: "POST", path }]);
  // A second, deliberate retry has its acknowledgment dropped. A reread is the only recovery.
  await openPrompt();
  const status = await loseResponse(page, path, async () => {
    await confirm.click();
    await expect(page.getByText(/Retry outcome unknown/)).toBeVisible();
  });
  assert.equal(status, 202);
  const after = await finished(2);
  assert.equal(new Set(after.redrives.map((d) => d.id)).size, 2);
  assert.deepEqual(writes.slice(before), [
    { method: "POST", path },
    { method: "POST", path },
  ]);
  return after.redrives.length;
}
async function beginDelete(page, count, outsideCount = 0) {
  await more(page).click();
  await button(page, "Delete permanently").click();
  const dialog = page.getByRole("dialog");
  await expect(dialog).toContainText(count + " event");
  await expect(dialog).toContainText("cancels pending deliveries");
  if (outsideCount)
    await expect(dialog).toContainText(
      outsideCount + " events are outside the current filters.",
    );
  else await expect(dialog).not.toContainText("outside");
  await expect(button(dialog, "Cancel")).toBeFocused();
  return dialog.getByRole("button", { name: /^Delete .* permanently$/ });
}
async function verifyStale(s, state, plan, facts) {
  const { page, writes } = state;
  const before = writes.length;
  const [a, b] = facts.shop.slice(4, 6);
  await openDetail(page, a);
  const confirm = await beginDelete(page, a.events.length);
  const incoming = nextEvent(plan, a);
  await ingestGroups(s, [{ ...a, events: [incoming] }]);
  await confirm.click();
  await expect(page.getByText(/Issue changed/)).toBeVisible();
  assert.equal(writes.length, before);
  await expect(metadata(page)).toContainText(incoming.id);
  assert.equal((await readIssue(s, a)).occurrenceCount, a.events.length + 1);

  // The batch uses the original list validator. Commit a backdated arrival
  // between confirmation and the database transaction, then release exactly one POST.
  await page.goto("/?project=shop-api");
  await row(page, b.id).getByRole("checkbox").check();
  const path = "/api/issues/" + b.id + "/resolve";
  const backdated = {
    ...nextEvent(plan, b),
    occurredAt: timestampBefore(b.events.at(-1).occurredAt),
  };
  let interleaved = false;
  await page.route(s.privateOrigin + path, async (route) => {
    try {
      if (!interleaved) {
        await ingestGroups(s, [{ ...b, events: [backdated] }]);
        interleaved = true;
      }
      await route.continue();
    } catch {
      await route.abort("failed");
    }
  });
  try {
    const reply = page.waitForResponse(
      (r) => new URL(r.url()).pathname === path,
    );
    await button(page, "Resolve 1 issue").click();
    assert.equal((await reply).status(), 412);
    assert(interleaved);
    await expect(
      page
        .getByRole("status")
        .filter({ hasText: /stale|changed/i })
        .first(),
    ).toBeVisible();
    const unchanged = await readIssue(s, b);
    assert.equal(unchanged.occurrenceCount, b.events.length + 1);
    assert.equal(unchanged.status, "unresolved");
  } finally {
    await page.unroute(s.privateOrigin + path);
  }
  assert.deepEqual(writes.slice(before), [{ method: "POST", path }]);

  await page.goto("/?project=billing");
  await checkedRows(page, [facts.billing.id]);
  await button(page, "P".repeat(30)).click();
  await row(page, a.id).getByRole("checkbox").check();
  await button(page, "Delete 1 issue").click();
  await expect(page.getByRole("dialog")).toBeVisible();
  await page.goBack();
  await checkedRows(page, [facts.billing.id]);
  await expect(page.getByRole("dialog")).toHaveCount(0);
  await expect(page.locator("[data-issue-checkbox]:checked")).toHaveCount(0);
  assert.deepEqual(writes.slice(before), [{ method: "POST", path }]);
}
function timestampBefore(time) {
  return new Date(Date.parse(time) - 60000).toISOString();
}

async function uncertainResolve(s, state, g) {
  const { page, writes } = state;
  await openDetail(page, g);
  const before = writes.length;
  const path = "/api/issues/" + g.id + "/resolve";
  const status = await loseResponse(page, path, async () => {
    await button(page, "Resolve").dblclick();
    await expect(page.getByText(/Outcome not confirmed/)).toBeVisible();
  });
  assert.equal(status, 200);
  await expect(page.getByText("Resolved", { exact: true })).toBeVisible();
  await page.reload();
  await expect(page.getByText("Resolved", { exact: true })).toBeVisible();
  assert.equal((await readIssue(s, g)).status, "resolved");
  assert.deepEqual(writes.slice(before), [{ method: "POST", path }]);
}
async function verifyRegression(s, state, plan, g) {
  const { page, writes } = state;
  const before = writes.length;
  await openDetail(page, g);
  await button(page, "Resolve").dblclick();
  await expect(page.getByText("Issue resolved.", { exact: true })).toHaveCount(
    1,
  );
  assert.deepEqual(writes.slice(before), [
    { method: "POST", path: "/api/issues/" + g.id + "/resolve" },
  ]);
  const latest = nextEvent(plan, g);
  const repeat = { ...g, events: [latest] };
  await ingestGroups(s, [repeat]);
  const regressed = await readIssue(s, g);
  assert.equal(regressed.id, g.id);
  assert.equal(regressed.generation, 2);
  assert.equal(regressed.status, "unresolved");
  assert.equal(regressed.occurrenceCount, g.events.length + 1);
  assert.equal(regressed.deliveries.length, 2);
  assert(
    regressed.deliveries.every(
      (item) => item.state === "suppressed" && item.attempts === 0,
    ),
  );
  // A deliberate identical SDK event after confirmed acceptance must deduplicate.
  await ingestGroups(s, [repeat]);
  assert.deepEqual(await readIssue(s, g), regressed);
  await page.reload();
  await expect(metadata(page)).toContainText(latest.id);
  return latest.id;
}
async function removeGroup(s, state, g, reopen = false) {
  const { page, writes, issues } = state;
  const before = writes.length;
  const path = "/api/issues/" + g.id;
  const count = g.events.length;
  await page.goto(
    "/?project=" +
      g.project +
      "&status=all" +
      (reopen ? "&environment=staging&level=error" : ""),
  );
  await row(page, g.id).getByRole("link").click();
  await expect(metadata(page)).toBeVisible();
  if (reopen) {
    await expect(
      page.getByText("48 of 143 retained events match"),
    ).toBeVisible();
    const resolve = button(page, "Resolve");
    await resolve.focus();
    await page.keyboard.down("Enter");
    await page.keyboard.down("Enter");
    await page.keyboard.up("Enter");
    await expect(
      page.getByText("Issue resolved.", { exact: true }),
    ).toHaveCount(1);
    await more(page).click();
    await button(page, "Reopen").click();
    await expect(button(page, "Resolve")).toBeEnabled();
    const current = await readIssue(s, g);
    assert(
      current.status === "unresolved" &&
        current.generation === 1 &&
        current.deliveries.length === 1,
    );
  }
  const outsideCount = reopen ? count - 48 : 0;
  await beginDelete(page, count, outsideCount);
  await button(page, "Cancel").click();
  await expect(more(page)).toBeFocused();
  assert.equal((await readIssue(s, g)).occurrenceCount, count);
  const confirm = await beginDelete(page, count, outsideCount);
  await confirm.click();
  const heading = page.getByRole("heading", { name: "Issues", exact: true });
  await expect(heading).toBeFocused();
  await expect(row(page, g.id)).toHaveCount(0);
  await expect(
    page.getByRole("status").filter({ hasText: "Issue deleted permanently." }),
  ).toHaveCount(1);
  await expect(rows(page)).toHaveCount(reopen ? 7 : 0);
  if (!reopen)
    await expect(
      page.getByRole("heading", { name: "No events in the retention period" }),
    ).toBeVisible();
  assert.equal((await s.operator(path)).status, 404);
  assert.deepEqual(writes.slice(before), [
    ...(reopen
      ? [
          { method: "POST", path: path + "/resolve" },
          { method: "POST", path: path + "/reopen" },
        ]
      : []),
    { method: "DELETE", path },
  ]);
  await page.goBack();
  await expect(
    page.getByRole("heading", { name: "Issue no longer available" }),
  ).toBeFocused();
  await expect(metadata(page)).toHaveCount(0);
  await button(page, "Back to issues").click();
  await expect(heading).toBeVisible();
  assert.deepEqual(issues, []);
}
function expectedAfter(facts) {
  return {
    resolved: facts.shop[1].id,
    deleted: [facts.webhook.id, facts.done.id, facts.billing.id],
    project: createdSlug,
    counts: {
      ...facts.counts,
      "shop-api": facts.shop.length - 2,
      billing: 0,
      [createdSlug]: 0,
    },
  };
}
async function verifyFresh(browser, s, plan, facts, expected) {
  const fresh = await openPage(browser, s);
  const { page, context, writes, issues } = fresh;
  try {
    await verifyPersistence(s, expected);
    await page.goto("/?project=shop-api&status=resolved");
    await checkedRows(page, [expected.resolved]);
    await expect(
      button(page, "Zażółć " + String.fromCodePoint(0x10400) + " é"),
    ).toBeVisible();
    await openDetail(page, facts.shop[1]);
    await expect(page.getByText("Resolved", { exact: true })).toBeVisible();
    await page.goto(detailPath(facts.webhook));
    await expect(
      page.getByRole("heading", { name: "Issue no longer available" }),
    ).toBeVisible();
    await page.goto(detailPath(facts.shop[7]));
    await expect(metadata(page)).toContainText(
      nextEvent(plan, facts.shop[7]).id,
    );
    for (const n of [2, 3]) {
      const group = facts.shop[n];
      assert.deepEqual(await readHistoryIds(s, group), ids(group.events));
      await openDetail(page, group);
      await more(page).click();
      const bytes = await download(
        page,
        page.getByRole("link", { name: "Download issue" }),
      );
      assert.deepEqual(
        verifyExport(bytes, group.events, "group"),
        ids(group.events).toReversed(),
      );
    }
    for (const n of [4, 5, 7]) {
      const group = facts.shop[n];
      const expectedIds = [...ids(group.events), nextEvent(plan, group).id];
      assert.deepEqual(
        (await readHistoryIds(s, group)).sort(),
        expectedIds.sort(),
      );
    }
    if (facts.receiver) {
      const [original] = (await readIssue(s, facts.receiver)).deliveries;
      assert.equal(original.redrives.length, 2);
      assert(
        original.redrives.every(
          (item) => item.state === "dead_letter" && item.attempts === 1,
        ),
      );
    }
    assert.deepEqual(writes, []);
    assert.deepEqual(issues, []);
  } finally {
    await context.close();
  }
}

async function evidenceLayout(page, group) {
  const geometry = [];
  for (const [width, height] of [
    [1280, 800],
    [1440, 900],
    [390, 844],
  ]) {
    await page.setViewportSize({ width, height });
    for (const n of [1, 31, 75, 140]) {
      const selected = group.events[n - 1];
      await page.goto(detailPath(group) + "&event=" + selected.id);
      await expect(metadata(page)).toContainText(selected.id);
      await expect(
        page.getByRole("list", { name: "Application stack frames" }),
      ).toBeVisible();
      await page.evaluate(() => globalThis.document.fonts.ready);
      const data = await page.evaluate(() => {
        const doc = globalThis.document;
        const frames = Array.from(
          doc.querySelectorAll('[aria-label="Application stack frames"] > li'),
          (el) => el.getBoundingClientRect(),
        );
        const active = doc
          .querySelector('[aria-label="Selected occurrence metadata"]')
          .getBoundingClientRect();
        return {
          first: frames[0].y,
          complete: frames.filter(
            (r) => r.y >= 0 && r.bottom <= globalThis.innerHeight,
          ).length,
          selected: active.y >= 0 && active.bottom <= globalThis.innerHeight,
          next: doc
            .querySelector(
              ".breadcrumb-list,.evidence-main details.evidence-disclosure",
            )
            .getBoundingClientRect().top,
          overflow: doc.documentElement.scrollWidth - globalThis.innerWidth,
        };
      });
      assert(data.first <= (width === 390 ? 700 : 340));
      assert(data.selected && data.overflow <= 0);
      if (width !== 390) assert(data.complete >= 2 && data.next < height);
      geometry.push({
        width,
        n,
        first: Math.ceil(data.first),
        complete: data.complete,
      });
    }
  }
  await page.setViewportSize({ width: 1440, height: 900 });
  return geometry;
}

async function mobileHistory(page, facts) {
  await page.setViewportSize({ width: 390, height: 844 });
  const group = facts.webhook;
  await openQueue(page, facts);
  await row(page, group.id).getByRole("link").click();
  await button(page, "Older").click();
  await expect(metadata(page)).toContainText(group.events[1].id);
  await button(page, "History").click();
  const list = page.getByRole("listbox");
  const selected = list.getByRole("option", { selected: true });
  for (const count of [60, 90]) {
    await button(page, "Load older").click();
    await expect(list.getByRole("option")).toHaveCount(count);
    await expect(selected).toBeInViewport();
  }
  const picked = group.events[78];
  await list.getByRole("option").filter({ hasText: picked.id }).click();
  const verify = async () => {
    await expect(metadata(page)).toContainText(picked.id);
    await expect(metadata(page)).toContainText(picked.release);
    assert(
      await page.evaluate(
        () =>
          globalThis.document.documentElement.scrollWidth <=
          globalThis.innerWidth,
      ),
    );
    const data = await download(
      page,
      page.getByRole("link", { name: /Download occurrence/ }),
    );
    verifyExport(data, [picked], "event");
  };
  await verify();
  await page.reload();
  await verify();
  await page.goBack();
  await expect(row(page, group.id).getByRole("link")).toBeFocused();
  await page.goForward();
  await verify();
  await button(page, "History").click();
  for (const [width, height] of [
    [844, 390],
    [390, 844],
  ]) {
    await page.setViewportSize({ width, height });
    await expect(selected).toContainText(picked.id);
    await expect(selected).toBeInViewport();
    await expect(list).toBeFocused();
  }
  await page.keyboard.press("Escape");
  await expect(button(page, "History")).toBeFocused();
  for (const width of [320, 390]) {
    await page.setViewportSize({ width, height: 800 });
    await beginDelete(page, 143);
    await page.keyboard.press("Escape");
    await expect(more(page)).toBeFocused();
    await expect(button(page, "Delete permanently")).toBeHidden();
    await expect(page.getByRole("dialog")).toHaveCount(0);
  }
  await page.setViewportSize({ width: 1440, height: 900 });
}

async function verifyStoredGroup(browser, s, plan, facts) {
  const independent = await openPage(browser, s);
  try {
    await verifyDownloads(independent.page, plan, facts);
    await independent.page.reload();
    await expect(metadata(independent.page)).toContainText(facts.latestMatch);
    assert.deepEqual(
      await readHistoryIds(s, facts.webhook),
      ids(plan.webhookEvents),
    );
    assert.deepEqual(
      await readHistoryIds(s, facts.webhook, filterValues),
      ids(plan.matchingEvents),
    );
    assert.equal((await readIssue(s, facts.shop[1])).status, "resolved");
    const items = (await readJson(s, "/api/projects")).items;
    assert.equal(items.filter((p) => p.slug === createdSlug).length, 1);
    assert.deepEqual(independent.writes, []);
    assert.deepEqual(independent.issues, []);
  } finally {
    await independent.context.close();
  }
}

async function restart(s) {
  const state = await s.restart();
  assert(
    state.ready &&
      state.runId === s.preview.runId &&
      state.imageId === s.preview.imageId &&
      state.commit === s.preview.commit,
  );
  assert.deepEqual(state.ownedResources, s.preview.ownedResources);
}

test("private packaged operator workflow", { timeout: 300000 }, async (t) => {
  process.umask(0o077);
  let phase = "verify protected preview ownership";
  try {
    if (process.env.DEBUG || process.env.PWDEBUG)
      throw Error("Browser logging must be disabled");
    const record = await readPreviewRecord(process.env.PREVIEW_RECORD);
    const variant = process.env.PREVIEW_VARIANT ?? "queue";
    const clock = await withVerifiedPreview(record, async (s) => s.clock);
    const plan = buildSeed(clock, variant);
    const revision = record.manifest.commit;
    const check = async (name, fn) => {
      phase = name;
      const data = await fn();
      t.diagnostic(
        JSON.stringify({
          revision,
          variant,
          profile: record.target.profile,
          check: name,
          result: "pass",
          data,
        }),
      );
      return data;
    };
    phase = "seed a fresh owned store and verify every assigned group";
    const facts = await seedPreview(record, plan);
    t.diagnostic(
      JSON.stringify({
        revision,
        variant,
        clock,
        profile: record.target.profile,
        counts: facts.counts,
        boundIssue: facts.webhook.id,
        retained: facts.exports.length,
        matching: plan.matchingEvents.length,
      }),
    );
    phase = "verify seeded runtime";
    await withVerifiedPreview(record, async (s) => {
      assert(
        s.preview.commit === facts.commit && s.preview.runId === facts.runId,
      );
      phase = "open a disposable Chromium context";
      const browser = await launchIsolated(s);
      try {
        const state = await openPage(browser, s);
        const { page, issues, writes } = state;
        await check("F01 pointer centres and Space", () =>
          verifyHitAreas(page, facts),
        );
        await check("U01 V01 V05 distinct names and density", () =>
          verifyDensity(page, facts),
        );
        await check("V04 V06 filter footer, focus, scrolling and Escape", () =>
          verifyFilterFocus(page, facts),
        );
        await check(
          "V07 text and focus contrast, selection and severity shapes",
          () => verifyContrast(page, facts),
        );
        await check("F02 filter timing on zero and one matching issue", () =>
          verifyFilterTiming(s, page, facts),
        );
        await check(
          "F02 F03 typed search, native paste, applied and saved filters, scope exit",
          () => verifyFilters(s, state, facts),
        );
        await check("U04 independent seven-order pagination", () =>
          verifyOrders(s, page, facts),
        );
        await check("U02 F06 restore focused rows and clear selection", () =>
          verifyNavigation(page, facts),
        );
        await check(
          "U06 catalogue, empty states and profile-local archive",
          () => verifyCatalogueAndArchive(s, state, facts),
        );
        await check(
          "U03 V03 direct history, neighbours, missing event and read-only scope",
          () => verifyHistory(s, page, plan, facts),
        );
        await check(
          "U05 V02 exception frames, UTC boundaries and missing evidence",
          () => verifyExceptions(page, facts),
        );
        await check(
          "V03 V08 stack position at occurrences 1, 31, 75 and 140",
          () => evidenceLayout(page, facts.webhook),
        );
        await check(
          "V06 V09 V10 mobile history, rotated selection, downloads and cancellation",
          () => mobileHistory(page, facts),
        );
        await check("redacted selected JSON and complete gzip", () =>
          verifyDownloads(page, plan, facts),
        );
        assert.deepEqual(issues, []);
        assert.deepEqual(writes, []);
        await check(
          "U07 V06 Unicode limits, rotation, cancellation, conflict and one project after lost receipt",
          () => verifyProvisioning(s, state),
        );
        await check(
          s.profile === "receiver"
            ? "internal dead-letter retries, competing confirmations and lost 202"
            : "standard delivery suppressed",
          () => verifyDeliveries(s, state, facts),
        );
        await check(
          "arrival during confirmation, stale 412 and scope exit",
          () => verifyStale(s, state, plan, facts),
        );
        await check("F05 lost reply after committed resolution", () =>
          uncertainResolve(s, state, facts.shop[1]),
        );
        await check("second browser reads exact redacted membership", () =>
          verifyStoredGroup(browser, s, plan, facts),
        );
        await check(
          "restart preserves the receipt, resolution and all 143 occurrences",
          async () => {
            await restart(s);
            await verifyStoredGroup(browser, s, plan, facts);
          },
        );
        await check(
          "one real regression and a deduplicated SDK event",
          async () => {
            await verifyRegression(s, state, plan, facts.shop[7]);
          },
        );
        for (const g of [facts.webhook, facts.done, facts.billing]) {
          await check(
            "F04 cancel, delete " + g.events.length + ", count, focus and Back",
            () => removeGroup(s, state, g, g === facts.webhook),
          );
        }
        assert.deepEqual(issues, []);
        await state.context.close();
        const expected = expectedAfter(facts);
        await check(
          "fresh session sees committed outcomes and remaining event sets",
          () => verifyFresh(browser, s, plan, facts, expected),
        );
        await check(
          "restart, independent session and persisted redrive history",
          async () => {
            await restart(s);
            await verifyFresh(browser, s, plan, facts, expected);
          },
        );
      } finally {
        await browser.close();
      }
    });
  } catch (error) {
    // Never relay browser errors, URLs, credentials, response bodies or filesystem paths.
    const at = String(error?.stack ?? "").match(
      /refined-preview(?:-seed|\.integration)\.mjs:(\d+)/,
    )?.[1];
    throw Error(
      "Packaged check failed during " +
        phase +
        (at ? " (line " + at + ")" : "") +
        ". Reconcile this run before starting a fresh one.",
    );
  }
});
