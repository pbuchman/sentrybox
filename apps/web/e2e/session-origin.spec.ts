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
        event: { ...seed.groups[0]!.events[0]!, id: "e1" },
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
            subject = "second";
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

async function signIn(page: Page, destination: string) {
  const action = page.getByRole("link");
  await expect(action).toHaveAttribute(
    "href",
    "/auth/google/start?next=" + encodeURIComponent(destination),
  );
  await action.click();
  const expected =
    destination === "/" ? "/?scope=all&status=unresolved" : destination;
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
