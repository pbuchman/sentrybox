import { expect, test } from "@playwright/test";
import { installSeed, queueQuery } from "./refined-seed.js";
import { startLoginServer } from "./login-server.mjs";

test.use({ trace: "off", screenshot: "off", video: "off" });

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
        ["start", "Sign in to SentryBox", "Sign in with Google"],
        ["denied", /access denied/i, "Use another account"],
        ["expired", /expired/i, "Try again"],
        ["unavailable", /unavailable/i, "Try again"],
      ] as const) {
        test(`T01 · Ekran logowania i rozruch — ${state} preserves a private link via ${mobile ? "touch" : "keyboard"}`, async ({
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
          if (state === "start") {
            await expect(
              page.getByText(
                "Monitor errors and investigate issues across your applications.",
                { exact: true },
              ),
            ).toBeVisible();
            await expect(
              page.getByText("Use your Google Workspace account.", {
                exact: true,
              }),
            ).toBeVisible();
          }
          await expect(page.locator("form, input")).toHaveCount(0);
          await expect(page.getByRole("link")).toHaveCount(1);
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

test.describe("T01 · Ekran logowania i rozruch", () => {
  for (const width of [320, 1440]) {
    for (const colorScheme of ["light", "dark"] as const) {
      test(`one synthetic account selection opens the queue at ${width}px, ${colorScheme}`, async ({
        page,
        baseURL,
      }) => {
        await page.setViewportSize({
          width,
          height: width === 320 ? 568 : 900,
        });
        await page.emulateMedia({ colorScheme });
        await installSeed(page);
        const destination = "/?" + queueQuery;
        // Stand in for the provider's account picker. No requests leave loopback.
        await page.route("**/auth/google/start?*", async (route) => {
          expect(new URL(route.request().url()).searchParams.get("next")).toBe(
            destination,
          );
          await route.fulfill({
            contentType: "text/html",
            body: `<a href="${new URL(destination, baseURL).href}">Synthetic account</a>`,
          });
        });
        await page.route("**/auth/session", (route) =>
          route.fulfill({ json: { mode: "google", csrf: "a".repeat(43) } }),
        );
        await page.goto(
          fixture.origin +
            "/login?state=start&next=" +
            encodeURIComponent(destination),
        );
        const loginAction = page.getByRole("link", {
          name: "Sign in with Google",
        });
        await page.keyboard.press("Tab");
        await expect(loginAction).toBeFocused();
        await page.keyboard.press("Enter");
        await page.getByRole("link", { name: "Synthetic account" }).click();
        await expect(
          page.getByRole("heading", { name: "Issues", exact: true }),
        ).toBeVisible();
        await expect(page.locator('a[href*="issue="]').first()).toBeVisible();
      });
    }
  }

  test("recovers from a network failure without carrying callback data into retry", async ({
    page,
  }) => {
    await installSeed(page);
    await page.route("**/auth/session", (route) => route.abort(), { times: 1 });
    const destination = "/?" + queueQuery;
    await page.goto(destination + "&code=unused&state=unused#fragment");
    const retry = page.getByRole("link", { name: "Try again" });
    await expect(retry).toHaveAttribute("href", destination);
    await retry.click();
    await expect(
      page.getByRole("heading", { name: "Issues", exact: true }),
    ).toBeVisible();
    await expect(page).toHaveURL(destination);
  });

  test("a stalled bootstrap reaches the deadline and retry opens the original issue", async ({
    page,
  }) => {
    await installSeed(page);
    // Leave the first request pending until the browser's real AbortSignal fires.
    await page.route("**/auth/session", () => {}, { times: 1 });
    const destination = "/?project=shop-api&issue=1";
    await page.goto(destination);
    await expect(page.getByText("Checking your session…")).toBeVisible();
    await expect(page.getByRole("alert")).toContainText(
      "Cannot verify your session",
      { timeout: 20_000 },
    );
    const retry = page.getByRole("link", { name: "Try again" });
    await expect(retry).toHaveAttribute("href", destination);
    await retry.click();
    await expect(
      page.getByRole("link", { name: /Download occurrence/ }),
    ).toBeVisible();
    await expect(page).toHaveURL(destination);
  });

  test("keeps status visible for a delayed session and retries the same URL after an invalid response", async ({
    page,
  }) => {
    await installSeed(page);
    const destination = "/?" + queueQuery;
    let attempts = 0;
    await page.route("**/auth/session", async (route) => {
      if (++attempts === 1) {
        await route.fulfill({ json: { mode: "invalid" } });
      } else {
        await new Promise((resolve) => setTimeout(resolve, 3_000));
        await route.fulfill({ json: { mode: "local" } });
      }
    });
    await page.goto(destination);
    await expect(page.getByRole("alert")).toContainText(
      "Cannot verify your session",
    );
    const retry = page.getByRole("link", { name: "Try again" });
    await expect(retry).toHaveAttribute("href", destination);
    await retry.click();
    await expect(page.getByText("Checking your session…")).toBeVisible();
    await expect(
      page.getByRole("heading", { name: "Issues", exact: true }),
    ).toBeVisible();
    await expect(page.getByText("Checking your session…")).toHaveCount(0);
    expect(attempts).toBe(2);
    expect(new URL(page.url()).searchParams.get("project")).toEqual("shop-api");
  });
});
