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
      .getByRole("dialog", { name: "Appearance" })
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
