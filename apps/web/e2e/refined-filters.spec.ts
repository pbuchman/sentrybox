import { expect, test } from "@playwright/test";
const demo = "http://127.0.0.1:4174/?project=intexuraos";
test("the filter footer, draft and semantic focus survive rotation and short screens", async ({
  page,
}) => {
  await page.goto(demo);
  const button = page.getByRole("button", { name: "Filters", exact: true });
  await button.click();
  const panel = page.getByRole("dialog", { name: "Filters" });
  const staging = panel.getByRole("checkbox", { name: /staging/ });
  await staging.check();
  await staging.focus();
  for (const [width, height] of [
    [1280, 800],
    [390, 844],
    [844, 390],
    [320, 568],
    [1280, 800],
  ] as const) {
    await page.setViewportSize({ width, height });
    await expect(staging).toBeChecked();
    await expect(staging).toBeFocused();
    await expect(
      panel.getByRole("button", { name: "Show issues" }),
    ).toBeInViewport({ ratio: 1 });
    expect(
      await page.evaluate(
        () => document.documentElement.scrollWidth <= innerWidth,
      ),
    ).toBe(true);
    await page.keyboard.press("Tab");
    await expect(panel.locator(":focus")).toBeInViewport();
    await page.keyboard.press("Shift+Tab");
  }
  await page.keyboard.press("Escape");
  await expect(button).toBeFocused();
  await expect(page).not.toHaveURL(/environment/);
});
test("saves structured views without text by default, renames, reopens and removes them", async ({
  page,
}) => {
  await page.goto(demo);
  const search = page.getByRole("searchbox", { name: "Search issues" });
  await search.fill("environment:staging TypeError");
  await search.press("Enter");
  const views = page.getByRole("button", { name: "Saved views" });
  await views.click();
  const panel = page.getByRole("dialog", { name: "Saved views" });
  const name = panel.getByLabel("View name");
  await expect(panel.getByText(/omitted by default/i)).toBeVisible();
  await name.fill("Staging");
  await panel.getByRole("button", { name: "Save view" }).click();
  expect(
    await page.evaluate(() =>
      JSON.stringify(localStorage).includes("TypeError"),
    ),
  ).toBe(false);
  await panel.getByRole("button", { name: "Rename Staging" }).click();
  await name.fill("QA");
  await panel.getByRole("button", { name: "Save name" }).click();
  await page.keyboard.press("Escape");
  await page.getByRole("button", { name: "Clear all" }).click();
  await views.click();
  await panel.getByRole("button", { name: "Open QA" }).click();
  await expect(search).toHaveValue("");
  await expect(page).toHaveURL(/environment=staging/);
  await views.click();
  await panel.getByRole("button", { name: "Remove QA" }).click();
  await expect(panel.getByRole("button", { name: "Open QA" })).toHaveCount(0);
});
test("failed storage does not create a saved view", async ({ page }) => {
  await page.addInitScript(() => {
    Storage.prototype.setItem = () => {
      throw Error("blocked");
    };
  });
  await page.goto(demo);
  await page.getByRole("button", { name: "Saved views" }).click();
  const panel = page.getByRole("dialog", { name: "Saved views" });
  await panel.getByLabel("View name").fill("Staging");
  await panel.getByRole("button", { name: "Save view" }).click();
  await expect(panel.getByRole("alert")).toContainText("not saved");
  await expect(panel.getByRole("button", { name: "Open Staging" })).toHaveCount(
    0,
  );
});
