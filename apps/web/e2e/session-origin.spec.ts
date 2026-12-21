import { execFileSync } from "node:child_process";
import { once } from "node:events";
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { createServer } from "node:https";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { expect, test as base, type Page } from "@playwright/test";
import { fingerprintEvent } from "../../../packages/domain/src/index.js";
import { GoogleLoginError } from "../../server/src/auth/google.js";
import { IssueRepository } from "../../server/src/storage/issue-repository.js";
import {
  seedClock,
  seedOperatorDatabase,
} from "../../server/test/operator-seed.fixture.js";
import { openSessions } from "../../server/src/auth/sessions.js";
import { createOperationsContext } from "../../server/src/operations.js";
import { createPrivateApp } from "../../server/src/private-app.js";
import { registerStaticUi } from "../../server/src/static-ui.js";
import { openDatabase } from "../../server/src/storage/database.js";

const test = base.extend<{
  operator: {
    origin: string;
    sessions: ReturnType<typeof openSessions>;
    rejectNextLogin(): void;
    switchAccount(): void;
    writes: string[];
  };
}>({
  operator: async ({ context }, use) => {
    const errors: string[] = [];
    context.on("weberror", (event) => errors.push(event.error().name));
    const root = mkdtempSync(join(tmpdir(), "session-origin-"));
    const server = createServer();
    const database = openDatabase(":memory:");
    const sessions = openSessions(":memory:", Date.now);
    try {
      const seed = seedOperatorDatabase(database, seedClock, "queue");
      // Exercise the documented link with an actual, editable occurrence.
      database.exec(
        "UPDATE projects SET slug = 'shop' WHERE id = 1; UPDATE sqlite_sequence SET seq = 40 WHERE name = 'issues'",
      );
      const { issueId } = new IssueRepository(database).recordOccurrence({
        projectId: 1,
        event: {
          ...seed.groups[0]!.events[0]!,
          id: "e1",
          message: "Failed request to /checkout",
        },
        fingerprint: fingerprintEvent({ fingerprint: ["expiry"] }),
        buildOutbox: () => ({
          deliveryId: "11111111-1111-4111-8111-999999999999",
          mode: "disabled",
          targetUrl: null,
          secretRef: null,
          signature: null,
          body: Buffer.from("{}"),
        }),
      });
      expect(issueId).toBe(41);
      const writes: string[] = [];
      let reject = false;
      let subject = "first";
      let next = "/";
      const key = join(root, "tls.key");
      const cert = join(root, "tls.crt");
      execFileSync(
        "openssl",
        [
          "req",
          "-x509",
          "-newkey",
          "rsa:2048",
          "-nodes",
          "-days",
          "1",
          "-subj",
          "/CN=127.0.0.1",
          "-keyout",
          key,
          "-out",
          cert,
        ],
        { stdio: "ignore" },
      );
      server.setSecureContext({
        cert: readFileSync(cert),
        key: readFileSync(key),
      });
      server.listen(0, "127.0.0.1");
      await once(server, "listening");
      const address = server.address();
      if (!address || typeof address === "string")
        throw new Error("Missing test listener");
      const host = "127.0.0.1:" + String(address.port);
      const origin = "https://" + host;
      const app = createPrivateApp({
        auth: {
          mode: "google",
          sessions,
          registry: { verify: () => null, reload: () => {} },
          google: {
            async begin(destination) {
              next = destination;
              return {
                url: new URL("/auth/google/callback", origin),
                binding: "synthetic",
              };
            },
            async finish() {
              if (reject) {
                reject = false;
                throw new GoogleLoginError("denied", next);
              }
              return {
                human: { kind: "human", issuer: "issuer", sub: subject },
                viewer: {
                  email: subject + "@example.test",
                  name: null,
                  picture: null,
                },
                next,
              };
            },
          },
        },
        database,
        now: () => seedClock,
        operations: createOperationsContext(),
        privateOrigin: new URL(origin),
        organizationSlug: "demo",
        allowedHosts: [host],
        allowedOrigins: [origin],
        publicIngestHosts: ["ingest.test"],
      });
      try {
        registerStaticUi(app, { root: webRoot, organizationSlug: "demo" });
        await app.ready();
        server.on("request", (request, response) => {
          if (request.method === "POST" && request.url?.startsWith("/api/")) {
            // Expire only as the mutation reaches the server, after activity.
            if (!writes.length) sessions.clear();
            writes.push(request.url);
          }
          app.routing(request, response);
        });
        await use({
          origin,
          sessions,
          writes,
          rejectNextLogin() {
            reject = true;
          },
          switchAccount() {
            subject = subject === "first" ? "second" : "first";
          },
        });
        expect(errors).toEqual([]);
      } finally {
        await app.close();
      }
    } finally {
      server.closeAllConnections();
      server.close();
      sessions.close();
      database.close();
      rmSync(root, { recursive: true, force: true });
    }
  },
});

let webRoot: string;
test.beforeAll(() => {
  webRoot = mkdtempSync(join(tmpdir(), "session-web-"));
  // Vite locks builds by mode. Each concurrent Playwright worker uses a
  // separate mode and output directory for its isolated HTTPS app.
  execFileSync(
    "pnpm",
    [
      "exec",
      "vite",
      "build",
      "--mode",
      "session-" + process.pid,
      "--emptyOutDir",
      "--outDir",
      webRoot,
    ],
    {
      env: { ...process.env, VITE_SENTRYBOX_FIXTURES: "0" },
    },
  );
});
test.afterAll(() => rmSync(webRoot, { recursive: true, force: true }));

test.use({
  ignoreHTTPSErrors: true,
  trace: "off",
  screenshot: "off",
  video: "off",
});

test("the private HTML document preserves Origin on session mutations", async ({
  page,
  operator: { origin, sessions },
}) => {
  await page.context().addCookies([
    {
      name: "__Host-sentrybox",
      value: sessions.issue("issuer", "subject"),
      url: origin,
      secure: true,
      httpOnly: true,
      sameSite: "Lax",
    },
  ]);
  const response = await page.goto(origin + "/organizations/demo/issues/1/");
  await expect(evidence(page)).toBeVisible();
  const statuses = await page.evaluate(async () => {
    const { csrf } = await (await fetch("/auth/session")).json();
    const post = async (path: string) =>
      (
        await fetch(path, {
          // Match the request policy used by createSessionFetch.
          mode: "same-origin",
          credentials: "same-origin",
          redirect: "error",
          cache: "no-store",
          method: "POST",
          headers: {
            "content-type": "application/json",
            "x-csrf-token": csrf,
          },
          body: "{}",
        })
      ).status;
    return [
      await post("/auth/activity"),
      await post("/auth/logout"),
      (await fetch("/auth/session")).status,
    ];
  });
  expect(statuses).toEqual([204, 204, 401]);
  expect(response?.headers()["referrer-policy"]).toBe("same-origin");
});

const eventPath = "/?project=shop&issue=41&event=e1";
const permalink =
  "/organizations/demo/issues/41/events/e1/?project=shop&environment=staging";
const listPath = "/?project=shop&status=unresolved&level=error&level=fatal";
const evidence = (page: Page) =>
  page.getByRole("link", { name: /Download occurrence/ });
const account = (page: Page) =>
  page.getByRole("button", { name: "Account menu" });
async function logout(page: Page) {
  await account(page).click();
  await page.getByRole("button", { name: "Log out", exact: true }).click();
}

async function signIn(
  page: Page,
  destination: string,
  home = "/?scope=all&status=unresolved",
) {
  const action = page.getByRole("link");
  await expect(action).toHaveAttribute(
    "href",
    "/auth/google/start?next=" + encodeURIComponent(destination),
  );
  await action.click();
  const expected = destination === "/" ? home : destination;
  await expect(page).toHaveURL(new URL(expected, page.url()).href);
  if (destination === listPath) {
    await expect(page.locator('a[href*="issue="]').first()).toBeVisible();
  } else if (destination === "/") {
    await expect(
      page.getByRole("navigation", { name: "Projects" }),
    ).toBeVisible();
    await expect(evidence(page)).toHaveCount(0);
  } else {
    await expect(evidence(page)).toBeVisible();
  }
}

const logoutPrompt = "Log out of SentryBox on all devices, including this one?";
const confirmation = (page: Page) =>
  page.getByRole("dialog", { name: logoutPrompt });
const everywhere = (page: Page) =>
  page.getByRole("button", { name: "Log out everywhere" });
async function openSessionSettings(page: Page) {
  await account(page).click();
  await expect(everywhere(page)).toHaveCount(0);
  await page.getByRole("button", { name: "Settings" }).click();
  await page.getByRole("button", { name: "Sessions" }).click();
}

function trackLogouts(page: Page) {
  const calls: string[] = [];
  page.on("request", (request) => {
    const path = new URL(request.url()).pathname;
    if (path === "/auth/logout" || path === "/auth/logout-all")
      calls.push(request.method() + " " + path);
  });
  return calls;
}

function buttonContrast(button: Element) {
  function luminance(rgb: string) {
    const [r, g, b] = rgb
      .match(/[0-9.]+/gu)!
      .map((n) => Number(n) / 255)
      .map((v) => (v <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4));
    return 0.2126 * r! + 0.7152 * g! + 0.0722 * b!;
  }
  const styles = getComputedStyle(button);
  const a = luminance(styles.color);
  const b = luminance(styles.backgroundColor);
  return (Math.max(a, b) + 0.05) / (Math.min(a, b) + 0.05);
}

test("T05 · Rozdzielenie dwóch wylogowań — Cancel, Escape and Close preserve the session, confirmation ends it once", async ({
  page,
  operator: { origin },
}) => {
  await page.goto(origin + eventPath);
  await signIn(page, eventPath);
  const calls = trackLogouts(page);
  await openSessionSettings(page);
  const dialog = confirmation(page);
  for (const viewport of [
    { width: 1280, height: 720 },
    { width: 320, height: 640 },
  ]) {
    await page.setViewportSize(viewport);
    await everywhere(page).click();
    await expect(dialog).toBeVisible();
    await page.mouse.click(1, 1);
    await expect(dialog).toHaveCount(0);
    await expect(everywhere(page)).toBeFocused();
    expect(calls).toEqual([]);

    // A second click can hit the backdrop or the newly opened dialog.
    await everywhere(page).dblclick();
    if (await dialog.isVisible()) await page.keyboard.press("Escape");
    await expect(everywhere(page)).toBeFocused();
    expect(calls).toEqual([]);
  }
  for (const action of ["Cancel", "Escape", "Close confirmation"]) {
    await everywhere(page).click();
    await expect(dialog.getByRole("button", { name: "Cancel" })).toBeFocused();
    expect(calls).toEqual([]);
    if (action === "Escape") await page.keyboard.press("Escape");
    else await dialog.getByRole("button", { name: action }).click();
    await expect(dialog).toHaveCount(0);
    await expect(everywhere(page)).toBeFocused();
    expect(calls).toEqual([]);
  }
  await everywhere(page).click();
  const confirm = dialog.getByRole("button", { name: "Log out everywhere" });
  await expect(confirm).toBeInViewport({ ratio: 1 });
  await page.keyboard.press("Tab");
  await expect(confirm).toBeFocused();
  await expect(confirm).toHaveCSS("outline-style", "solid");
  for (const colorScheme of ["light", "dark"] as const) {
    await page.emulateMedia({ colorScheme });
    await expect(page.locator("html")).toHaveCSS("color-scheme", colorScheme);
    await page.mouse.move(0, 0);
    expect(await confirm.evaluate(buttonContrast)).toBeGreaterThanOrEqual(4.5);
    await confirm.hover();
    expect(await confirm.evaluate(buttonContrast)).toBeGreaterThanOrEqual(4.5);
  }
  await confirm.dblclick();
  await expect(page).toHaveURL(origin + "/login");
  expect(calls).toEqual(["POST /auth/logout-all"]);
});

for (const status of [204, 401]) {
  test(`T05 · failed local logout removes private data until Retry receives ${status}`, async ({
    page,
    operator: { origin, sessions },
  }) => {
    await page.goto(origin + eventPath);
    await signIn(page, eventPath);
    const calls = trackLogouts(page);
    const release = Promise.withResolvers<void>();
    await page.route(
      "**/auth/logout",
      async (route) => {
        await release.promise;
        await route.fulfill({ status: 503 });
      },
      { times: 1 },
    );
    try {
      await logout(page);
      await expect(page.getByRole("status")).toHaveText("Signing out…");
      await expect(page.getByRole("button")).toHaveCount(0);
      await expect(page.locator("#main-content, #account-name")).toHaveCount(0);
    } finally {
      release.resolve();
    }
    await expect(page.getByRole("alert")).toHaveText(
      "Sign-out could not be confirmed",
    );
    await expect(page.locator("#main-content, #account-name")).toHaveCount(0);
    await expect(page).toHaveURL(origin + eventPath);
    expect(calls).toEqual(["POST /auth/logout"]);
    if (status === 401) sessions.clear();
    const response = page.waitForResponse(origin + "/auth/logout");
    await page.getByRole("button", { name: "Retry" }).click();
    expect((await response).status()).toBe(status);
    const target =
      status === 401
        ? "/login?" + new URLSearchParams({ state: "expired", next: eventPath })
        : "/login";
    await expect(page).toHaveURL(origin + target);
    expect(calls).toEqual(["POST /auth/logout", "POST /auth/logout"]);
  });
}

test("T05 · Retry cannot end a different login", async ({
  page,
  context,
  operator: { origin, sessions },
}) => {
  await page.goto(origin + eventPath);
  await signIn(page, eventPath);
  await page.route(
    "**/auth/logout-all",
    (route) => route.fulfill({ status: 503 }),
    { times: 1 },
  );
  await openSessionSettings(page);
  await everywhere(page).click();
  await expect(confirmation(page)).toBeVisible();
  await confirmation(page)
    .getByRole("button", { name: "Log out everywhere" })
    .click();
  const retry = page.getByRole("button", { name: "Retry" });
  await expect(retry).toBeVisible();
  await context.addCookies([
    {
      name: "__Host-sentrybox",
      value: sessions.issue("issuer", "second"),
      url: origin,
      secure: true,
      httpOnly: true,
      sameSite: "Lax",
    },
  ]);
  const response = page.waitForResponse(origin + "/auth/logout-all");
  await retry.click();
  expect((await response).status()).toBe(403);
  await expect(page).toHaveURL(origin + "/?scope=all&status=unresolved");
  await expect(account(page)).toBeVisible();
  expect(
    await page.evaluate(async () => (await fetch("/auth/session")).status),
  ).toBe(200);
});

for (const transport of ["BroadcastChannel", "storage"]) {
  test.describe("T02 · Powrót po wygaśnięciu — " + transport, () => {
    test.beforeEach(async ({ context }) => {
      if (transport === "storage") {
        await context.addInitScript(() => {
          Object.defineProperty(window, "BroadcastChannel", {
            value: undefined,
          });
        });
      }
    });

    test("T03 · account switch clears both tabs before the new account loads without replay", async ({
      page,
      context,
      operator,
    }) => {
      const { origin, writes } = operator;
      await page.goto(origin + eventPath);
      await signIn(page, eventPath);
      await page.evaluate(() =>
        sessionStorage.setItem(
          "sentrybox.project-create.v1.pending",
          "previous",
        ),
      );
      await page.reload();
      await expect(evidence(page)).toBeVisible();
      await expect(
        account(page).getByText("first@example.test", { exact: true }),
      ).toBeVisible();
      expect(
        await page.evaluate(
          () =>
            sessionStorage.getItem("sentrybox.project-create.v1.pending") ===
            "previous",
        ),
      ).toBe(true);
      await page.evaluate(() => {
        localStorage.setItem("sentrybox.v1.live", "previous");
      });
      const mutation = Promise.withResolvers<void>();
      const release = Promise.withResolvers<void>();
      let attempts = 0;
      await page.route("**/api/issues/41/resolve", async (route) => {
        attempts++;
        mutation.resolve();
        await release.promise;
        await route.fulfill({
          status: 403,
          headers: { "x-csrf-refresh": "required" },
        });
      });
      await page.getByRole("button", { name: "Resolve", exact: true }).click();
      await mutation.promise;
      const next = await context.newPage();
      await next.goto(origin + "/login");
      await next.evaluate(() =>
        sessionStorage.setItem(
          "sentrybox.project-create.v1.pending",
          "previous",
        ),
      );
      operator.switchAccount();
      const wasClean: boolean[] = [];
      await next.route("**/api/projects", async (route) => {
        wasClean.push(
          await next.evaluate(
            () =>
              localStorage.getItem("sentrybox.v1.live") !== "previous" &&
              !sessionStorage.getItem("sentrybox.project-create.v1.pending"),
          ),
        );
        await route.continue();
      });
      try {
        await signIn(next, "/");
      } finally {
        release.resolve();
      }
      expect(wasClean[0]).toBe(true);
      await expect(page).toHaveURL(origin + "/?scope=all&status=unresolved");
      await expect(evidence(page)).toHaveCount(0);
      for (const tab of [page, next]) {
        await expect(
          tab.getByRole("navigation", { name: "Projects" }),
        ).toBeVisible();
        await expect(
          account(tab).getByText("second@example.test", { exact: true }),
        ).toBeVisible();
        await expect(
          tab.getByText("first@example.test", { exact: true }),
        ).toHaveCount(0);
        expect(
          await tab.evaluate(async () => {
            const session = await (await fetch("/auth/session")).json();
            return (
              session.viewer?.email === "second@example.test" &&
              !sessionStorage.getItem("sentrybox.project-create.v1.pending")
            );
          }),
        ).toBe(true);
      }
      expect(attempts).toBe(1);
      expect(writes).toEqual([]);
    });

    test("401 during a write returns each tab to its own occurrence without replay", async ({
      page,
      context,
      operator,
    }) => {
      const { origin, writes } = operator;
      const second = await context.newPage();
      let peerUnauthorized = 0;
      second.on("response", (response) => {
        if (response.status() === 401) peerUnauthorized++;
      });
      await page.goto(origin + eventPath);
      await signIn(page, eventPath);
      await second.goto(
        origin + permalink + "&code=unused&state=unused&draft=unused#fragment",
      );
      await expect(evidence(second)).toBeVisible();
      if (transport === "BroadcastChannel")
        expect(await page.evaluate(() => typeof BroadcastChannel)).toBe(
          "function",
        );
      await page.bringToFront();
      const response = page.waitForResponse(origin + "/api/issues/41/resolve");
      await page.getByRole("button", { name: "Resolve", exact: true }).click();
      expect((await response).status()).toBe(401);
      for (const [tab, next] of [
        [page, eventPath],
        [second, permalink],
      ] as const) {
        await expect(tab).toHaveURL(
          origin + "/login?" + new URLSearchParams({ state: "expired", next }),
        );
        await expect(
          tab.getByRole("heading", { name: "Sign-in expired" }),
        ).toBeVisible();
        await expect(tab.locator("#root")).toHaveCount(0);
      }
      // The peer must close on notification, independently of polling.
      expect(peerUnauthorized).toBe(0);
      operator.rejectNextLogin();
      await page.getByRole("link", { name: "Try again" }).click();
      await expect(
        page.getByRole("heading", { name: "Access denied" }),
      ).toBeVisible();
      await signIn(page, eventPath);
      await signIn(second, permalink);
      // Exercise the first tab's document view against the newly rotated
      // cookie. Its address alone may still be from before the next read.
      for (const [tab, destination] of [
        [page, eventPath],
        [second, permalink],
      ] as const) {
        const read = tab.waitForResponse(
          (response) =>
            response.url() === origin + "/api/projects" &&
            response.status() === 200,
        );
        await tab.bringToFront();
        await read;
        await expect(tab).toHaveURL(origin + destination);
        await expect(evidence(tab)).toBeVisible();
      }
      const params = new URL(page.url()).searchParams;
      const project = params.get("project"),
        issue = params.get("issue"),
        event = params.get("event");
      expect([project, issue, event]).toEqual(["shop", "41", "e1"]);
      expect(writes[0]).toBe("/api/issues/41/resolve");
      const replayedWrites = writes.length - 1;
      expect(replayedWrites).toBe(0);
    });

    test("a peer 401 while the 204 is in flight cannot keep its destination", async ({
      page,
      context,
      operator: { origin },
    }) => {
      const peer = await context.newPage();
      await page.goto(origin + eventPath);
      await signIn(page, eventPath);
      await peer.goto(origin + permalink);
      await expect(evidence(peer)).toBeVisible();
      const revoked = Promise.withResolvers<number>();
      const release = Promise.withResolvers<void>();
      await page.route("**/auth/logout", async (route) => {
        const response = await route.fetch();
        revoked.resolve(response.status());
        await release.promise;
        await route.fulfill({ response });
      });
      try {
        await page.bringToFront();
        await logout(page);
        expect(await revoked.promise).toBe(204);
        const unauthorized = peer.waitForResponse(
          (response) => response.status() === 401,
        );
        await peer.bringToFront();
        await peer.keyboard.press("Shift");
        await unauthorized;
        await expect(evidence(peer)).toHaveCount(0);
        await expect(peer.getByRole("status")).toHaveText(
          "Checking your session…",
        );
        await expect(peer).toHaveURL(origin + permalink);
      } finally {
        release.resolve();
      }
      for (const tab of [page, peer]) {
        await expect(tab).toHaveURL(origin + "/login");
        await expect(tab.getByRole("link")).toHaveAttribute(
          "href",
          "/auth/google/start?next=%2F",
        );
      }
    });

    test("confirmed logout clears both destinations and Back cannot restore a private view", async ({
      page,
      context,
      operator: { origin },
    }) => {
      const second = await context.newPage();
      await page.goto(origin + listPath);
      await signIn(page, listPath);
      await page.locator('a[href*="issue="]').first().click();
      await expect(evidence(page)).toBeVisible();
      await second.goto(origin + eventPath);
      await expect(evidence(second)).toBeVisible();
      const response = second.waitForResponse(origin + "/auth/logout");
      await logout(second);
      expect((await response).status()).toBe(204);
      for (const tab of [page, second]) {
        await expect(tab).toHaveURL(origin + "/login");
        await expect(tab.getByRole("link")).toHaveAttribute(
          "href",
          "/auth/google/start?next=%2F",
        );
        await expect(tab.locator("#root")).toHaveCount(0);
      }
      await page.goBack();
      await expect(
        page.getByRole("heading", { name: "Sign in to SentryBox" }),
      ).toBeVisible();
      await expect(page.locator("#root")).toHaveCount(0);
    });
  });
}

test("T02 · Powrót po wygaśnięciu — persisted pages hide private content before restoring and revalidating", async ({
  page,
  operator: { origin, sessions },
}) => {
  await page.goto(origin + eventPath);
  await signIn(page, eventPath);
  await page.evaluate(() =>
    window.dispatchEvent(
      new PageTransitionEvent("pagehide", { persisted: true }),
    ),
  );
  await expect(evidence(page)).toBeHidden();
  sessions.clear();
  await page.evaluate(() =>
    window.dispatchEvent(
      new PageTransitionEvent("pageshow", { persisted: true }),
    ),
  );
  await expect(
    page.getByRole("heading", { name: "Sign in to SentryBox" }),
  ).toBeVisible();
  await expect(page.locator("#root")).toHaveCount(0);
});

test("T02 · Powrót po wygaśnięciu — activity on a list or issue keeps navigation alone and rejects unsupported paths", async ({
  page,
  operator: { origin, sessions },
}) => {
  const detail =
    "/?project=shop&window=1h&issue=41&asOf=2026-07-30T12%3A00%3A00.000Z";
  await page.goto(origin + listPath);
  await signIn(page, listPath);
  for (const [location, destination] of [
    [listPath, listPath],
    [detail, detail],
    [eventPath + "&query=%2Fcheckout", "/"],
    [eventPath + "&query=%252Fcheckout", "/"],
    ["/not-a-console?project=shop", "/"],
  ] as const) {
    if (location !== listPath)
      await page.goto(origin + (location === detail ? detail : eventPath));
    if (location === listPath) {
      await expect(
        page.getByRole("heading", { name: "Issues", exact: true }),
      ).toBeVisible();
    } else await expect(evidence(page)).toBeVisible();
    await page.evaluate((path) => {
      history.replaceState(
        null,
        "",
        path + "&draft=unused&code=unused&state=unused#fragment",
      );
    }, location);
    sessions.clear();
    const response = page.waitForResponse(origin + "/auth/activity");
    await page.keyboard.press("Shift");
    expect((await response).status()).toBe(401);
    await expect(
      page.getByRole("heading", { name: "Sign-in expired" }),
    ).toBeVisible();
    await expect(page).toHaveURL(
      origin +
        "/login?state=expired" +
        (destination === "/" ? "" : "&next=" + encodeURIComponent(destination)),
    );
    await signIn(page, destination);
  }
});

test("T02.1 rejects an escaped slash supplied directly to a signed-in list", async ({
  page,
  operator: { origin, sessions },
}) => {
  await page.goto(origin + listPath);
  await signIn(page, listPath);
  await page.goto(origin + "/?project=shop&query=%2Fcheckout");
  await expect(page.locator('a[href*="issue=41"]')).toBeVisible();
  sessions.clear();
  await page.keyboard.press("Shift");
  await expect(page).toHaveURL(origin + "/login?state=expired");
  await signIn(page, "/");
});

test("T02.1 keeps a slash filter from search through an actual issue click and sign-in", async ({
  page,
  operator: { origin, sessions },
}) => {
  await page.goto(origin + listPath);
  await signIn(page, listPath);
  const search = page.getByRole("searchbox", { name: "Search issues" });
  await search.fill("/checkout");
  await search.press("Enter");
  const list = listPath + "&query=/checkout";
  const event = list + "&issue=41&event=e1";
  await expect(page.locator('a[href*="issue="]')).toHaveCount(1);
  await expect(page).toHaveURL(origin + list);
  await page.reload();
  const link = page.locator('a[href*="issue=41"]');
  await expect(link).toHaveAttribute("href", event);
  await expect(page).toHaveURL(origin + list);
  await link.click();
  await expect(evidence(page)).toBeVisible();
  await expect(page).toHaveURL(origin + event);
  sessions.clear();
  const expired = page.waitForResponse((response) => response.status() === 401);
  await page.keyboard.press("Shift");
  await expired;
  await expect(page).toHaveURL(
    origin + "/login?" + new URLSearchParams({ state: "expired", next: event }),
  );
  await signIn(page, event);
});

for (const destination of [
  eventPath + "&query=/checkout",
  "/?%70roject=shop&%69ssue=41&ev%65nt=e1",
]) {
  test(
    "T02 · Powrót po wygaśnięciu — preserves raw fields at " + destination,
    async ({ page, operator: { origin, sessions } }) => {
      await page.goto(origin + destination);
      await signIn(page, destination);
      await page.evaluate(() =>
        history.replaceState(
          null,
          "",
          location.search + "&%63ode=unused&st%61te=unused#fragment",
        ),
      );
      sessions.clear();
      await page.keyboard.press("Shift");
      await expect(
        page.getByRole("heading", { name: "Sign-in expired" }),
      ).toBeVisible();
      await expect(page).toHaveURL(
        origin +
          "/login?" +
          new URLSearchParams({ state: "expired", next: destination }),
      );
      await signIn(page, destination);
      await expect(page).toHaveURL(origin + destination);
    },
  );
}

async function darkTheme(page: Page) {
  await account(page).click();
  await page.getByRole("button", { name: "Appearance" }).click();
  await page.getByRole("radio", { name: "Dark" }).check();
  await page.keyboard.press("Escape");
}

const shopButton = (page: Page) =>
  page.locator('.project-link[title$=" · shop"]');
const toggleNavigation = (page: Page, action: "Collapse" | "Expand") =>
  page.getByRole("button", { name: action + " navigation" });
async function expectSave(page: Page, action: () => Promise<void>) {
  const saved = page.waitForResponse("**/auth/preferences");
  await action();
  expect((await saved).status()).toBe(204);
}

test("T07 · A keeps choices on a fresh browser, B inherits nothing on the same device", async ({
  page,
  browser,
  operator,
}) => {
  const { origin } = operator;
  await page.goto(origin + "/");
  await signIn(page, "/");
  await expectSave(page, () => darkTheme(page));
  await expectSave(page, () => shopButton(page).click());
  await expectSave(page, () => toggleNavigation(page, "Collapse").click());
  await account(page).click();
  await page.getByRole("button", { name: "Appearance" }).click();
  await page.getByRole("button", { name: "Clear local preferences" }).click();
  await page.keyboard.press("Escape");
  await expect(toggleNavigation(page, "Expand")).toBeVisible();
  await expect(page.locator("html")).toHaveAttribute("data-theme", "dark");
  await page.getByRole("button", { name: "Saved views" }).click();
  await page.getByLabel("View name").fill("Private view");
  await page.getByRole("button", { name: "Save view" }).click();
  await expect(
    page.getByRole("button", { name: "Open Private view" }),
  ).toBeVisible();
  await page.keyboard.press("Escape");
  await logout(page);
  await expect(page).toHaveURL(origin + "/login");
  expect(
    await page.evaluate(
      () => localStorage.getItem("sentrybox.v1.operator") === null,
    ),
  ).toBe(true);
  operator.switchAccount();
  await signIn(page, "/");
  await expect(page.locator("html")).toHaveAttribute("data-theme", "system");
  await expect(toggleNavigation(page, "Collapse")).toBeVisible();
  await expect(shopButton(page)).not.toHaveAttribute("aria-current", "page");
  await page.getByRole("button", { name: "Saved views" }).click();
  await expect(page.getByText("No saved views in this browser.")).toBeVisible();
  operator.switchAccount();
  const fresh = await browser.newPage({ ignoreHTTPSErrors: true });
  try {
    await fresh.goto(origin + "/");
    await signIn(fresh, "/", "/?project=shop&status=unresolved");
    await expect(fresh.locator("html")).toHaveAttribute("data-theme", "dark");
    await expect(toggleNavigation(fresh, "Expand")).toBeVisible();
    await expect(shopButton(fresh)).toHaveAttribute("aria-current", "page");
  } finally {
    await fresh.close();
  }
});

test("T07 · two tabs save independent fields without a stale write on startup", async ({
  page,
  context,
  operator: { origin },
}) => {
  await page.goto(origin + "/");
  await signIn(page, "/");
  const other = await context.newPage();
  await other.goto(origin + "/");
  await expect(shopButton(other)).toBeVisible();
  await Promise.all([
    expectSave(page, () => darkTheme(page)),
    expectSave(other, () => shopButton(other).click()),
  ]);
  await page.goto(origin + "/");
  await expect(page).toHaveURL(origin + "/?project=shop&status=unresolved");
  await expect(page.locator("html")).toHaveAttribute("data-theme", "dark");
});

for (const reason of ["logout", "account switch during CSRF refresh"]) {
  test(
    "T07 · drops queued preference changes on " + reason,
    async ({ page, context, operator }) => {
      const { origin, sessions } = operator;
      await page.goto(origin + "/");
      await signIn(page, "/");
      const pending = Promise.withResolvers<void>();
      const release = Promise.withResolvers<void>();
      const patches: unknown[] = [];
      await page.route("**/auth/preferences", async (route) => {
        patches.push(route.request().postDataJSON());
        pending.resolve();
        await release.promise;
        if (reason === "logout") await route.abort();
        else
          await route.fulfill({
            status: 403,
            headers: { "x-csrf-refresh": "required" },
          });
      });
      try {
        await darkTheme(page);
        await pending.promise;
        await shopButton(page).click();
        await expect(page).toHaveURL(
          origin + "/?project=shop&status=unresolved",
        );
        if (reason === "logout") {
          await logout(page);
          await expect(page).toHaveURL(origin + "/login");
        } else {
          await context.addCookies([
            {
              name: "__Host-sentrybox",
              value: sessions.issue("issuer", "second"),
              url: origin,
              httpOnly: true,
              secure: true,
              sameSite: "Lax",
            },
          ]);
        }
      } finally {
        release.resolve();
      }
      if (reason === "logout") {
        operator.switchAccount();
        await signIn(page, "/");
      }
      await expect(page).toHaveURL(origin + "/?scope=all&status=unresolved");
      await expect(page.locator("html")).toHaveAttribute(
        "data-theme",
        "system",
      );
      expect(
        await page.evaluate(
          async () =>
            (await (await fetch("/auth/session")).json()).preferences ===
              null && localStorage.getItem("sentrybox.v1.operator") === null,
        ),
      ).toBe(true);
      expect(patches).toEqual([{ theme: "dark" }]);
    },
  );
}

for (const interruption of [
  "missing response body",
  "storage cleanup unavailable",
]) {
  test(
    "T07 · a second bootstrap isolates the next operator after " + interruption,
    async ({ page, context, operator }) => {
      const { origin, sessions } = operator;
      await page.goto(origin + "/");
      await signIn(page, "/");
      await page.goto(origin + "/?project=shop&query=synthetic");
      await page.getByRole("button", { name: "Saved views" }).click();
      await page.getByLabel("View name").fill("Previous selection");
      await page.getByLabel("Include search text").check();
      await page.getByRole("button", { name: "Save view" }).click();
      await expect(
        page.getByRole("button", { name: "Open Previous selection" }),
      ).toBeVisible();
      await page.close();
      sessions.clear();
      operator.switchAccount();
      const next = await context.newPage();
      await next.goto(origin + "/");
      const hasView = () =>
        next.evaluate(
          () =>
            localStorage
              .getItem("sentrybox.v1.operator")
              ?.includes("Previous selection") ?? false,
        );
      expect(await hasView()).toBe(true);
      await next.addInitScript((reason) => {
        if (location.pathname !== "/" || sessionStorage.getItem("interrupted"))
          return;
        sessionStorage.setItem("interrupted", "1");
        if (reason === "missing response body") {
          const send = window.fetch;
          window.fetch = async (...args) => {
            const response = await send(...args);
            // Keep the actual browser's header and cookie processing, but
            // interrupt the body before the application can parse the session.
            return response.url.endsWith("/auth/session")
              ? new Response("{", { headers: response.headers })
              : response;
          };
        } else {
          const remove = Storage.prototype.removeItem;
          Storage.prototype.removeItem = function (key) {
            if (key === "sentrybox.v1.operator") throw new Error("blocked");
            remove.call(this, key);
          };
        }
      }, interruption);
      const requests: string[] = [];
      next.on("request", (r) => {
        if (
          [origin + "/auth/session", origin + "/auth/session/ready"].includes(
            r.url(),
          )
        )
          requests.push(r.method() + " " + new URL(r.url()).pathname);
      });
      await next.getByRole("link").click();
      if (interruption === "missing response body") {
        await expect(
          next.getByText("Cannot verify your session"),
        ).toBeVisible();
      } else {
        await expect(
          next.getByText(/Local preferences unavailable/),
        ).toBeVisible();
        await next.getByRole("button", { name: "Saved views" }).click();
        await expect(
          next.getByText("No saved views in this browser."),
        ).toBeVisible();
        await next.keyboard.press("Escape");
        await expectSave(next, () => darkTheme(next));
      }
      expect(await hasView()).toBe(true);
      const readSession = "GET /auth/session";
      expect(requests.splice(0)).toEqual(
        interruption === "missing response body"
          ? [readSession]
          : [readSession, readSession],
      );
      await next.goto(origin + "/");
      await expect(account(next)).toBeVisible();
      expect(await hasView()).toBe(false);
      await next.getByRole("button", { name: "Saved views" }).click();
      await expect(
        next.getByText("No saved views in this browser."),
      ).toBeVisible();
      expect(requests.splice(0)).toEqual([
        readSession,
        readSession,
        "POST /auth/session/ready",
      ]);
      await next.reload();
      await expect(account(next)).toBeVisible();
      expect(requests).toEqual([readSession]);
    },
  );
}

test("T07 · two documents awaiting cleanup for one login retain their own routes without switch echoes", async ({
  page,
  context,
  operator: { origin, sessions },
}) => {
  await context.addCookies([
    {
      name: "__Host-sentrybox",
      value: sessions.issue("issuer", "pending"),
      url: origin,
      secure: true,
      httpOnly: true,
      sameSite: "Lax",
    },
  ]);
  const pending = Promise.withResolvers<void>();
  const release = Promise.withResolvers<void>();
  const other = await context.newPage();
  const acknowledgements: string[] = [];
  context.on("request", (request) => {
    if (request.url() === origin + "/auth/session/ready")
      acknowledgements.push(request.method());
  });
  await page.route("**/auth/session/ready", async (route) => {
    pending.resolve();
    await release.promise;
    await route.continue();
  });
  try {
    await page.goto(origin + eventPath);
    await pending.promise;
    const second = other.waitForResponse("**/auth/session");
    await other.goto(origin + listPath);
    expect((await second).headers()["x-session-changed"]).toBe("1");
  } finally {
    release.resolve();
  }
  await expect(evidence(page)).toBeVisible();
  await expect(account(other)).toBeVisible();
  await expect(page).toHaveURL(origin + eventPath);
  await expect(other).toHaveURL(origin + listPath);
  expect(acknowledgements).toEqual(["POST"]);
});

test("T07 · a delayed session body cannot erase a newly saved view from a second tab", async ({
  page,
  context,
  operator: { origin, sessions },
}) => {
  await context.addCookies([
    {
      name: "__Host-sentrybox",
      value: sessions.issue("issuer", "pending"),
      url: origin,
      secure: true,
      httpOnly: true,
      sameSite: "Lax",
    },
  ]);
  const pending = Promise.withResolvers<void>();
  const release = Promise.withResolvers<void>();
  await page.exposeFunction("holdSessionBody", async () => {
    pending.resolve();
    await release.promise;
  });
  await page.addInitScript(() => {
    const read = Response.prototype.json;
    let first = true;
    Response.prototype.json = async function () {
      if (
        first &&
        this.url.endsWith("/auth/session") &&
        this.headers.get("x-session-changed") === "1"
      ) {
        first = false;
        await (
          window as Window &
            typeof globalThis & { holdSessionBody(): Promise<void> }
        ).holdSessionBody();
      }
      return read.call(this);
    };
  });
  const other = await context.newPage();
  const acknowledgements: string[] = [];
  context.on("request", (request) => {
    if (request.url() === origin + "/auth/session/ready")
      acknowledgements.push(request.method());
  });
  const saved = (tab: Page) =>
    tab.getByRole("button", { name: "Open Fresh selection" });
  try {
    await page.goto(origin + listPath);
    await pending.promise;
    await other.goto(origin + listPath);
    await expect(account(other)).toBeVisible();
    await other.getByRole("button", { name: "Saved views" }).click();
    await other.getByLabel("View name").fill("Fresh selection");
    await other.getByRole("button", { name: "Save view" }).click();
    await expect(saved(other)).toBeVisible();
  } finally {
    release.resolve();
  }
  await expect(account(page)).toBeVisible();
  await page.getByRole("button", { name: "Saved views" }).click();
  await expect(saved(page)).toBeVisible();
  await expect(saved(other)).toBeVisible();
  expect(acknowledgements).toEqual(["POST"]);
});
