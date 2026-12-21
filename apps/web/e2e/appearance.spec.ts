import { expect, test } from "@playwright/test";
const origin = "http://127.0.0.1:4174";
const path = origin + "/?project=intexuraos";
test("uses OS colours, persists a manual override before mount and loads real local fonts", async ({
  page,
}) => {
  const remote: string[] = [];
  page.on("request", (r) => {
    if (r.resourceType() === "font" && new URL(r.url()).origin !== origin)
      remote.push(r.url());
  });
  await page.emulateMedia({ colorScheme: "dark", reducedMotion: "reduce" });
  await page.goto(path);
  const appearance = page.getByRole("button", { name: "Appearance" });
  await expect(appearance).toBeVisible();
  await expect(page.getByRole("button", { name: "Account menu" })).toHaveCount(
    0,
  );
  const root = page.locator("html");
  await expect(root).toHaveCSS("color-scheme", "dark");
  await page.emulateMedia({ colorScheme: "light" });
  await expect(root).toHaveCSS("color-scheme", "light");
  await appearance.click();
  await page.getByRole("radio", { name: "Dark" }).check();
  await page.keyboard.press("Escape");
  await page.getByRole("button", { name: "Collapse navigation" }).click();
  await expect(
    page.getByRole("button", { name: "Expand navigation" }),
  ).toBeVisible();
  await page.route("**/src/main.tsx*", (route) => route.abort());
  await page.reload();
  await expect(page.locator("#root")).toBeEmpty();
  await expect(root).toHaveAttribute("data-theme", "dark");
  await expect(root).toHaveCSS("color-scheme", "dark");
  await page.unrouteAll();
  await page.reload();
  await expect(
    page.getByRole("button", { name: "Expand navigation" }),
  ).toBeVisible();
  await expect(root).toHaveCSS("color-scheme", "dark");
  expect(
    await page.evaluate(async () => {
      const weights = await Promise.all([
        document.fonts.load('400 14px "Inter"', "Zażółć gęślą"),
        document.fonts.load('700 14px "Inter"'),
        document.fonts.load('400 13px "JetBrains Mono"'),
      ]);
      return weights.map(
        (faces) =>
          faces.every((face) => face.status === "loaded") && faces.length > 0,
      );
    }),
  ).toEqual([true, true, true]);
  expect(remote).toEqual([]);
  await appearance.click();
  await expect(
    page
      .getByRole("dialog", { name: "Preferences" })
      .getByText(/browser profile/i),
  ).toBeVisible();
  await page.getByRole("button", { name: "Clear local preferences" }).click();
  await expect(root).toHaveCSS("color-scheme", "light");
});
test("keeps the current display and warns when saving fails", async ({
  page,
}) => {
  await page.addInitScript(() => {
    Storage.prototype.setItem = () => {
      throw new Error("unavailable");
    };
  });
  await page.goto(path);
  await page.getByRole("button", { name: "Appearance" }).click();
  await page.getByRole("radio", { name: "Dark" }).check();
  await expect(page.getByText(/not saved/i).first()).toBeVisible();
  await expect(page.locator("html")).toHaveCSS("color-scheme", "dark");
});
test("another open tab keeps independent changes and respects removal and clear", async ({
  page,
  context,
}) => {
  const other = await context.newPage();
  await Promise.all([page.goto(path), other.goto(path)]);
  const first = page.getByRole("checkbox", { name: /^Select issue 41:/ });
  const second = other.getByRole("checkbox", { name: /^Select issue 41:/ });
  await expect(second).toBeVisible();
  await first.check();
  await page.getByRole("button", { name: "Archive here" }).click();
  await expect(second).toHaveCount(0);
  await page.getByRole("button", { name: "Saved views" }).click();
  const saved = page.getByRole("dialog", { name: "Saved views" });
  await saved.getByLabel("View name").fill("Shared view");
  await saved.getByRole("button", { name: "Save view" }).click();
  await expect(
    saved.getByRole("button", { name: "Remove Shared view" }),
  ).toBeVisible();
  await other.getByRole("button", { name: "Appearance" }).click();
  await other.getByRole("radio", { name: "Dark" }).check();
  await expect(page.locator("html")).toHaveAttribute("data-theme", "dark");
  await expect(first).toHaveCount(0);
  await saved.getByRole("button", { name: "Remove Shared view" }).click();
  await other.keyboard.press("Escape");
  await other.getByRole("button", { name: "Saved views" }).click();
  await expect(
    other.getByText("No saved views in this browser."),
  ).toBeVisible();
  await saved.getByLabel("View name").fill("Second view");
  await saved.getByRole("button", { name: "Save view" }).click();
  await expect(
    other.getByRole("button", { name: "Remove Second view" }),
  ).toBeVisible();
  await page.keyboard.press("Escape");
  await page.getByRole("button", { name: "Appearance" }).click();
  await page.getByRole("button", { name: "Clear local preferences" }).click();
  await expect(
    other.getByText("No saved views in this browser."),
  ).toBeVisible();
  await expect(other.locator("html")).toHaveAttribute("data-theme", "system");
  await other.keyboard.press("Escape");
  await expect(second).toBeVisible();
  await other
    .getByRole("combobox", { name: "Automatic refresh" })
    .selectOption("60");
  await page.keyboard.press("Escape");
  await expect(
    page.getByRole("combobox", { name: "Automatic refresh" }),
  ).toHaveValue("60");
  await page.reload();
  await expect(first).toBeVisible();
  await page.getByRole("button", { name: "Saved views" }).click();
  await expect(page.getByText("No saved views in this browser.")).toBeVisible();
});
test("a row restored in another tab stays outside the current batch", async ({
  page,
  context,
}) => {
  const other = await context.newPage();
  await Promise.all([page.goto(path), other.goto(path + "&status=all")]);
  const target = page.getByRole("checkbox", { name: /^Select issue 41:/ });
  const shared = other.getByRole("checkbox", { name: /^Select issue 41:/ });
  const next = page.getByRole("checkbox", { name: /^Select issue 45:/ });
  await target.check();
  await shared.check();
  await other.getByRole("button", { name: "Archive here" }).click();
  await expect(target).toHaveCount(0);
  await next.check();
  await expect(
    page.getByRole("button", { name: "Resolve 1 issue" }),
  ).toBeVisible();
  await shared.check();
  await other.getByRole("button", { name: "Unarchive" }).click();
  await expect(target).toBeVisible();
  await expect(target).not.toBeChecked();
  await expect(next).toBeChecked();
  await expect(
    page.getByRole("button", { name: "Resolve 1 issue" }),
  ).toBeVisible();
});
