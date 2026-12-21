import {
  expect,
  test,
  type Page,
  type Request,
  type Route,
} from "@playwright/test";

test.use({ trace: "off", screenshot: "off", video: "off" });

const occurredAt = "2026-07-29T11:58:00.000Z";
const listIssue = {
  id: 41,
  project: { id: "1", slug: "intexuraos-backend", name: "IntexuraOS backend" },
  title: "TypeError: Cannot read properties of undefined",
  status: "unresolved",
  generation: 1,
  count: 143,
  occurrenceCount: 143,
  matchingCount: 18,
  matchingEventId: "event-sdk-id",
  firstSeen: "2026-07-29T08:00:00.000Z",
  lastSeen: occurredAt,
  lastReceivedAt: "2026-07-29T11:58:01.000Z",
  highestLevel: "error",
  resolvedAt: null,
  createdAt: "2026-07-29T08:00:01.000Z",
  updatedAt: "2026-07-29T11:58:01.000Z",
};
const facets = {
  project: [
    {
      value: "intexuraos-backend",
      queryValue: "intexuraos-backend",
      label: "IntexuraOS backend",
      count: 143,
    },
  ],
  release: [
    { value: null, queryValue: "~v1:n", label: "Unknown version", count: 2 },
    {
      value: "2026.07.29-a",
      queryValue: "~v1:s:MjAyNi4wNy4yOS1h",
      label: "2026.07.29-a",
      count: 141,
    },
  ],
  environment: [
    { value: "prod", queryValue: "prod", label: "prod", count: 120 },
  ],
  service: [
    {
      value: "whatsapp-service",
      queryValue: "~v1:s:d2hhdHNhcHAtc2VydmljZQ",
      label: "whatsapp-service",
      count: 143,
    },
  ],
  level: [{ value: "error", queryValue: "error", label: "error", count: 143 }],
  status: [
    {
      value: "unresolved",
      queryValue: "unresolved",
      label: "unresolved",
      count: 143,
    },
    {
      value: "resolved",
      queryValue: "resolved",
      label: "resolved",
      count: 1,
    },
  ],
};
const eventSummary = {
  id: "event-sdk-id",
  rowId: 501,
  issueId: 41,
  projectId: 1,
  projectSlug: "intexuraos-backend",
  issueGeneration: 1,
  environment: "prod",
  release: null,
  service: "whatsapp-service",
  level: "error",
  platform: "node",
  title: listIssue.title,
  message: "Cannot read value",
  exceptionType: "TypeError",
  culprit: "handleMessage",
  occurredAt,
  receivedAt: "2026-07-29T11:58:01.000Z",
  requestId: "request-42",
  traceId: null,
  taskId: null,
  truncated: false,
};
const issueDetail = {
  ...listIssue,
  count: 2,
  occurrenceCount: 2,
  matchingCount: undefined,
  facets: {
    environment: [
      {
        value: "prod",
        queryValue: "prod",
        label: "prod",
        count: 2,
        lastSeen: occurredAt,
      },
    ],
    release: [
      {
        value: null,
        queryValue: "~v1:n",
        label: "Unknown version",
        count: 1,
        lastSeen: occurredAt,
      },
    ],
    service: [
      {
        value: "whatsapp-service",
        queryValue: "~v1:s:d2hhdHNhcHAtc2VydmljZQ",
        label: "whatsapp-service",
        count: 2,
        lastSeen: occurredAt,
      },
    ],
    level: [
      {
        value: "error",
        queryValue: "error",
        label: "error",
        count: 2,
        lastSeen: occurredAt,
      },
    ],
  },
  deliveries: [
    {
      id: 77,
      deliveryId: "11111111-1111-4111-8111-111111111111",
      generation: 1,
      cause: "created",
      state: "dead_letter",
      attempts: 1,
      nextAttempt: null,
      lastError: "Code Agent returned 403",
      createdAt: "2026-07-29T08:00:01.000Z",
      deliveredAt: null,
      redrives: [],
    },
  ],
};
const eventDetail = {
  ...eventSummary,
  id: 501,
  eventId: "event-sdk-id",
  logLocator: {
    confidence: "exact_identifier",
    query:
      '{environment="prod",service="whatsapp-service"} |~ "(^|[|[:space:]])requestId=request-42([|[:space:]]|$)|\\"requestId\\":\\"request-42\\""',
    grafanaUrl: "https://grafana.example/explore?query=request-42",
    from: "2026-07-29T11:56:00.000Z",
    to: "2026-07-29T12:00:00.000Z",
    criteria: {
      environment: "prod",
      service: "whatsapp-service",
      identifier: { kind: "requestId", value: "request-42" },
      message: null,
    },
    explanation:
      "Searches the event time window using the requestId correlation identifier.",
  },
  normalized: {
    id: "event-sdk-id",
    occurredAt,
    receivedAt: "2026-07-29T11:58:01.000Z",
    level: "error",
    title: listIssue.title,
    message: "Cannot read value",
    exception: {
      type: "TypeError",
      value: "Cannot read properties of undefined",
      mechanism: { handled: true },
      frames: [
        {
          filename: "node_modules/fastify/lib/handleRequest.js",
          function: "handleRequest",
          lineno: 100,
          in_app: false,
        },
        {
          filename: "apps/whatsapp/src/handle-message.ts",
          function: "handleMessage",
          lineno: 42,
          in_app: true,
        },
      ],
      discardedValues: 0,
    },
    breadcrumbs: [
      {
        timestamp: "2026-07-29T11:57:58.000Z",
        category: "request",
        message: "POST /messages",
        level: "info",
      },
    ],
    tags: { region: "home-dev" },
    release: null,
    environment: "prod",
    serverName: "whatsapp-service",
    platform: "node",
    logger: "whatsapp",
    requestId: "request-42",
    traceId: null,
    taskId: null,
    payload: {
      contexts: { runtime: { name: "node", version: "22.13.0" } },
      extras: { operation: "deliver message", authorization: "[REDACTED]" },
      correlations: { requestId: "request-42" },
    },
    payloadBytes: 2048,
    truncated: false,
    truncationReasons: [],
  },
};

async function json(route: Route, body: unknown, status = 200): Promise<void> {
  const url = new URL(route.request().url());
  if (status === 200 && url.pathname === "/api/operator/issues") {
    const response = body as {
      items: (typeof listIssue)[];
      nextCursor: string | null;
      facets: typeof facets;
    };
    const { service, environment, release, exceptionType, culprit } =
      eventSummary;
    const asOf = url.searchParams.get("asOf") ?? occurredAt;
    body = {
      ...response,
      v: 1,
      serverTime: occurredAt,
      asOf,
      chartFrom: listIssue.firstSeen,
      chartTo: asOf,
      from: null,
      to: null,
      revision: "actors-v1",
      facets: url.searchParams.has("cursor") ? null : response.facets,
      items: response.items.map((row) => ({
        ...row,
        validator: '"' + "a".repeat(43) + '"',
        matchingLevel: row.highestLevel,
        firstMatchingAt: row.firstSeen,
        lastMatchingAt: row.lastSeen,
        source: {
          service,
          environment,
          release,
          exceptionType,
          culprit,
          title: row.title,
        },
        bins: [...Array<number>(23).fill(0), row.matchingCount],
      })),
    };
  }
  await route.fulfill({
    status,
    contentType: "application/json",
    body: JSON.stringify(body),
  });
}

function eventHistory(url: URL, items = [eventSummary]) {
  const first = items[0]!;
  return {
    v: 1,
    mode: "matching",
    asOf: url.searchParams.get("asOf") ?? occurredAt,
    validator: '"' + "a".repeat(43) + '"',
    retainedCount: issueDetail.occurrenceCount,
    matchingCount: items.length,
    selectedId: first.id,
    latestId: first.id,
    firstId: items.at(-1)!.id,
    olderId: items[1]?.id ?? null,
    newerId: null,
    membership: "matching",
    olderCursor: null,
    newerCursor: null,
    items,
  };
}

async function installPrivateApi(
  page: Page,
  handle?: (route: Route, url: URL) => boolean | Promise<boolean>,
): Promise<void> {
  let status = "unresolved";
  let queued = false;
  const receipt = {
    id: 88,
    deliveryId: "22222222-2222-4222-8222-222222222222",
    originalOutboxId: 77,
    state: "pending",
    attempts: 0,
    requestedAt: "2026-07-29T12:00:00.000Z",
    attemptedAt: null,
    lastError: null,
  };
  await page.route("**/auth/session", (route) =>
    route.fulfill({ json: { mode: "local" } }),
  );
  await page.route(
    (url) => url.pathname.startsWith("/api/"),
    async (route) => {
      const request = route.request();
      const url = new URL(request.url());
      const path = url.pathname;
      if (await handle?.(route, url)) return;
      if (path === "/api/system/status") {
        return json(route, {
          status: "ok",
          storage: {
            physicalBytes: 1_932_735_283,
            budgetBytes: 5_368_709_120,
          },
          ingest: { accepting: true },
          outbox: { deadLetter: 1 },
        });
      }
      if (path === "/api/projects") {
        return json(route, {
          items: [{ ...listIssue.project, enabled: true }],
          canCreate: false,
        });
      }
      if (path === "/api/operator/project-counts") {
        return json(route, {
          v: 1,
          counts: { [listIssue.project.slug]: status === "unresolved" ? 1 : 0 },
        });
      }
      if (path === "/api/facets") return json(route, facets);
      if (path === "/api/operator/issues" && request.method() === "GET") {
        return json(route, {
          items: [{ ...listIssue, status }],
          nextCursor: null,
          facets,
        });
      }
      if (path === "/api/operator/issues/41/history") {
        return json(route, eventHistory(url));
      }
      if (
        path === "/api/issues/41/events/by-id" &&
        url.searchParams.get("eventId") === eventDetail.eventId
      ) {
        return json(route, eventDetail);
      }
      if (path === "/api/events/501") return json(route, eventDetail);
      if (path === "/api/issues/41/resolve") {
        await expectJsonMutation(request);
        status = "resolved";
        return json(route, {
          ...issueDetail,
          status,
          resolvedAt: status === "resolved" ? occurredAt : null,
        });
      }
      if (path === "/api/issues/41/reopen") {
        await expectJsonMutation(request);
        status = "unresolved";
        return json(route, {
          ...issueDetail,
          status,
          resolvedAt: status === "resolved" ? occurredAt : null,
        });
      }
      if (path === "/api/webhook-deliveries/77/retry") {
        await expectJsonMutation(request);
        expect(request.headers()["if-match"]).toBeUndefined();
        expect(queued).toBe(false);
        queued = true;
        return json(route, receipt, 202);
      }
      if (path === "/api/issues/41" && request.method() === "DELETE") {
        await expectPrivateRequest(request);
        expect(request.headers()["content-type"]).toBe("application/json");
        expect(request.postData()).toBe("{}");
        return route.fulfill({ status: 204 });
      }
      if (path === "/api/issues/41") {
        const issue = {
          ...issueDetail,
          deliveries: issueDetail.deliveries.map((item) => ({
            ...item,
            redrives: queued ? [receipt] : [],
          })),
          status,
          resolvedAt: status === "resolved" ? occurredAt : null,
        };
        return json(
          route,
          url.searchParams.get("view") === "operator"
            ? { issue, groupValidator: eventHistory(url).validator }
            : issue,
        );
      }
      return json(
        route,
        { error: { code: "not_found", message: "Not found" } },
        404,
      );
    },
  );
}

async function expectPrivateRequest(request: Request): Promise<void> {
  const headers = await request.allHeaders();
  expect(new URL(request.url()).host).toBe("127.0.0.1:4173");
  expect(headers["origin"]).toBe("http://127.0.0.1:4173");
}

async function expectJsonMutation(request: Request): Promise<void> {
  await expectPrivateRequest(request);
  expect(request.headers()["content-type"]).toBe("application/json");
  expect(request.postData()).toBe("{}");
}

async function expectNoDocumentOverflow(page: Page): Promise<void> {
  expect(
    await page.evaluate(
      () => document.documentElement.scrollWidth <= window.innerWidth,
    ),
  ).toBe(true);
}

async function expectReadableContrast(
  page: Page,
  selector: string,
): Promise<void> {
  const ratio = await page
    .locator(selector)
    .first()
    .evaluate((element) => {
      const parse = (value: string): readonly number[] =>
        value
          .match(/\d+(?:\.\d+)?/gu)
          ?.slice(0, 3)
          .map(Number) ?? [];
      const luminance = (rgb: readonly number[]): number => {
        const channels = rgb.map((value) => {
          const normalized = (value ?? 0) / 255;
          return normalized <= 0.04045
            ? normalized / 12.92
            : ((normalized + 0.055) / 1.055) ** 2.4;
        });
        return (
          0.2126 * (channels[0] ?? 0) +
          0.7152 * (channels[1] ?? 0) +
          0.0722 * (channels[2] ?? 0)
        );
      };
      const style = getComputedStyle(element);
      const foreground = luminance(parse(style.color));
      const background = luminance([255, 255, 255]);
      return (background + 0.05) / (foreground + 0.05);
    });
  expect(ratio).toBeGreaterThanOrEqual(4.5);
}

test("one project shortcut per entry stays selected across the compact breakpoint", async ({
  page,
}) => {
  await page.setViewportSize({ width: 761, height: 850 });
  await installPrivateApi(page);
  const route = "/?project=intexuraos-backend&status=unresolved";
  await page.goto(route);
  const projects = page.getByRole("navigation", { name: "Projects" });
  const active = projects.getByText(listIssue.project.name, { exact: true });
  const link = projects.getByRole("button", { name: listIssue.project.name });
  await expect(link).toHaveAttribute("aria-current", "page");
  await expect(active).toHaveCount(1);

  await page.setViewportSize({ width: 760, height: 850 });
  const select = projects.getByRole("combobox", { name: "Active project" });
  await expect(select).toHaveValue(listIssue.project.slug);
  await expect(active).toHaveCount(1);

  await page.setViewportSize({ width: 1366, height: 850 });
  await expect(link).toHaveAttribute("aria-current", "page");
  await expect(active).toHaveCount(1);
  await expect(page).toHaveURL(route);
});

test("desktop operator scopes by project, filters, sorts, and inspects evidence", async ({
  page,
}) => {
  await page.setViewportSize({ width: 1440, height: 1000 });
  await installPrivateApi(page);
  await page.goto("/?project=intexuraos-backend&status=unresolved");

  await expect(page.getByRole("table", { name: "Issues" })).toBeVisible();
  await expect(page.getByText(/^1 issue$/)).toBeVisible();
  await expect(page.getByText("1 failed deliveries")).toBeVisible();
  await expect(
    page.getByRole("button", { name: "IntexuraOS backend" }),
  ).toHaveAttribute("aria-current", "page");
  await expectReadableContrast(page, ".issue-title");
  await page.getByRole("button", { name: "Filters" }).click();
  const filters = page.getByRole("dialog", { name: "Filters" });
  await filters.getByRole("checkbox", { name: /Unknown version/ }).check();
  await filters.getByRole("checkbox", { name: /prod/ }).check();
  await filters.getByRole("checkbox", { name: /whatsapp-service/ }).check();
  await filters.getByRole("checkbox", { name: /error/ }).check();
  await filters.getByRole("button", { name: "Show issues" }).click();
  await page
    .getByRole("searchbox", { name: "Search issues" })
    .fill("undefined");
  await page
    .getByRole("combobox", { name: "Sort issues" })
    .selectOption("events-desc");
  await expect(page).toHaveURL(/project=intexuraos-backend/);
  await expect(page).toHaveURL(/query=undefined/);
  await expect(page).toHaveURL(/sort=events-desc/);

  await page.getByRole("link", { name: listIssue.title }).click();
  await expect(page).toHaveURL(/issue=41&event=event-sdk-id/);
  await expect(
    page.getByRole("complementary", { name: "Occurrences" }),
  ).toBeVisible();
  await expect(
    page.getByRole("heading", { name: "TypeError", exact: true }),
  ).toBeVisible();
  await expect(
    page.getByRole("heading", { name: "Matching logs" }),
  ).toBeVisible();
  await page.getByText("Delivery", { exact: true }).click();
  await expect(page.getByText("Code Agent returned 403")).toBeVisible();
  await page.getByRole("button", { name: "Retry delivery" }).click();
  const retry = page.getByRole("dialog", { name: "Retry delivery?" });
  await expect(retry.getByRole("button", { name: "Cancel" })).toBeFocused();
  await expect(page.getByText("Delivery retry queued.")).toHaveCount(0);
  await retry.getByRole("button", { name: "Queue retry" }).click();
  await expect(page.getByText("Delivery retry queued.")).toBeVisible();
  await page.getByText("Delivery", { exact: true }).click();
  await expect(page.getByText("Retry pending", { exact: true })).toBeVisible();
  await expect(
    page.getByRole("button", { name: "Retry delivery" }),
  ).toHaveCount(0);
  await page.getByRole("button", { name: "Resolve" }).click();
  await expect(page.getByText("Issue resolved.")).toBeVisible();
  await page.getByLabel("More issue actions").click();
  await page.getByRole("button", { name: "Reopen" }).click();
  await expect(page.getByText("Issue reopened.")).toBeVisible();
  await expectNoDocumentOverflow(page);
});

test("webhook event permalink opens the exact retained occurrence", async ({
  page,
}) => {
  await installPrivateApi(page);
  await page.goto("/organizations/intexuraos/issues/41/events/event-sdk-id/");

  await expect(
    page.getByRole("heading", { name: "TypeError", exact: true }),
  ).toBeVisible();
  await expect(page.getByLabel("Selected occurrence metadata")).toContainText(
    eventSummary.id,
  );
  await expect(page.getByRole("button", { name: "Resolve" })).toBeDisabled();
  await page.getByRole("button", { name: "Work in this project" }).click();
  await expect(page).toHaveURL(
    /project=intexuraos-backend.*event=event-sdk-id/,
  );
  await expect(page.getByRole("button", { name: "Resolve" })).toBeEnabled();
  await page.getByLabel("More issue actions").click();
  await page.getByRole("button", { name: "Delete permanently" }).click();
  await page
    .getByRole("dialog", { name: "Delete issue permanently?" })
    .getByRole("button", { name: "Delete 2 events permanently" })
    .click();
  await expect(page).toHaveURL(
    "http://127.0.0.1:4173/?project=intexuraos-backend&status=unresolved",
  );
});

test("390px mobile uses an accessible filter sheet and article cards without page overflow", async ({
  page,
}) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await page.emulateMedia({ reducedMotion: "reduce" });
  await installPrivateApi(page);
  await page.goto("/?project=intexuraos-backend&status=unresolved");

  await expect(page.getByRole("table", { name: "Issues" })).toBeHidden();
  await expect(
    page.getByRole("article", { name: listIssue.title }),
  ).toBeVisible();
  await expect(
    page.getByRole("combobox", { name: "Active project" }),
  ).toHaveValue("intexuraos-backend");
  await page.getByRole("button", { name: "Filters" }).click();
  const sheet = page.getByRole("dialog", { name: "Filters" });
  await expect(sheet).toBeVisible();
  await expect(sheet.getByRole("checkbox", { name: /prod/ })).toBeVisible();
  await sheet.getByRole("checkbox", { name: /prod/ }).check();
  await sheet.getByRole("button", { name: "Show issues" }).click();
  await expect(sheet).toBeHidden();
  await expect(page).toHaveURL(/environment=prod/);
  await expectNoDocumentOverflow(page);

  await page.getByRole("link", { name: listIssue.title }).click();
  await expect(page.getByRole("button", { name: "Resolve" })).toBeVisible();
  await page.getByLabel("More issue actions").click();
  await page.getByRole("button", { name: "Delete permanently" }).click();
  const dialog = page.getByRole("dialog", {
    name: "Delete issue permanently?",
  });
  await expect(dialog.getByText(/This removes 2 events/)).toBeVisible();
  await dialog.getByRole("button", { name: "Cancel" }).press("Enter");
  await expect(dialog).toBeHidden();
  await expectNoDocumentOverflow(page);
});

for (const staleStatus of [200, 503]) {
  test(`a late project page with status ${String(staleStatus)} leaves the current page and request alone`, async ({
    page,
  }) => {
    const oldPage = Promise.withResolvers<void>();
    const currentPage = Promise.withResolvers<void>();
    const staleHandled = Promise.withResolvers<void>();
    const billing = {
      ...listIssue,
      id: 51,
      title: "Invoice export failed",
      project: { id: "2", slug: "billing", name: "Billing Portal" },
    };
    const billingNext = { ...billing, id: 52, title: "Provider rate limit" };
    const oldEntry = { ...listIssue, id: 42, title: "Delayed stale row" };
    const catalog = {
      ...facets,
      project: [
        ...facets.project,
        {
          value: "billing",
          queryValue: "billing",
          label: "Billing Portal",
          count: 2,
        },
      ],
    };
    const cursors: string[] = [];
    await installPrivateApi(page, async (route, url) => {
      if (url.pathname === "/api/projects") {
        await json(route, {
          items: [
            { ...listIssue.project, enabled: true },
            { ...billing.project, enabled: true },
          ],
          canCreate: false,
        });
        return true;
      }
      if (url.pathname === "/api/operator/project-counts") {
        await json(route, {
          v: 1,
          counts: { [listIssue.project.slug]: 2, billing: 2 },
        });
        return true;
      }
      if (url.pathname === "/api/facets") {
        await json(route, catalog);
        return true;
      }
      if (url.pathname !== "/api/operator/issues") return false;
      const cursor = url.searchParams.get("cursor");
      if (cursor !== null) cursors.push(cursor);
      if (url.searchParams.get("project") === "billing") {
        if (cursor === "billing-next") await currentPage.promise;
        await json(route, {
          items: [cursor === null ? billing : billingNext],
          nextCursor: cursor === null ? "billing-next" : null,
          facets: catalog,
        });
      } else {
        if (cursor === "old-next") await oldPage.promise;
        await json(
          route,
          {
            items: [cursor === null ? listIssue : oldEntry],
            nextCursor: cursor === null ? "old-next" : "stale-cursor",
            facets,
          },
          cursor === null ? 200 : staleStatus,
        );
        if (cursor === "old-next") staleHandled.resolve();
      }
      return true;
    });
    await page.goto("/?project=intexuraos-backend&status=unresolved");
    const oldRequest = page.waitForRequest((request) =>
      request.url().includes("cursor=old-next"),
    );
    await page.getByRole("button", { name: "Load more" }).click();
    await oldRequest;
    await page.getByRole("button", { name: "Billing Portal" }).click();
    await expect(page.getByRole("link", { name: billing.title })).toBeVisible();
    await expect(
      page.getByText(/^1 of 1 loaded · More available$/),
    ).toBeVisible();
    const currentRequest = page.waitForRequest((request) =>
      request.url().includes("cursor=billing-next"),
    );
    await page.getByRole("button", { name: "Load more" }).click();
    await currentRequest;
    // A cancelled fetch need not emit a response event in the browser.
    oldPage.resolve();
    await staleHandled.promise;
    await page.evaluate(
      () =>
        new Promise<void>((resolve) =>
          requestAnimationFrame(() => requestAnimationFrame(() => resolve())),
        ),
    );
    await expect(page.getByRole("button", { name: "Loading…" })).toBeDisabled();
    await expect(
      page.getByText(/^1 of 1 loaded · More available$/),
    ).toBeVisible();
    await expect(page.getByRole("link", { name: oldEntry.title })).toHaveCount(
      0,
    );
    await expect(page.getByRole("alert")).toHaveCount(0);
    currentPage.resolve();
    await expect(
      page.getByRole("link", { name: billingNext.title }),
    ).toBeVisible();
    await expect(page.getByText(/^2 issues$/)).toBeVisible();
    await expect(page.getByRole("button", { name: "Load more" })).toHaveCount(
      0,
    );
    expect(cursors).toEqual(["old-next", "billing-next"]);
  });
}

for (const width of [1440, 390]) {
  for (const status of [204, 503]) {
    test(`delete focus stays in the pending dialog at ${String(width)}px and restores after status ${String(status)}`, async ({
      page,
    }) => {
      const deletion = Promise.withResolvers<void>();
      await page.setViewportSize({ width, height: 844 });
      await installPrivateApi(page, async (route, url) => {
        if (url.pathname === "/api/operator/issues/41/history") {
          const older = [1].map((index) => ({
            ...eventSummary,
            id: `event-${String(index)}`,
            rowId: 501 - index,
            occurredAt: `2026-07-29T11:5${String(8 - index)}:00.000Z`,
          }));
          await json(route, eventHistory(url, [eventSummary, ...older]));
          return true;
        }
        if (
          url.pathname !== "/api/issues/41" ||
          route.request().method() !== "DELETE"
        )
          return false;
        await deletion.promise;
        if (status === 204) await route.fulfill({ status });
        else
          await json(route, { error: { message: "Deletion failed" } }, status);
        return true;
      });
      await page.goto("/?project=intexuraos-backend&status=unresolved");
      const row = page.getByRole("link", { name: listIssue.title });
      await row.focus();
      await page.keyboard.press("Enter");
      await expect(
        page.getByRole("heading", { name: listIssue.title }),
      ).toBeFocused();
      const rail = page.getByRole("complementary", { name: "Occurrences" });
      await rail.getByRole("button", { name: "History", exact: true }).click();
      for (const minute of ["58", "57"]) {
        const occurrence = page.getByRole("option", {
          name: new RegExp(`11:${minute}:00 UTC`),
        });
        await occurrence.scrollIntoViewIfNeeded();
        await expect(occurrence.locator(".time-exact")).toBeInViewport();
      }
      await page.keyboard.press("Escape");
      await page.getByLabel("More issue actions").click();
      const trigger = page.getByRole("button", { name: "Delete permanently" });
      await trigger.focus();
      await page.keyboard.press("Enter");
      const dialog = page.getByRole("dialog", {
        name: "Delete issue permanently?",
      });
      const cancel = dialog.getByRole("button", { name: "Cancel" });
      const confirm = dialog.getByRole("button", {
        name: /Delete \d events permanently/,
      });
      await expect(cancel).toBeFocused();
      await page.keyboard.press("Shift+Tab");
      await expect(confirm).toBeFocused();
      await page.keyboard.press("Tab");
      await expect(cancel).toBeFocused();
      await page.keyboard.press("Shift+Tab");
      await page.keyboard.press("Enter");
      await expect(
        dialog.getByRole("button", { name: "Deleting…" }),
      ).toBeDisabled();
      for (const key of ["Tab", "Shift+Tab", "Escape"]) {
        await page.keyboard.press(key);
        await expect(dialog).toBeFocused();
      }
      deletion.resolve();
      await expect(dialog).toBeHidden();
      if (status === 204) {
        await expect(
          page.getByRole("heading", { name: "Issues" }),
        ).toBeFocused();
      } else {
        await expect(page.getByText(/Outcome not confirmed/i)).toBeVisible();
        await expect(page.getByLabel("More issue actions")).toBeFocused();
      }
      await expectNoDocumentOverflow(page);
    });
  }
}

test("reports only acknowledged deletes when one issue is missing and a response is lost", async ({
  page,
}) => {
  const issues = [41, 42, 43, 44].map((id) => ({
    ...listIssue,
    id,
    title: `Synthetic batch issue ${String(id)}`,
  }));
  const committed = new Set<number>();
  const writes: number[] = [];
  let readCount = 0;
  let refreshUnavailable = true;
  await installPrivateApi(page, async (route, url) => {
    if (route.request().method() === "DELETE") {
      const match = /^\/api\/issues\/(\d+)$/.exec(url.pathname);
      if (match === null) return false;
      const id = Number(match[1]);
      writes.push(id);
      await expectJsonMutation(route.request());
      committed.add(id);
      if (id === 41) await route.fulfill({ status: 204 });
      else if (id === 42)
        await json(
          route,
          { error: { code: "not_found", message: "Issue not found" } },
          404,
        );
      else await route.abort("connectionreset");
      return true;
    }
    if (url.pathname !== "/api/operator/issues") return false;
    readCount += 1;
    if (committed.size > 0 && refreshUnavailable) {
      await json(route, { error: { code: "temporarily_unavailable" } }, 503);
    } else {
      await json(route, {
        items: issues.filter(({ id }) => !committed.has(id)),
        nextCursor: null,
        facets,
      });
    }
    return true;
  });

  await page.goto("/?project=intexuraos-backend&status=all");
  for (const id of [41, 42, 43])
    await page
      .getByRole("checkbox", {
        name: new RegExp(`^Select issue ${String(id)}:`),
      })
      .check();
  await page.getByRole("button", { name: "Delete 3 issues" }).click();
  await page
    .getByRole("button", { name: "Delete 3 issues permanently" })
    .click();
  await expect(
    page
      .getByRole("status")
      .filter({ hasText: "Delete: 1 confirmed, 1 not found, 1 unconfirmed." }),
  ).toBeFocused();
  await page.getByText("Issues needing attention (2)").click();
  await expect(
    page.getByText(/Synthetic batch issue 42 #42: Issue no longer available/),
  ).toBeVisible();
  await expect(
    page.getByText(/Synthetic batch issue 43 #43: Outcome not confirmed/),
  ).toBeVisible();
  await expect(
    page.getByRole("checkbox", { name: /^Select issue 43:/ }),
  ).toBeDisabled();
  refreshUnavailable = false;
  await page.getByRole("button", { name: "Retry refresh" }).click();
  await expect(
    page.getByRole("link", { name: "Synthetic batch issue 43" }),
  ).toHaveCount(0);
  await expect(
    page.getByRole("link", { name: "Synthetic batch issue 44" }),
  ).toBeVisible();
  expect(writes.toSorted()).toEqual([41, 42, 43]);
  expect(readCount).toBe(3);
});

test("keeps batch controls reachable when selecting a distant mobile row and returns keyboard focus on Clear", async ({
  page,
}) => {
  await page.setViewportSize({ width: 390, height: 844 });
  const issues = Array.from({ length: 30 }, (_, index) => {
    const id = index + 100;
    return { ...listIssue, id, title: `Synthetic mobile issue ${String(id)}` };
  });
  await installPrivateApi(page, async (route, url) => {
    if (url.pathname !== "/api/operator/issues") return false;
    const secondPage = url.searchParams.has("cursor");
    await json(route, {
      items: secondPage ? issues.slice(25) : issues.slice(0, 25),
      nextCursor: secondPage ? null : "synthetic-next",
      facets,
    });
    return true;
  });
  await page.goto("/?project=intexuraos-backend&status=all");
  await page.getByRole("button", { name: "Load more" }).click();
  const last = page.getByRole("checkbox", { name: /^Select issue 129:/ });
  await last.check();
  await expect(page.getByText("1 issue selected")).toBeInViewport();
  await expect(
    page.getByRole("button", { name: "Resolve 1 issue" }),
  ).toBeInViewport();
  await expect(
    page.getByRole("button", { name: "Delete 1 issue" }),
  ).toBeInViewport();
  const clear = page.getByRole("button", { name: "Clear selection" });
  await clear.focus();
  await page.keyboard.press("Enter");
  const master = page.getByRole("checkbox", {
    name: "Select displayed issues (30)",
  });
  await expect(master).toBeFocused();
  await expect(master).not.toBeChecked();
  await expect(last).not.toBeChecked();
  await expectNoDocumentOverflow(page);
});
test("a bounded project picker preserves a cancelled draft, a saved set and a deliberate narrowing", async ({
  page,
}) => {
  const base = "http://127.0.0.1:4174";
  await page.goto(base + "/?project=intexuraos&status=resolved");
  const trigger = page.getByRole("button", { name: "Choose projects" });
  const picker = page.getByRole("dialog", { name: "Choose projects" });
  await trigger.click();
  await expect(picker.getByText("0", { exact: true })).toBeVisible();
  await picker
    .getByRole("button", { name: "Favourite Billing Portal" })
    .click();
  await picker.getByRole("checkbox", { name: "Billing Portal" }).check();
  await page.keyboard.press("Escape");
  await expect(trigger).toBeFocused();
  await expect(page).toHaveURL(/status=resolved/);
  await trigger.click();
  await expect(
    picker.getByRole("checkbox", { name: "Billing Portal" }),
  ).not.toBeChecked();
  await expect(
    picker.getByRole("button", { name: "Favourite Billing Portal" }),
  ).toHaveAttribute("aria-pressed", "true");
  await picker.getByRole("checkbox", { name: "Billing Portal" }).check();
  await picker.getByRole("button", { name: "Apply" }).click();
  await expect(page).toHaveURL(
    /scope=set&project=intexuraos&project=billing-portal&status=unresolved/,
  );
  await expect(
    page.getByRole("link", { name: /Invoice export/ }),
  ).toBeVisible();
  await expect(
    page.getByRole("checkbox", { name: /Select issue/ }),
  ).toHaveCount(0);
  await page.goto(base + "/");
  await expect(page).toHaveURL(/scope=set/);
  await page.getByRole("link", { name: /Invoice export/ }).click();
  await page.getByRole("button", { name: "Work in this project" }).click();
  await expect(page.getByRole("button", { name: "Resolve" })).toBeEnabled();
  await page
    .getByRole("navigation", { name: "Breadcrumb" })
    .getByText("Issues")
    .click();
  await expect(page).toHaveURL(/scope=set/);
  await page.setViewportSize({ width: 390, height: 844 });
  await trigger.click();
  const input = picker.getByRole("searchbox");
  await input.fill("portal");
  await page.setViewportSize({ width: 844, height: 390 });
  await expect(input).toBeFocused();
  await expect(
    picker.getByRole("checkbox", { name: "Billing Portal" }),
  ).toBeVisible();
  await expectNoDocumentOverflow(page);
});

test.describe("Google session lifecycle", () => {
  test("a trusted interaction sends activity once and sign-out clears both private consoles", async ({
    page,
    context,
  }) => {
    const csrf = "c".repeat(43);
    const second = await context.newPage();
    const writes: string[] = [];
    await context.route("**/login", (route) =>
      route.fulfill({ contentType: "text/html", body: "<h1>Signed out</h1>" }),
    );
    await context.route("**/auth/{activity,logout}", async (route) => {
      const request = route.request();
      expect(request.method()).toBe("POST");
      expect(request.headers()["x-csrf-token"]).toBe(csrf);
      writes.push(new URL(request.url()).pathname);
      await route.fulfill({ status: 204 });
    });
    for (const tab of [page, second]) {
      await installPrivateApi(tab);
      await tab.route("**/auth/session", (route) =>
        route.fulfill({ json: { mode: "google", csrf } }),
      );
      await tab.goto("/?project=intexuraos-backend&status=unresolved");
      await expect(
        tab.getByRole("navigation", { name: "Projects" }),
      ).toBeVisible();
    }
    expect(writes).toEqual([]);
    await second.getByRole("button", { name: "Collapse navigation" }).click();
    await expect.poll(() => writes).toEqual(["/auth/activity"]);
    await second.getByRole("button", { name: "Account menu" }).click();
    await second.getByRole("button", { name: "Log out", exact: true }).click();
    for (const tab of [page, second]) {
      await expect(
        tab.getByRole("heading", { name: "Signed out" }),
      ).toBeVisible();
      await expect(
        tab.getByRole("navigation", { name: "Projects" }),
      ).toHaveCount(0);
    }
    expect(writes).toEqual(["/auth/activity", "/auth/logout"]);
  });
});
