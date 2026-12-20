import { fingerprintEvent } from "../../../packages/domain/src/index.js";
import { WebhookDispatcher } from "../../server/src/webhooks/dispatcher.js";
import { signWebhookBody } from "../../server/src/webhooks/signature.js";
import { ProjectRepository } from "../../server/src/storage/project-repository.js";
import { OutboxRepository } from "../../server/src/storage/outbox-repository.js";
import { test, expect, type Page } from "@playwright/test";
import { IssueRepository } from "../../server/src/storage/issue-repository.js";
import { openDatabase } from "../../server/src/storage/database.js";
import { createPrivateApp } from "../../server/src/private-app.js";
import { createOperationsContext } from "../../server/src/operations.js";
import {
  seedClock,
  seedOperatorDatabase,
} from "../../server/test/operator-seed.fixture.js";

const fixture = "http://127.0.0.1:4174";
const privateTest = "http://127.0.0.1:4173";
const button = (page: Page, name: string) =>
  page.getByRole("button", { name, exact: true });
const more = (page: Page) => page.getByLabel("More issue actions");
const metadata = (page: Page) =>
  page.getByLabel("Selected occurrence metadata");
const expectResponsive = async (page: Page) =>
  expect(
    await page.evaluate(
      () => document.documentElement.scrollWidth <= innerWidth,
    ),
  ).toBe(true);

async function isolated(
  page: Page,
  delay?: Promise<void> | { afterResolve: () => Promise<void> },
  retryMode?: "accepted" | "lost",
) {
  const database = openDatabase(":memory:");
  const seed = seedOperatorDatabase(database, seedClock, "queue");
  const operations = createOperationsContext();
  const received: Buffer[] = [];
  const targetUrl = "https://receiver.test/api/code/webhooks/sentry";
  const secretRef = "SYNTHETIC_RECEIVER";
  const secrets = {
    references: () => [secretRef],
    resolve: () => "synthetic-in-memory-only",
  };
  const now = () => new Date(seedClock.getTime() + 1000);
  const outbox = new OutboxRepository(database);
  const dispatcher = new WebhookDispatcher({
    outbox,
    operations,
    now,
    http: {
      async send(request) {
        expect(request.targetUrl.href).toBe(targetUrl);
        received.push(request.body);
        return { statusCode: received.length === 1 ? 400 : 204 };
      },
    },
  });
  let original: { issueId: number; outboxId: number } | undefined;
  if (retryMode) {
    new ProjectRepository(database).setIngestKey({
      projectId: 1,
      environment: "isolated",
      publicKey: "test-only",
      allowedOrigins: [],
      forwardingMode: "disabled",
      forwardingSecretRef: null,
      webhookMode: "live",
      webhookTargetUrl: targetUrl,
      webhookSecretRef: secretRef,
      webhookSecrets: secrets,
      enabledAt: new Date(seedClock.getTime() - 1000).toISOString(),
    });
    const body = Buffer.from(
      JSON.stringify({ event: "isolated demonstration" }),
    );
    const created = new IssueRepository(database).recordOccurrence({
      projectId: 1,
      event: {
        ...seed.groups[0]!.events[0]!,
        id: "f".repeat(32),
        environment: "isolated",
      },
      fingerprint: fingerprintEvent({ fingerprint: ["test-receiver"] }),
      buildOutbox: () => ({
        deliveryId: "88888888-8888-4888-8888-888888888888",
        mode: "live",
        targetUrl,
        secretRef,
        body,
        signature: signWebhookBody(body, secrets.resolve()),
      }),
    });
    if (!created.outboxId) throw new Error("Expected synthetic outbox item");
    original = { issueId: created.issueId, outboxId: created.outboxId };
    expect((await dispatcher.dispatchDue()).deadLettered).toBe(1);
    expect(received).toHaveLength(1);
  }
  let tick = 0;
  const app = createPrivateApp({
    auth: { mode: "local" },
    database,
    operations,
    ...(retryMode ? { secrets } : {}),
    privateOrigin: new URL("https://operator.test"),
    organizationSlug: "demo",
    allowedHosts: [new URL(privateTest).host],
    allowedOrigins: [privateTest],
    publicIngestHosts: ["ingest.test"],
    now: () => new Date(seedClock.getTime() + ++tick),
  });
  await app.ready();
  const writes: { url: string; condition: string }[] = [];
  page.on("close", () => {
    void app.close().then(() => database.close());
  });
  await page
    .context()
    .route("**/auth/session", (route) =>
      route.fulfill({ json: { mode: "local" } }),
    );
  await page.context().route(
    (url) => url.pathname.startsWith("/api/"),
    async (route) => {
      const req = route.request();
      const url = new URL(req.url());
      const method = req.method();
      if (
        url.origin !== privateTest ||
        !["GET", "DELETE", "POST"].includes(method)
      )
        throw new Error("Unexpected test origin or method");
      const headers: Record<string, string> = { host: url.host };
      if (method !== "GET") {
        const sent = await req.allHeaders();
        expect(sent.origin).toBe(privateTest);
        expect(sent["content-type"]).toBe("application/json");
        expect(req.postData()).toBe("{}");
        headers.origin = sent.origin!;
        if (retryMode) {
          expect(url.pathname).toBe(
            "/api/webhook-deliveries/" + String(original!.outboxId) + "/retry",
          );
          expect(sent["if-match"]).toBeUndefined();
        } else {
          expect(sent["if-match"]).toMatch(/^"[A-Za-z0-9_-]{43}"$/);
          headers["if-match"] = sent["if-match"]!;
        }
        headers["content-type"] = sent["content-type"]!;
        writes.push({ url: url.pathname, condition: sent["if-match"] ?? "" });
        if (delay && !("afterResolve" in delay)) await delay;
      }
      const response = await app.inject({
        method: method as "GET" | "DELETE" | "POST",
        url: url.pathname + url.search,
        headers,
        ...(method !== "GET" ? { payload: req.postData()! } : {}),
      });
      if (
        delay &&
        "afterResolve" in delay &&
        url.pathname === "/api/issues/1/resolve"
      ) {
        expect(response.statusCode).toBe(200);
        await delay.afterResolve();
      }
      if (method !== "GET" && retryMode) {
        expect(response.statusCode).toBe(202);
        if (retryMode === "lost") return route.abort("connectionclosed");
      }
      await route.fulfill({
        status: response.statusCode,
        body: response.rawPayload,
        ...(response.headers["content-type"]
          ? { contentType: String(response.headers["content-type"]) }
          : {}),
      });
    },
  );
  return {
    seed,
    issues: new IssueRepository(database),
    writes,
    original,
    dispatcher,
    received,
    outbox,
    reopenElsewhere: () =>
      new IssueRepository(database).reopen(
        1,
        new Date(seedClock.getTime() + 5000).toISOString(),
      ),
    resolveElsewhere: () =>
      new IssueRepository(database).resolve(
        1,
        new Date(seedClock.getTime() + 5000).toISOString(),
      ),
  };
}

for (const source of ["fixture", "server"] as const) {
  const demo = source === "fixture";
  for (const [kind, slug, id, count] of [
    ["reopened", demo ? "intexuraos" : "shop-api", demo ? 41 : 1, 143],
    ["resolved", demo ? "intexuraos" : "done", demo ? 44 : 15, 7],
    ["final", demo ? "website" : "billing", demo ? 61 : 14, demo ? 17 : 1],
  ] as const) {
    test(
      "F04 " +
        source +
        " cancel then delete the " +
        kind +
        " issue, Back and current results",
      async ({ page }) => {
        const errors: string[] = [];
        page.on("pageerror", (e) => errors.push(e.message));
        if (demo)
          page.on("request", (req) => {
            if (new URL(req.url()).pathname.startsWith("/api/"))
              errors.push("fixture network request");
          });
        const server = demo ? null : await isolated(page);
        const address =
          (demo ? fixture : privateTest) +
          "/?project=" +
          slug +
          "&status=all" +
          (kind === "reopened"
            ? demo
              ? "&environment=production&release=2026.07.29-b"
              : "&environment=staging&level=error"
            : "");
        await page.goto(address);
        const link = page.locator('a[href*="issue=' + String(id) + '&"]');
        await link.click();
        await expect(metadata(page)).toBeVisible();
        if (kind === "reopened") {
          await expect(
            page.getByText("48 of 143 retained events match"),
          ).toBeVisible();
          await expect(
            page.getByText(/Resolve affects all 143 events/),
          ).toBeVisible();
          await button(page, "Resolve").click();
          await expect(
            page.getByText("Issue resolved.", { exact: true }),
          ).toBeVisible();
          await expect(button(page, "Reopen")).toBeHidden();
          await more(page).click();
          await button(page, "Reopen").click();
          await expect(
            page.getByText("Issue reopened.", { exact: true }),
          ).toBeVisible();
          await expect(button(page, "Resolve")).toBeEnabled();
        }
        await more(page).click();
        await button(page, "Delete permanently").click();
        const dialog = page.getByRole("dialog");
        await expect(dialog).toContainText(slug);
        await expect(dialog).toContainText(String(count) + " event");
        await expect(dialog).toContainText("cancels pending deliveries");
        if (kind === "reopened")
          await expect(dialog).toContainText(
            "95 events are outside the current filters.",
          );
        else await expect(dialog).not.toContainText("outside");
        await expect(button(page, "Cancel")).toBeFocused();
        await button(page, "Cancel").click();
        await expect(more(page)).toBeFocused();
        await expect(button(page, "Delete permanently")).toBeHidden();
        if (server)
          expect(
            server.writes.filter((w) => w.url.endsWith("/" + String(id))),
          ).toHaveLength(0);
        await more(page).click();
        await button(page, "Delete permanently").click();
        await dialog
          .getByRole("button", { name: /^Delete .* permanently$/ })
          .click();
        await expect(
          page.getByRole("heading", { name: "Issues", exact: true }),
        ).toBeFocused();
        await expect(link).toHaveCount(0);
        if (kind === "final" || (!demo && kind === "resolved"))
          await expect(
            page.getByRole("heading", { name: "No retained events" }),
          ).toBeVisible();
        else if (demo && kind === "reopened")
          await expect(
            page.getByRole("heading", {
              name: "No issues match these filters",
            }),
          ).toBeVisible();
        const remaining = demo
          ? kind === "resolved"
            ? 4
            : 0
          : kind === "reopened"
            ? 7
            : 0;
        await expect(page.locator("[data-issue-row]")).toHaveCount(remaining);
        await expect(
          page.getByText(
            new RegExp(
              "^" +
                String(remaining) +
                " loaded · " +
                String(remaining) +
                " visible",
            ),
          ),
        ).toBeVisible();
        await expect(
          page
            .getByRole("status")
            .filter({ hasText: "Issue deleted permanently." }),
        ).toHaveCount(1);
        if (server) {
          expect(server.writes.map((w) => w.url)).toEqual([
            ...(kind === "reopened"
              ? ["/api/issues/1/resolve", "/api/issues/1/reopen"]
              : []),
            "/api/issues/" + String(id),
          ]);
          expect(new Set(server.writes.map((w) => w.condition)).size).toBe(
            server.writes.length,
          );
        }
        await page.goBack();
        await expect(
          page.getByRole("heading", { name: "Issue no longer available" }),
        ).toBeFocused();
        await expect(metadata(page)).toHaveCount(0);
        await button(page, "Back to issues").click();
        await expect(
          page.getByRole("heading", { name: "Issues", exact: true }),
        ).toBeVisible();
        expect(errors).toEqual([]);
      },
    );
  }
}

for (const activation of ["double click", "delayed", "key repeat"]) {
  test(
    "F05 one resolve and one announcement on " + activation,
    async ({ page }) => {
      const delayed = Promise.withResolvers<void>();
      const { writes } = await isolated(
        page,
        activation === "delayed" ? delayed.promise : undefined,
      );
      await page.goto(privateTest + "/?project=shop-api&issue=1");
      const resolve = button(page, "Resolve");
      await expect(resolve).toBeEnabled();
      if (activation === "key repeat") {
        await resolve.focus();
        await page.keyboard.down("Enter");
        await page.keyboard.down("Enter");
        await page.keyboard.up("Enter");
      } else await resolve.dblclick();
      await expect.poll(() => writes.length).toBe(1);
      delayed.resolve();
      await expect(
        page.getByRole("status").filter({ hasText: "Issue resolved." }),
      ).toHaveCount(1);
      await expect(page.getByText("Resolved", { exact: true })).toBeVisible();
      await expect(button(page, "Reopen")).toBeHidden();
      expect(writes).toHaveLength(1);
      await more(page).click();
      await button(page, "Reopen").click();
      await expect(button(page, "Resolve")).toBeEnabled();
      expect(writes.map((w) => w.url)).toEqual([
        "/api/issues/1/resolve",
        "/api/issues/1/reopen",
      ]);
    },
  );
}
for (const width of [320, 390]) {
  test(
    "V10 More and Delete dismiss independently at " + String(width),
    async ({ page }) => {
      await page.setViewportSize({ width, height: 800 });
      await page.goto(fixture + "/?project=intexuraos&issue=41");
      await expect(metadata(page)).toBeVisible();
      await more(page).click();
      await button(page, "Delete permanently").click();
      await expect(button(page, "Cancel")).toBeFocused();
      await page.keyboard.press("Escape");
      await expect(page.getByRole("dialog")).toHaveCount(0);
      await expect(button(page, "Delete permanently")).toBeHidden();
      await expect(more(page)).toBeFocused();
      await more(page).click();
      await page.keyboard.press("Escape");
      await expect(more(page)).toBeFocused();
      await more(page).click();
      await page.getByRole("heading", { level: 1 }).click();
      await expect(button(page, "Delete permanently")).toBeHidden();
      await expect(
        page.getByRole("navigation", { name: "Breadcrumb" }),
      ).not.toHaveText(/\/$/);
      await expectResponsive(page);
    },
  );
}
test("a different operator resolving after confirmation causes a real stale reply and no replay", async ({
  page,
}) => {
  const held = Promise.withResolvers<void>();
  const server = await isolated(page, held.promise);
  await page.goto(privateTest + "/?project=shop-api&issue=1");
  await expect(button(page, "Resolve")).toBeEnabled();
  await more(page).click();
  await button(page, "Delete permanently").click();
  await button(page, "Delete 143 events permanently").click();
  await expect.poll(() => server.writes.length).toBe(1);
  const changed = page.waitForResponse(
    (response) => response.request().method() === "DELETE",
  );
  server.resolveElsewhere();
  held.resolve();
  expect((await changed).status()).toBe(412);
  await expect(page.getByText(/Issue changed/)).toBeVisible();
  await expect(page.getByText("Resolved", { exact: true })).toBeVisible();
  await expect(metadata(page)).toBeVisible();
  expect(server.writes).toHaveLength(1);
});

test("one retained event has singular counts and no outside warning when it matches", async ({
  page,
}) => {
  const server = await isolated(page);
  await page.goto("/?project=billing&environment=production");
  await expect(
    page.getByRole("img", { name: /^1 retained event in 24 intervals/ }),
  ).toHaveCount(1);
  await expect(page.locator(".queue-row .queue-count")).toHaveText(
    "1 retained event",
  );
  await page.getByRole("checkbox", { name: /^Select issue 14:/ }).check();
  await expect(
    page.getByText("Full group · 1 event", { exact: true }),
  ).toBeVisible();
  await button(page, "Delete 1 issue").click();
  const dialog = page.getByRole("dialog");
  await expect(dialog).toContainText("1 retained event");
  await expect(dialog).not.toContainText("outside");
  await button(page, "Cancel").click();
  await page.getByRole("link", { name: /^billing#14 ·/ }).click();
  await expect(
    page.getByText("1 retained event · 1 match", { exact: true }),
  ).toBeVisible();
  await expect(button(page, "Resolve")).toHaveAccessibleDescription(
    "Resolve affects the only event in this group.",
  );
  await more(page).click();
  await button(page, "Delete permanently").click();
  await expect(dialog).toContainText(
    "This removes 1 event, every facet, and delivery history.",
  );
  await expect(dialog).not.toContainText("outside");
  await page.keyboard.press("Escape");
  await expect(more(page)).toBeFocused();
  expect(server.writes).toHaveLength(0);
});

test("Reopen and Delete warn about events outside the filters only for affected groups", async ({
  page,
}) => {
  const server = await isolated(page);
  server.resolveElsewhere();
  const select = (id: number) =>
    page.getByRole("checkbox", {
      name: new RegExp("^Select issue " + String(id) + ":"),
    });
  const menu = page.getByLabel("More group actions");
  const warning = /outside the current filters/;
  // All 143 in resolved #1 match, but the time range excludes part of open #3.
  await page.goto(
    "/?project=shop-api&status=all&from=2026-07-30T11:57:38.000Z&to=2026-07-30T12:00:00.000Z",
  );
  await select(1).check();
  await select(3).check();
  await menu.click();
  const reopen = page.getByText(/1 already open will be skipped/);
  await expect(reopen).toBeVisible();
  await expect(reopen).not.toContainText(warning);
  await page.keyboard.press("Escape");
  await button(page, "Delete 2 issues").click();
  const dialog = page.getByRole("dialog");
  await expect(dialog).toContainText(warning);
  await button(page, "Cancel").click();

  await page.goto(
    "/?project=shop-api&status=all&environment=staging&release=rev-0",
  );
  await select(1).check();
  await menu.click();
  await expect(
    page.getByText(/95 events are outside the current filters/),
  ).toBeVisible();
  await page.keyboard.press("Escape");
  await button(page, "Delete 1 issue").click();
  await expect(dialog).toContainText(
    "95 events are outside the current filters.",
  );
  await button(page, "Cancel").click();
  expect(server.writes).toHaveLength(0);
});

test("a batch reopens only explicitly selected resolved groups from More", async ({
  page,
}) => {
  await page.goto(fixture + "/?project=intexuraos&status=all");
  const row = (id: number) =>
    page.getByRole("checkbox", {
      name: new RegExp("^Select issue " + String(id) + ":"),
    });
  await row(41).check();
  await row(44).check();
  await expect(page.getByText("Full groups · 150 events")).toBeVisible();
  await page.getByLabel("More group actions").click();
  await expect(page.getByText(/1 already open will be skipped/)).toBeVisible();
  await button(page, "Reopen 1 issue").click();
  await expect(
    page
      .getByRole("status")
      .filter({ hasText: "Reopen: 1 confirmed, 1 already open." }),
  ).toBeVisible();
  await expect(row(44)).not.toBeChecked();
  await row(44).check();
  await expect(button(page, "Resolve 1 issue")).toBeEnabled();
  await expect(page.getByLabel("More group actions")).toBeHidden();
});

test("detail archive is local, reversible and pruned when resolution is observed", async ({
  page,
}) => {
  const { writes } = await isolated(page);
  await page.goto(privateTest + "/?project=shop-api&issue=1");
  await expect(metadata(page)).toBeVisible();
  await more(page).click();
  await button(page, "Archive here").click();
  await expect(page.getByText(/Hidden on this browser/)).toBeVisible();
  await more(page).click();
  await button(page, "Unarchive").click();
  await expect(page.getByText(/Restored to Open/)).toBeVisible();
  await more(page).click();
  await button(page, "Archive here").click();
  expect(writes).toHaveLength(0);
  await button(page, "Resolve").click();
  await expect(page.getByText("Issue resolved.")).toBeVisible();
  await more(page).click();
  await button(page, "Reopen").click();
  await expect(button(page, "Resolve")).toBeEnabled();
  await more(page).click();
  await expect(button(page, "Archive here")).toBeVisible();
  expect(writes).toHaveLength(2);
});
test("mixed selection and skipped counts remain usable across toolbar transitions", async ({
  page,
}, info) => {
  await page.goto(fixture + "/?project=intexuraos&status=all");
  const row = (id: number) =>
    page.getByRole("checkbox", {
      name: new RegExp("^Select issue " + String(id) + ":"),
    });
  await row(41).check();
  await button(page, "Archive here").click();
  await expect(page.locator(".archive-note")).toBeVisible();
  await page.getByRole("checkbox", { name: /^Select displayed/ }).check();
  const actions = page.locator(".issue-selection-actions");
  for (const width of [
    320, 390, 759, 760, 761, 768, 805, 831, 832, 980, 1280, 1440,
  ]) {
    await page.setViewportSize({ width, height: 844 });
    await expect(actions).toContainText("5 issues selected");
    if ([320, 761, 1280].includes(width))
      await page.screenshot({
        path: info.outputPath("selection-" + String(width) + ".png"),
      });
    await expectResponsive(page);
    await expect(actions.getByText("1 issue already resolved")).toBeVisible();
    const overflow = page.getByLabel("More group actions");
    const archive = button(page, "Archive here");
    const primary = [
      button(page, "Resolve 4 issues"),
      button(page, "Delete 5 issues"),
      overflow,
      button(page, "Clear selection"),
    ];
    const clickable = async (action: typeof overflow) => {
      await expect(action).toBeInViewport();
      expect(
        await action.evaluate((el) => {
          const box = el.getBoundingClientRect();
          return (
            box.right <= innerWidth &&
            box.left >= 0 &&
            el.contains(
              document.elementFromPoint(
                box.x + box.width / 2,
                box.y + box.height / 2,
              ),
            )
          );
        }),
      ).toBe(true);
    };
    for (const action of primary) await clickable(action);
    const collapsed = !(await archive.isVisible());
    if (collapsed) await overflow.click();
    await clickable(archive);
    await clickable(button(page, "Unarchive"));
    if (collapsed) await page.keyboard.press("Escape");
    if (width > 760)
      expect(
        await actions.evaluate((el) => el.getBoundingClientRect().height),
      ).toBeLessThanOrEqual(40);
  }
});
test("batch Resolve discloses the whole group before acting on release matches", async ({
  page,
}) => {
  await page.goto(
    fixture +
      "/?project=intexuraos&environment=production&release=2026.07.29-b",
  );
  await page.getByRole("checkbox", { name: /^Select issue 41:/ }).check();
  await expect(page.locator(".selection-impact")).toContainText(
    "All 143 events · 48 match",
  );
  await expect(button(page, "Resolve 1 issue")).toBeEnabled();
});
for (const mode of ["accepted", "lost"] as const) {
  test(
    "only one deliberate redrive reaches the in-memory receiver with " +
      mode +
      " acknowledgement",
    async ({ page }) => {
      const pending = Promise.withResolvers<void>();
      const { original, writes, dispatcher, received, outbox } = await isolated(
        page,
        pending.promise,
        mode,
      );
      const { issueId, outboxId } = original!;
      await page.setViewportSize({
        width: mode === "lost" ? 320 : 1280,
        height: 800,
      });
      await page.goto(
        privateTest + "/?project=shop-api&issue=" + String(issueId),
      );
      await expect(metadata(page)).toBeVisible();
      await page.getByText("Delivery", { exact: true }).click();
      const trigger = button(page, "Retry delivery");
      await trigger.click();
      const dialog = page.getByRole("dialog", { name: "Retry delivery?" });
      await expect(dialog).toContainText("shop-api");
      await expect(dialog).toContainText("#" + String(issueId));
      await expect(dialog).toContainText("#" + String(outboxId));
      await expect(dialog).toContainText("external automation");
      await expect(button(page, "Cancel")).toBeFocused();
      await expectResponsive(page);
      await page.keyboard.press("Shift+Tab");
      await expect(button(page, "Queue retry")).toBeFocused();
      await page.keyboard.press("Escape");
      await expect(trigger).toBeFocused();
      expect(writes).toHaveLength(0);
      await trigger.click();
      await button(page, "Queue retry").dblclick();
      await expect.poll(() => writes.length).toBe(1);
      expect(writes[0]).toEqual({
        url: "/api/webhook-deliveries/" + String(outboxId) + "/retry",
        condition: "",
      });
      expect(received).toHaveLength(1);
      pending.resolve();
      await expect(
        page.getByRole("status").filter({
          hasText:
            mode === "lost"
              ? "Retry outcome unknown"
              : "Delivery retry queued.",
        }),
      ).toBeVisible();
      await expect(metadata(page)).toBeVisible();
      await page.getByText("Delivery", { exact: true }).click();
      await expect(trigger).toHaveCount(0);
      await expect(
        page.getByText("Retry pending", { exact: true }),
      ).toBeVisible();
      expect(outbox.listRedrives(outboxId)).toHaveLength(1);
      expect(received).toHaveLength(1);
      expect((await dispatcher.dispatchDue()).delivered).toBe(1);
      expect((await dispatcher.dispatchDue()).claimed).toBe(0);
      expect(received).toHaveLength(2);
      expect(received[1]!.equals(received[0]!)).toBe(true);
      expect(writes).toHaveLength(1);
    },
  );
}
test("demo retry persists across a review with no network request", async ({
  page,
}) => {
  const writes: string[] = [];
  page.on("request", (r) => {
    if (r.method() !== "GET" || new URL(r.url()).pathname.startsWith("/api/"))
      writes.push(r.method());
  });
  await page.goto(fixture + "/?project=intexuraos&issue=42");
  await expect(metadata(page)).toBeVisible();
  await page.getByText("Delivery", { exact: true }).click();
  await button(page, "Retry delivery").click();
  await button(page, "Queue retry").click();
  await expect(page.getByText("Delivery retry queued.")).toBeVisible();
  await expect(metadata(page)).toBeVisible();
  await page.getByText("Delivery", { exact: true }).click();
  await expect(page.getByText("Retry pending", { exact: true })).toBeVisible();
  await expect(button(page, "Retry delivery")).toHaveCount(0);
  expect(writes).toEqual([]);
});
for (const route of ["list", "detail"]) {
  test(
    "a stale resolved " + route + " keeps a second tab's post-reopen archive",
    async ({ page, context }) => {
      const { writes } = await isolated(page);
      const base = privateTest + "/?project=shop-api";
      const other = await context.newPage();
      await page.goto(base + "&issue=1");
      await button(page, "Resolve").click();
      await expect(page.getByText("Issue resolved.")).toBeVisible();
      await other.goto(base + (route === "list" ? "&status=all" : "&issue=1"));
      if (route === "list")
        await expect(other.locator('[data-issue-row="1"]')).toContainText(
          "Resolved",
        );
      else await expect(metadata(other)).toBeVisible();
      await more(page).click();
      await button(page, "Reopen").click();
      await expect(button(page, "Resolve")).toBeEnabled();
      await other.evaluate(() => {
        window.addEventListener(
          "storage",
          () => {
            document.body.dataset.received = "true";
          },
          { once: true },
        );
      });
      await more(page).click();
      await button(page, "Archive here").click();
      await expect(other.locator("body")).toHaveAttribute(
        "data-received",
        "true",
      );
      await page.goto(base + "&status=archived");
      await expect(page.locator('[data-issue-row="1"]')).toBeVisible();
      await button(page, "Open").click();
      await expect(page.locator(".archive-note")).toBeVisible();
      await expect(page.locator('[data-issue-row="1"]')).toHaveCount(0);
      expect(writes.map((write) => write.url)).toEqual([
        "/api/issues/1/resolve",
        "/api/issues/1/reopen",
      ]);
    },
  );
}
test("a queued Resolve expires a second tab's archive before a same-generation manual reopen", async ({
  page,
  context,
}) => {
  const held = Promise.withResolvers<void>();
  const server = await isolated(page, held.promise);
  const other = await context.newPage();
  const path = privateTest + "/?project=shop-api&status=unresolved";
  await Promise.all([page.goto(path), other.goto(path)]);
  const target = (tab: Page) =>
    tab.getByRole("checkbox", { name: /^Select issue 1:/ });
  await target(page).check();
  await button(page, "Resolve 1 issue").click();
  await expect.poll(() => server.writes.length).toBe(1);
  await target(other).check();
  await button(other, "Archive here").click();
  await expect(target(page)).toHaveCount(0);
  held.resolve();
  await expect(page.getByText("Resolve: 1 confirmed.")).toBeVisible();
  await expect(target(other)).toBeVisible();
  expect(server.reopenElsewhere()?.status).toBe("unresolved");
  await page.reload();
  await expect(target(page)).toBeVisible();
  await expect(target(page)).not.toBeChecked();
  expect(server.writes.map((write) => write.url)).toEqual([
    "/api/issues/1/resolve",
  ]);
});

for (const route of ["list", "detail"]) {
  for (const history of [
    "without a previous marker",
    "with a previous marker",
    "with only the addition notification",
  ]) {
    const prior = history !== "without a previous marker";
    const additionOnly = history === "with only the addition notification";
    test(
      "a late Resolve keeps a new archive after Reopen from " +
        route +
        " " +
        history,
      async ({ page, context }) => {
        const committed = Promise.withResolvers<void>();
        const reply = Promise.withResolvers<void>();
        const { writes } = await isolated(page, {
          afterResolve: () => {
            committed.resolve();
            return reply.promise;
          },
        });
        const base = privateTest + "/?project=shop-api";
        const target = (tab: Page) =>
          tab.getByRole("checkbox", { name: /^Select issue 1:/ });
        if (additionOnly) {
          // Model a lost removal in the initiator tab. The other tab still
          // performs both edits against the same browser storage.
          await page.addInitScript(() => {
            window.addEventListener("storage", (event) => {
              if (event.key !== "sentrybox.v1.live") return;
              const count = (raw: string | null) =>
                (JSON.parse(raw ?? "{}") as { archive?: string[] }).archive
                  ?.length ?? 0;
              const before = count(event.oldValue);
              const after = count(event.newValue);
              if (before === 1 && after === 0) {
                event.stopImmediatePropagation();
                document.documentElement.dataset.archiveSignal = "removed";
              }
              if (
                before === 0 &&
                after === 1 &&
                document.documentElement.dataset.archiveSignal === "removed"
              )
                document.documentElement.dataset.archiveSignal = "added";
            });
          });
        }
        await page.goto(base + "&status=all");
        if (prior) {
          await target(page).check();
          await button(page, "Archive here").click();
          await expect(target(page)).not.toBeChecked();
        }
        if (route === "list") {
          await target(page).check();
          await button(page, "Resolve 1 issue").click();
        } else {
          await page.goto(base + "&issue=1");
          await button(page, "Resolve").click();
        }
        await committed.promise;
        const other = await context.newPage();
        const observer = await context.newPage();
        await other.goto(base + "&issue=1");
        await expect(
          other.getByText("Resolved", { exact: true }),
        ).toBeVisible();
        await more(other).click();
        await button(other, "Reopen").click();
        await expect(button(other, "Resolve")).toBeEnabled();
        await more(other).click();
        await button(other, "Archive here").click();
        await observer.goto(base + "&status=archived");
        await expect(target(observer)).toBeVisible();

        if (additionOnly)
          await expect(page.locator("html")).toHaveAttribute(
            "data-archive-signal",
            "added",
          );
        reply.resolve();
        if (route === "list") {
          await expect(page.getByText("Resolve: 1 confirmed.")).toBeVisible();
          await expect(page.locator('[data-issue-row="1"]')).toContainText(
            "Archived here",
          );
        } else await expect(button(page, "Resolve")).toBeEnabled();
        await observer.reload();
        await expect(observer.locator("[data-issue-row]")).toHaveCount(1);
        await expect(target(observer)).toBeVisible();
        await button(observer, "Open").click();
        await expect(observer.locator("[data-issue-row]")).toHaveCount(12);
        await expect(target(observer)).toHaveCount(0);
        expect(writes.map((write) => write.url)).toEqual([
          "/api/issues/1/resolve",
          "/api/issues/1/reopen",
        ]);
      },
    );
  }
}

test("resolving a staging issue leaves the same error in production open", async ({
  page,
}) => {
  const { seed, issues, writes } = await isolated(page);
  const staging = seed.groups[0]!;
  const production = issues.recordOccurrence({
    projectId: 1,
    event: {
      ...staging.events[0]!,
      id: "e".repeat(32),
      environment: "production",
    },
    fingerprint: staging.fingerprint,
    buildOutbox: () => ({
      deliveryId: "77777777-7777-4777-8777-777777777777",
      mode: "disabled",
      targetUrl: null,
      secretRef: null,
      signature: null,
      body: Buffer.from("{}"),
    }),
  });
  const row = (id: number) =>
    page.locator('a[href*="issue=' + String(id) + '&"]');
  await page.goto("/?project=shop-api&environment=staging");
  await expect(row(staging.id)).toBeVisible();
  await expect(row(production.issueId)).toHaveCount(0);
  await row(staging.id).click();
  await expect(metadata(page)).toContainText("staging");
  await button(page, "Resolve").click();
  await expect(
    page.getByText("Issue resolved.", { exact: true }),
  ).toBeVisible();
  expect(writes.map((w) => w.url)).toEqual([
    "/api/issues/" + String(staging.id) + "/resolve",
  ]);
  await page.goto(
    "/?project=shop-api&environment=production&status=unresolved",
  );
  await row(production.issueId).click();
  await expect(metadata(page)).toContainText("production");
  await expect(button(page, "Resolve")).toBeEnabled();
  await expect(
    page.getByText("1 retained event · 1 match", { exact: true }),
  ).toBeVisible();
});
