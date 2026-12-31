/* global console, document, innerHeight, getComputedStyle, URL */
import assert from "node:assert/strict";
export async function issues({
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
}) {
  await page.goto(
    origin + (mobile ? "/test/mobile-ux/?scenario=V21-list" : "/"),
  );
  assert.equal(new URL(page.url()).origin, origin);
  assert.equal(await page.title(), mobile ? "SentryBox QA" : "SentryBox");
  if (large)
    await page.addStyleTag({
      content: "html { font-size: 200% !important }",
    });

  if (mobile) await button(page, "Issues").click();
  else await page.getByText(/Demo · Synthetic data/).waitFor();
  const issue = mobile
    ? page.getByRole("button", { name: /#319/ })
    : page.getByRole("link", { name: /intexuraos#41/ });
  await issue.waitFor();
  const scheme = await page.evaluate(
    () => getComputedStyle(document.documentElement).colorScheme,
  );
  assert.ok(scheme.includes(colorScheme), "Unexpected color scheme: " + scheme);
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
    const brand = await page.locator(".rail-heading .brand span").boundingBox();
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
    const meanHeight = heights.reduce((sum, h) => sum + h, 0) / heights.length;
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
  if (mobile && width === 390 && !large) {
    const status = dialog.getByRole("group", { name: "Status", exact: true });
    const choices = status.getByRole("button");
    assert.equal(await choices.count(), 4);
    assert.equal(
      await choices.evaluateAll(
        (items) => new Set(items.map((item) => item.offsetTop)).size,
      ),
      1,
      "The default Android status filters wrapped",
    );
  }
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
  if (mobile) {
    const resolve = button(page, "Mark as Resolved");
    await resolve.click();
    const confirm = page.getByRole("dialog", {
      name: "Confirm shared status change",
    });
    await confirm.waitFor();
    assert.ok(
      await button(confirm, "Cancel").evaluate((el) => el.matches(":focus")),
    );
    await check("status");
    await page.keyboard.press("Escape");
    await confirm.waitFor({ state: "hidden" });
    assert.ok(await resolve.evaluate((el) => el.matches(":focus")));
    await page.keyboard.press("Escape");
  } else await page.getByLabel("More issue actions").click();
  await button(page, mobile ? "Back" : "Issues").click();
  await issue.waitFor();
  await applied.waitFor();
}
