import { expect, test } from "@playwright/test";
import { startLoginServer } from "./login-server.mjs";

let fixture: { origin: string; close(): void };
test.beforeAll(async () => {
  fixture = await startLoginServer();
});
test.afterAll(() => fixture?.close());

const next = "/?project=example&issue=42&q=private%20alert";
function login(state: string) {
  return fixture.origin + "/login?" + new URLSearchParams({ state, next });
}

test.describe("narrow reflow", () => {
  // Effective layout viewport of a 320×568 window at 200% desktop zoom.
  test.use({ viewport: { width: 160, height: 284 } });
  test("keeps account switch reachable after denial", async ({ page }) => {
    await page.goto(login("denied"));
    const action = page.getByRole("link", { name: "Use another account" });
    await expect(action).toBeVisible();
    await action.scrollIntoViewIfNeeded();
    await expect(action).toBeInViewport({ ratio: 1 });
    expect((await action.boundingBox())!.height).toBeGreaterThanOrEqual(44);
    expect(
      await page.evaluate(() => document.documentElement.scrollWidth),
    ).toBeLessThanOrEqual(160);
    await action.click();
    await expect(page).toHaveURL(
      fixture.origin + "/auth/google/start?next=" + encodeURIComponent(next),
    );
  });
});

for (const viewport of [
  { width: 320, height: 568 },
  { width: 390, height: 844 },
  { width: 1440, height: 900 },
]) {
  const mobile = viewport.width < 600;
  for (const colorScheme of ["light", "dark"] as const) {
    test.describe(`${viewport.width}×${viewport.height} ${colorScheme}`, () => {
      test.use({ viewport, colorScheme, isMobile: mobile, hasTouch: mobile });
      for (const [state, heading, name] of [
        ["start", /operator console/i, "Sign in with Google"],
        ["denied", /access denied/i, "Use another account"],
        ["expired", /expired/i, "Try again"],
        ["unavailable", /unavailable/i, "Try again"],
      ] as const) {
        test(`${state} preserves a private link via ${mobile ? "touch" : "keyboard"}`, async ({
          page,
        }) => {
          const requests: string[] = [];
          page.on("request", (request) => requests.push(request.url()));
          await page.goto(login(state));
          await expect(
            page.getByRole("heading", { name: heading }),
          ).toBeVisible();
          await expect(
            page.getByText("SentryBox", { exact: true }),
          ).toBeVisible();
          await expect(page.locator("body")).not.toContainText(
            /private|example|42/,
          );
          await expect(page.locator("script, #root")).toHaveCount(0);
          expect(requests).toEqual([login(state)]);
          const action = page.getByRole("link", { name, exact: true });
          await expect(action).toBeInViewport({ ratio: 1 });
          expect((await action.boundingBox())!.height).toBeGreaterThanOrEqual(
            44,
          );
          expect(
            await page.evaluate(() => document.documentElement.scrollWidth),
          ).toBeLessThanOrEqual(viewport.width);

          if (mobile) {
            await action.tap();
          } else {
            await page.keyboard.press("Tab");
            await expect(action).toBeFocused();
            await expect(action).not.toHaveCSS("outline-style", "none");
            await page.keyboard.press("Enter");
          }
          await expect(page).toHaveURL(
            fixture.origin +
              "/auth/google/start?next=" +
              encodeURIComponent(next),
          );
        });
      }
    });
  }
}
