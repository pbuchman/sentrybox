/* global window, getComputedStyle */
import assert from "node:assert/strict";
import { renderLogin } from "../../apps/server/dist/src/auth/login.js";

function controls(page) {
  const button = (name) =>
    page.getByRole("button", { name, exact: typeof name === "string" });
  const section = (name) => page.locator("summary").filter({ hasText: name });
  const dialog = (name) => page.getByRole("dialog", { name });
  async function dismiss(name) {
    await page.keyboard.press("Escape");
    await dialog(name).waitFor({ state: "hidden" });
  }
  return { button, section, dialog, dismiss };
}

async function startMobile(page, origin, id) {
  await page.goto(origin + "/test/mobile-ux/");
  await page.locator("#scenario").fill(id);
  await controls(page).button("Start selected").click();
}

async function center(locator) {
  await locator.evaluate((el) =>
    el.scrollIntoView({ block: "center", behavior: "instant" }),
  );
}

async function checkLongConfirmation(page) {
  const nav = page.locator(".sb-nav");
  const mobile = await nav.count();
  const zoom = await page.addStyleTag({
    content: "html { font-size: 200% !important }",
  });
  const { dialog, button } = controls(page);
  const prompt = dialog("Delete saved view?");
  await prompt.waitFor();
  if (mobile) await page.locator(".sb-nav[data-wrap]").waitFor();
  for (const control of [
    prompt.getByRole("heading"),
    button("Cancel"),
    button("Confirm deletion"),
  ]) {
    assert.ok(
      await control.evaluate((el) => {
        const { top, bottom } = el.getBoundingClientRect();
        const bounds = el.closest("dialog").getBoundingClientRect();
        return top >= bounds.top && bottom <= bounds.bottom;
      }),
      "The confirmation heading and both actions must remain visible at 200% text",
    );
  }
  assert.ok(await button("Cancel").evaluate((el) => el.matches(":focus")));
  await page.keyboard.press("Shift+Tab");
  const text = prompt.locator(".ds-confirm-message");
  assert.ok(
    await text.evaluate(
      (el) => el.matches(":focus") && el.scrollHeight > el.clientHeight,
    ),
  );
  await page.keyboard.press("End");
  await page.waitForFunction(() => window.document.activeElement.scrollTop > 0);
  await page.keyboard.press("Tab");
  assert.ok(await button("Cancel").evaluate((el) => el.matches(":focus")));
  await zoom.evaluate((el) => el.remove());
  if (mobile) await page.locator(".sb-nav:not([data-wrap])").waitFor();
}

async function workspace({ page, origin, check, width }) {
  const { button, section, dialog, dismiss } = controls(page);
  await startMobile(page, origin, "V21");
  await button(/3 open issues/i).waitFor();
  await check("dashboard");
  await button(/^All projects/).click();
  await dialog("Select projects").waitFor();
  await check("projects");
  await button(/multiple projects/i).click();
  await page.getByRole("searchbox").fill("Intexura");
  await page.getByRole("checkbox", { name: /IntexuraOS Web/ }).waitFor();
  await check("multiple");
  await button("Clear search").click();
  await dismiss("Select projects");
  await button("Views").click();
  const options = button(/^View options for Prod/);
  await options.waitFor();
  await check("views");
  await options.click();
  await button("Delete view").waitFor();
  await check("view-options");
  await button("Delete view").click();
  await dialog("Delete saved view?").waitFor();
  assert.ok(await button("Cancel").evaluate((el) => el.matches(":focus")));
  await check("delete-view");
  await dismiss("Delete saved view?");
  assert.ok(await button("Delete view").evaluate((el) => el.matches(":focus")));
  await dismiss(/View options/);
  assert.ok(await options.evaluate((el) => el.matches(":focus")));
  await button("Issues").click();
  await button(/Save this view/).click();
  const name =
    width === 320 ? "QA production".padEnd(80, "x") : "QA production";
  const field = page.getByRole("textbox", { name: "View name" });
  await field.fill(name);
  await check("save-view");
  if (width === 390) {
    // Measured on Android 16 with the keyboard open after rotating.
    const portrait = page.viewportSize();
    await page.setViewportSize({ width: 844, height: 118 });
    await page.waitForFunction(() => {
      const active = window.document.activeElement;
      const sheet = active?.closest("dialog[open]");
      if (!sheet || !active.matches("input")) return false;
      const fieldBounds = active.getBoundingClientRect();
      const bounds = sheet.getBoundingClientRect();
      return (
        fieldBounds.top >= bounds.top &&
        fieldBounds.bottom <= Math.min(bounds.bottom, window.innerHeight)
      );
    });
    assert.ok(await field.evaluate((el) => el.matches(":focus")));
    assert.equal(await field.inputValue(), name);
    await page.setViewportSize(portrait);
    assert.ok(await field.evaluate((el) => el.matches(":focus")));
  }
  await button("Save view").click();
  await dialog("Save current view").waitFor({ state: "hidden" });
  await button("Views").click();
  await button(/^QA production/).waitFor();
  const rows = page.locator(".sb-view-open");
  const before = await rows.allTextContents();
  const removed = before.findIndex((entry) =>
    entry.startsWith("QA production"),
  );
  assert.ok(removed >= 0);
  await button("View options for " + name).click();
  await button("Delete view").click();
  if (width === 320) await checkLongConfirmation(page);
  await button("Confirm deletion").click();
  await button(/^QA production/).waitFor({ state: "detached" });
  assert.equal(await rows.count(), before.length - 1);
  assert.ok(
    await rows
      .nth(Math.min(removed, before.length - 2))
      .evaluate((el) => el.matches(":focus")),
  );
  await button("Settings").click();
  const dot = section("Dot integration");
  await dot.getByText("Gmail connected").waitFor();
  await check("settings");
  await section("Notifications").click();
  await page.getByText(/Push is not configured/).waitFor();
  await center(section("Notifications"));
  await check("notifications");
  await section("Notifications").click();
  // Measure the native disclosure before the asynchronous toggle event.
  assert.equal(
    await dot.evaluate((summary) => {
      summary.click();
      return summary.innerText.trim();
    }),
    "Dot integration",
    "Opening Dot must not repeat the connection label for a frame",
  );
  const connection = page.getByText("Gmail connected", { exact: true });
  assert.equal(await connection.filter({ visible: true }).count(), 1);
  await center(button("Change"));
  await check("dot-settings");
  await dot.click();
  await dot.getByText("Gmail connected").waitFor();
  assert.equal(await connection.filter({ visible: true }).count(), 1);
  await section("Updates").click();
  await center(
    page.getByText("Preview updates are not configured in this build."),
  );
  await check("updates");
  await startMobile(page, origin, "V21-updates");
  await button("Download and install").waitFor();
  const notice = page.getByRole("complementary", { name: "App update" });
  await check("update-offer");
  if (width === 390) {
    const info = await notice.getByText("Preview 0.1.6").boundingBox();
    const install = await button("Download and install").boundingBox();
    const later = await button("Later").boundingBox();
    assert.ok(
      install.y >= info.y + info.height,
      "Actions must follow the version",
    );
    assert.equal(install.y, later.y, "Keep Preview choices together");
  }
  await button("Later").click();
  await notice.waitFor({ state: "hidden" });
  await button("Settings").click();
  await section("Updates").click();
  await button("Download and install").waitFor();
}

async function diagnostics({ page, origin, check }) {
  const { button, dialog, dismiss, section } = controls(page);
  await startMobile(page, origin, "V21-history");
  await button("Settings").click();
  await button(/^Hidden issues on this device/).click();
  await page.getByText("No matching issues.").waitFor();
  await check("empty");
  await startMobile(page, origin, "V21-history");
  await button("Issues").click();
  await button(/^Time range:/).click();
  await section("More ranges").click();
  await button(/^Custom/).click();
  await button("Apply range").waitFor();
  await page.getByLabel("From UTC").fill("2026-12-22T00:00:00.000Z");
  await page.getByLabel("To UTC").fill("2026-12-25T00:00:00.000Z");
  await center(page.getByLabel("To UTC"));
  await check("custom-range");
  await dismiss("Time range");
  await button(/#319/).click();
  await button("Assign to Dot").click();
  const assignment = dialog(/#319 to Dot by email/);
  await assignment.waitFor();
  await check("assignment");
  await button("No").click();
  await assignment.waitFor({ state: "hidden" });
  await button("View timeline (128)").click();
  await dialog("Occurrence history").waitFor();
  await check("history");
  await dismiss("Occurrence history");
  await button("Previous occurrence").click();
  await page.getByRole("heading", { name: "Occurrence 127 of 128" }).waitFor();
  await section("Raw JSON").click();
  await center(section("Raw JSON"));
  await check("json");
}

async function dashboardStates({ page, origin, check }) {
  await page.clock.setFixedTime(new Date("2026-12-25T10:00:00Z"));
  await startMobile(page, origin, "V21-loading");
  const loading = page.getByRole("region", { name: "Loading dashboard" });
  await loading.waitFor();
  await check("loading");
  assert.ok(
    await loading.isVisible(),
    "Delayed dashboard escaped the loading capture",
  );
  await startMobile(page, origin, "S5-waiting");
  await page.getByText("Waiting for the first event").waitFor();
  await check("waiting");
  await startMobile(page, origin, "S5-first");
  await page.getByText(/Dashboard unavailable/).waitFor();
  await check("failed");
  await controls(page).button("Retry").click();
  await page.getByRole("region", { name: "Event trend" }).waitFor();
}

async function notifications({ page, origin, check }) {
  const { button, section } = controls(page);
  await startMobile(page, origin, "V21-notifications");
  await button("Settings").click();
  await section("Notifications").click();
  await button("Select production only").click();
  assert.equal(await page.getByRole("checkbox", { checked: true }).count(), 1);
  await center(button("Save notification choices"));
  await check("draft");
  await button("Save notification choices").click();
  const confirmation = page.getByRole("alertdialog", {
    name: "Confirm notification changes",
  });
  await confirmation.waitFor();
  await check("confirmation");
  await confirmation.getByRole("button", { name: "Cancel" }).click();
  await confirmation.waitFor({ state: "hidden" });
}

async function consoleTools({ page, origin, check, width }) {
  const { button, dialog, dismiss } = controls(page);
  await page.goto(origin);
  await page.getByText(/Demo · Synthetic data/).waitFor();
  await button("Choose projects").click();
  await dialog("Choose projects").waitFor();
  await check("projects");
  await dismiss("Choose projects");
  await button("New project").click();
  await dialog("New project").waitFor();
  await check("new-project");
  await button("Cancel").click();
  await button("Saved views").click();
  await dialog("Saved views").waitFor();
  await check("views");
  const name =
    width === 320 ? "Checkout alerts".padEnd(80, "x") : "Checkout alerts";
  await page.getByRole("textbox", { name: "View name" }).fill(name);
  await button("Save view").click();
  const remove = button("Delete view " + name);
  await remove.click();
  await dialog("Delete saved view?").waitFor();
  assert.ok(await button("Cancel").evaluate((el) => el.matches(":focus")));
  await check("delete-view");
  if (width === 320) await checkLongConfirmation(page);
  await dismiss("Delete saved view?");
  assert.ok(await remove.evaluate((el) => el.matches(":focus")));
  await button("Open " + name).waitFor();
  await dismiss("Saved views");
  await button(/Account menu/i).click();
  await button("Settings").click();
  await dialog("Settings").waitFor();
  await check("account");
  if (width === 1440) {
    const tabs = dialog("Settings")
      .getByRole("navigation", { name: "Settings sections" })
      .getByRole("button");
    assert.equal(await tabs.count(), 4);
    assert.equal(
      await tabs.evaluateAll(
        (items) => new Set(items.map((item) => item.offsetTop)).size,
      ),
      1,
      "The desktop settings sections wrapped",
    );
  }
  for (const tab of ["Preferences", "Sessions", "Dot integration"]) {
    await button(tab).click();
    await check(tab.split(" ")[0].toLowerCase());
    if (tab === "Preferences") {
      const clear = button("Clear local preferences");
      await clear.click();
      await dialog("Clear local preferences?").waitFor();
      await check("clear-local");
      await dismiss("Clear local preferences?");
      assert.ok(await clear.evaluate((el) => el.matches(":focus")));
    }
  }
  await button("Close settings").click();
  const select = async (name) => {
    if (width === 320)
      await page
        .getByRole("combobox", { name: "Active project" })
        .selectOption({ label: name });
    else await button(new RegExp("^" + name)).click();
  };
  await select("Empty fixture");
  await page
    .getByRole("heading", { name: "No events in the retention period" })
    .waitFor();
  await check("empty");
  await select("IntexuraOS");
  await page
    .getByRole("checkbox", { name: /Select displayed issues \(4\)/ })
    .check();
  await button("Resolve 4 issues").waitFor();
  await check("batch");
  await button("Delete 4 issues").click();
  await dialog("Delete 4 issues permanently?").waitFor();
  await check("delete-prompt");
  await button("Cancel").click();
  await button("Clear selection").click();
  await button("Resolve 4 issues").waitFor({ state: "hidden" });
  await button("Preview intexuraos#41").click();
  await button("Close quick look").waitFor();
  await check("quick-look");
  await button("Close quick look").click();
  await page.getByRole("link", { name: /^intexuraos#41/ }).click();
  await button("History").click();
  await dialog("Event history").waitFor();
  await check("history");
  await dismiss("Event history");
}

async function mobileEntry({ page, origin, check }) {
  // Use the real Android entry in the web Vite process. There is no native
  // account, network access, sign-in implementation or external redirect.
  await page.route(
    (url) => url.pathname === "/src/main.tsx" && url.origin === origin,
    (route) =>
      route.fulfill({
        contentType: "application/javascript",
        body: `import "/src/design-system/components.css";
      import {startMobile} from "/src/mobile/start.tsx";
      startMobile(document.getElementById("root"));`,
      }),
  );
  await page.addInitScript(() => {
    let first = true;
    let pending = true;
    window.Capacitor = {
      Plugins: {
        SentryboxOperator: {
          addListener: () => ({ remove: async () => {} }),
          async getSession() {
            if (first) {
              first = false;
              throw new Error("Offline fixture");
            }
            return { profile: null, pending };
          },
          async cancelLogin() {
            pending = false;
          },
        },
      },
    };
  });
  const { button } = controls(page);
  await page.goto(origin);
  await button("Retry").waitFor();
  await check("failed");
  await button("Retry").click();
  await button("Cancel sign-in").waitFor();
  await check("pending");
  await button("Cancel sign-in").click();
  await button("Sign in with Google").waitFor();
  await check("start");
}

async function signIn({ page, origin, check, width }) {
  for (const [state, title] of Object.entries({
    start: "Sign in to SentryBox",
    expired: "Sign-in expired",
    denied: "Access denied",
    unavailable: "Sign-in unavailable",
  })) {
    const url = origin + "/test/login/" + state;
    await page.route(url, (route) =>
      route.fulfill({
        contentType: "text/html; charset=utf-8",
        body: renderLogin(state, "/"),
      }),
    );
    await page.goto(url);
    await page.getByRole("heading", { name: title }).waitFor();
    const action = page.getByRole("link");
    assert.equal(
      await action.getAttribute("href"),
      "/auth/google/start?next=%2F",
    );
    await page.keyboard.press("Tab");
    assert.ok(await action.evaluate((el) => el.matches(":focus-visible")));
    await check(state);
    if (width === 390 && state === "start") {
      assert.ok(
        await page
          .getByRole("heading", { name: title })
          .evaluate(
            (el) =>
              el.clientHeight <=
              Math.ceil(parseFloat(getComputedStyle(el).lineHeight)),
          ),
        "The default sign-in heading wrapped",
      );
    }
  }
}

async function catalog({ page, origin, check }) {
  const { button, dialog, dismiss } = controls(page);
  await page.goto(origin + "/test/design-system/");
  await page
    .locator(".ds-example-group")
    .first()
    .getByRole("button", { name: "Save", exact: true })
    .click();
  await page.getByText("Save button pressed.").waitFor();
  await button("Favorite project").click();
  assert.equal(
    await button("Favorite project").getAttribute("aria-pressed"),
    "true",
  );
  await page.getByRole("radio", { name: "Resolved" }).check();
  await center(button("Favorite project"));
  await check("controls");
  await button("Inspect event").click();
  await dialog("Event details").waitFor();
  await check("dialog");
  await dismiss("Event details");
  await button("Filters").click();
  await dialog("Filters").waitFor();
  await check("sheet");
  await dismiss("Filters");
  await page.getByRole("radio", { name: "rail" }).check();
  await page.getByRole("link", { name: "Views" }).click();
  await center(page.getByText("Views preview"));
  await check("navigation");
}

async function templates({ page, origin, check }) {
  const { button, dialog, dismiss } = controls(page);
  await page.goto(origin + "/test/design-system/");
  const selector = page.getByRole("combobox", { name: "Screen template" });
  for (const kind of [
    "Dashboard",
    "Collection",
    "Detail",
    "Diagnostic",
    "Authentication",
    "Settings",
    "Form",
  ]) {
    await selector.selectOption({ label: kind + "Screen" });
    const screen = page.locator(
      '#templates [data-screen="' + kind.toLowerCase() + '"]',
    );
    await screen.locator('[data-slot="header"] h1').waitFor();
    await selector.evaluate((el) => el.scrollIntoView({ block: "start" }));
    await check(kind.toLowerCase());
  }
  for (const [trigger, name] of [
    ["SelectionSheet", "Issue filters"],
    ["ActionSheet", "View options"],
    ["ConfirmationDialog", "Resolve issue #319?"],
  ]) {
    await button(trigger).click();
    await dialog(name).waitFor();
    await check(trigger);
    await dismiss(name);
    assert.equal(
      await selector.inputValue(),
      "FormScreen",
      trigger + " reset the underlying screen",
    );
    assert.ok(
      await button(trigger).evaluate((el) => el.matches(":focus")),
      trigger + " failed to restore focus",
    );
  }
  const field = page.getByRole("textbox", { name: "Name", exact: true });
  const draft = "Unsaved checkout filter";
  await field.fill(draft);
  const confirm = button("ConfirmationDialog");
  await confirm.press("Enter");
  const prompt = dialog("Resolve issue #319?");
  await prompt.waitFor();
  const cancel = prompt.getByRole("button", { name: "Cancel", exact: true });
  assert.ok(await cancel.evaluate((el) => el.matches(":focus")));
  await page.keyboard.press("Enter");
  await prompt.waitFor({ state: "hidden" });
  assert.equal(await field.inputValue(), draft);
  assert.ok(await confirm.evaluate((el) => el.matches(":focus")));
}

export const journeys = [
  ["android", workspace],
  ["android", dashboardStates],
  ["android", notifications],
  ["android", diagnostics],
  ["android", mobileEntry],
  ["web", consoleTools],
  ["login", signIn],
  ["catalog", catalog],
  ["catalog", templates],
];
