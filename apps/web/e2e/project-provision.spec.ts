import { expect, test, type BrowserContext } from "@playwright/test";
import { createFixtureApi } from "../src/api/fixture-api.js";

// Synthetic inputs stay out of any browser trace or screenshots, even on failure.
test.use({ trace: "off", screenshot: "off", video: "off" });

// Playwright can also attach an accessibility snapshot on a test failure.
test.afterEach(async ({ page }) => {
  if (!page.isClosed()) await page.goto("about:blank");
});

const original = {
  id: "1",
  slug: "current",
  name: "Current project",
  enabled: true,
};
const created = {
  id: "2",
  slug: "empty-project",
  name: "Empty project",
  enabled: true,
};
const syntheticBearer = "f".repeat(64);
const result = {
  project: created,
  ingest: {
    environment: "staging",
    url: "https://ingest.example.test/api/2/envelope/",
    dsn: `https://${"a".repeat(32)}@ingest.example.test/2`,
  },
};
const facets = {
  project: [],
  release: [],
  environment: [],
  service: [],
  level: [],
  status: [],
};

async function installApi(context: BrowserContext) {
  const state = {
    items: [original],
    canCreate: true,
    loseNextResponse: false,
    ingest: "waiting" as "waiting" | "received" | "unknown" | "failed",
    checks: [] as string[],
    holdReceipt: undefined as Promise<void> | undefined,
    holdNextCatalogue: (() => undefined) as () => Promise<void> | undefined,
    posts: [] as string[],
    reads: 0,
  };
  await context.route("**/auth/session", (route) =>
    route.fulfill({ json: { mode: "local" } }),
  );
  await context.route(
    (url) => url.pathname.startsWith("/api/"),
    async (route) => {
      const request = route.request();
      const path = new URL(request.url()).pathname;
      if (path === "/api/projects" && request.method() === "GET") {
        state.reads++;
        const snapshot = {
          items: [...state.items],
          canCreate: state.canCreate,
        };
        const waiting = state.holdNextCatalogue();
        if (waiting !== undefined) await waiting;
        await route.fulfill({ json: snapshot });
      } else if (path === "/api/projects" && request.method() === "POST") {
        const id = request.headers()["idempotency-key"] ?? "";
        const body: unknown = request.postDataJSON();
        if (
          !state.canCreate ||
          request.headers().origin !== new URL(request.url()).origin ||
          request.headers().authorization !== `Bearer ${syntheticBearer}` ||
          !/^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/u.test(
            id,
          ) ||
          JSON.stringify(body) !==
            JSON.stringify({ slug: created.slug, name: created.name })
        ) {
          await route.fulfill({ status: 403, json: {} });
          return;
        }
        state.posts.push(id);
        if (!state.items.some(({ id: itemId }) => itemId === created.id)) {
          state.items = [...state.items, created];
        }
        if (state.holdReceipt) await state.holdReceipt;
        if (state.loseNextResponse) {
          state.loseNextResponse = false;
          await route.abort("failed");
        } else {
          await route.fulfill({
            status: state.posts.length === 1 ? 201 : 200,
            json: result,
          });
        }
      } else if (path === "/api/operator/project-counts") {
        await route.fulfill({
          json: {
            v: 1,
            counts: Object.fromEntries(
              state.items.map(({ slug }) => [slug, 0]),
            ),
          },
        });
      } else if (path.endsWith("/ingest-state")) {
        state.checks.push(path);
        if (path !== `/api/operator/projects/${created.id}/ingest-state`) {
          await route.fulfill({ json: { v: 1, state: "received" } });
        } else if (state.ingest === "failed") {
          await route.fulfill({ status: 503, json: {} });
        } else {
          await route.fulfill({ json: { v: 1, state: state.ingest } });
        }
      } else if (path === "/api/operator/issues") {
        const now = "2026-07-30T12:00:00.000Z";
        await route.fulfill({
          json: {
            v: 1,
            items: [],
            nextCursor: null,
            facets,
            serverTime: now,
            asOf: now,
            chartFrom: now,
            chartTo: now,
            from: null,
            to: null,
            revision: "empty",
          },
        });
      } else if (path === "/api/system/status") {
        await route.fulfill({
          json: {
            status: "ok",
            storage: { physicalBytes: 0, budgetBytes: 10 },
            ingest: { accepting: true },
            outbox: { deadLetter: 0 },
          },
        });
      } else {
        await route.fulfill({ status: 404, json: {} });
      }
    },
  );
  return state;
}

const existingQuery = "/?project=current&status=resolved";

for (const canCreate of [true, false]) {
  test(`T11.1 empty catalogue, creation ${canCreate ? "enabled" : "disabled"}`, async ({
    page,
    context,
  }) => {
    const state = await installApi(context);
    state.items = [];
    state.canCreate = canCreate;
    await page.goto("/");
    const create = page.getByRole("button", {
      name: "Create project",
      exact: true,
    });
    await expect(create).toHaveCount(canCreate ? 1 : 0);
    await expect(
      page.getByRole("heading", {
        name: canCreate
          ? "Connect your first application"
          : "No projects available",
      }),
    ).toBeVisible();
    await expect(page.getByRole("button", { name: "New project" })).toHaveCount(
      0,
    );
    await expect(page.getByLabel("Provisioning token")).toHaveCount(0);
    if (!canCreate) {
      await expect(page.getByText(/installation operator/)).toBeVisible();
      state.items = [original];
      await page.getByRole("button", { name: "Refresh projects" }).click();
      await expect(page.getByRole("heading", { name: "Issues" })).toBeVisible();
      expect(state.posts).toHaveLength(0);
      return;
    }
    await page.getByRole("button", { name: "View integration guide" }).click();
    await expect(page.getByText(/process.env.SENTRY_DSN/)).toBeVisible();
    await expect(page.getByLabel("Provisioning token")).toHaveCount(0);
    await create.click();
    const dialog = page.getByRole("dialog", { name: "New project" });
    await expect(dialog.getByLabel("Project name")).toBeFocused();
    state.canCreate = false;
    await expect(dialog).toHaveCount(0);
    await expect(create).toHaveCount(0);
    expect(state.posts).toHaveLength(0);
  });
}

test("T11.1 revoking creation while preparing a retry record sends no POST and saves no draft", async ({
  page,
  context,
}) => {
  const state = await installApi(context);
  let posts = 0;
  // Include rejected requests, which the fixture excludes from state.posts.
  page.on("request", (request) => {
    if (
      request.method() === "POST" &&
      new URL(request.url()).pathname === "/api/projects"
    )
      posts++;
  });
  await page.goto(existingQuery);
  await page.getByRole("button", { name: "New project" }).click();
  const dialog = page.getByRole("dialog", { name: "New project" });
  await dialog.getByLabel("Project name").fill(created.name);
  await dialog.getByLabel("Project slug").fill(created.slug);
  await dialog.getByLabel("Provisioning token").fill(syntheticBearer);
  await page.evaluate(() => {
    const digest = crypto.subtle.digest.bind(crypto.subtle);
    crypto.subtle.digest = async (...args) => {
      const result = await digest(...args);
      await new Promise<void>((resume) => {
        window.addEventListener("resume-digest", () => resume(), {
          once: true,
        });
        document.documentElement.dataset.preparing = "true";
      });
      return result;
    };
  });
  await dialog.getByRole("button", { name: "Create project" }).click();
  await expect(page.locator("html")).toHaveAttribute("data-preparing", "true");
  state.canCreate = false;
  await expect(page.locator(".new-project-button")).toHaveCount(0);
  await page.evaluate(() => window.dispatchEvent(new Event("resume-digest")));
  await expect(dialog).toHaveCount(0);
  expect(posts).toBe(0);
  expect(
    await page.evaluate(() =>
      Object.keys(sessionStorage).some((key) =>
        key.startsWith("sentrybox.project-create.v1."),
      ),
    ),
  ).toBe(false);
});

for (const timing of ["before", "after"]) {
  test(`T11.3 keeps the one-time receipt when disabled ${timing} the response`, async ({
    context,
    page,
  }) => {
    const state = await installApi(context);
    const release = Promise.withResolvers<void>();
    if (timing === "before") state.holdReceipt = release.promise;
    await page.goto(existingQuery);
    await page.getByRole("button", { name: "New project" }).click();
    const dialog = page.getByRole("dialog", { name: "New project" });
    await dialog.getByLabel("Project name").fill(created.name);
    await dialog.getByLabel("Project slug").fill(created.slug);
    await dialog.getByLabel("Provisioning token").fill(syntheticBearer);
    await dialog.getByRole("button", { name: "Create project" }).click();
    const copy = dialog.getByRole("button", { name: "Copy DSN" });
    try {
      await expect.poll(() => state.posts.length).toBe(1);
      if (timing === "after") await expect(copy).toBeVisible();
      state.canCreate = false;
      await expect(page.locator(".new-project-button")).toHaveCount(0);
    } finally {
      release.resolve();
    }
    await expect(copy).toBeVisible();
    await dialog.getByRole("button", { name: "Done" }).click();
    await expect(page.getByRole("button", { name: "New project" })).toHaveCount(
      0,
    );
    await expect(page.getByTestId("project-dsn")).toHaveCount(0);
  });
}
test("shows a zero-event creation immediately and ignores a pre-commit catalogue response", async ({
  context,
  page,
}) => {
  const state = await installApi(context);
  await page.goto(existingQuery);
  const rail = page.getByRole("navigation", { name: "Projects" });
  await expect(rail.getByRole("button", { name: original.name })).toBeVisible();
  const newProject = rail.getByRole("button", { name: "New project" });
  await expect(newProject).toBeVisible();

  let release = (): void => undefined;
  const stale = new Promise<void>((resolve) => {
    release = resolve;
  });
  let held = false;
  state.holdNextCatalogue = () => {
    if (held) return undefined;
    held = true;
    return stale;
  };
  await expect.poll(() => held).toBe(true);
  try {
    await newProject.click();
    const dialog = page.getByRole("dialog", { name: "New project" });
    await dialog.getByLabel("Project name").fill(created.name);
    await dialog.getByLabel("Project slug").fill(created.slug);
    await dialog.getByLabel("Provisioning token").fill(syntheticBearer);
    await dialog.getByRole("button", { name: "Create project" }).click();
    await expect(dialog.getByText("Staging project created")).toBeVisible();
    await expect(
      dialog.getByRole("button", { name: "Copy DSN" }),
    ).toBeVisible();
    expect(
      (await dialog.getByTestId("project-dsn").textContent()) ===
        result.ingest.dsn,
    ).toBe(true);
    await expect(
      page.locator(".project-navigation .project-link").getByText(created.name),
    ).toBeAttached();
    release();
    await dialog.getByRole("button", { name: "Done" }).click();
    await expect(newProject).toBeFocused();
    await expect(
      rail.getByRole("button", { name: created.name }),
    ).toBeVisible();
    await expect(page).toHaveURL(
      new RegExp(`/\\?project=current&status=resolved$`, "u"),
    );
    expect(await page.getByTestId("project-dsn").count()).toBe(0);
  } finally {
    release();
  }
});

test("an already-open tab observes a separately committed empty project within two seconds", async ({
  context,
  page,
}) => {
  const state = await installApi(context);
  await page.goto(existingQuery);
  const rail = page.getByRole("navigation", { name: "Projects" });
  await expect(rail.getByRole("button", { name: original.name })).toBeVisible();
  const other = await context.newPage();
  await other.goto("/");
  await expect(
    other.getByRole("navigation", { name: "Projects" }),
  ).toBeVisible();
  expect(await page.evaluate(() => document.visibilityState)).toBe("visible");
  await expect(other).toHaveURL(/\?scope=all&status=unresolved$/);
  const otherUrlBeforeCommit = other.url();
  const committed = await other.evaluate(
    async ({ slug, name, bearer }) => {
      const response = await fetch("/api/projects", {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Authorization: `Bearer ${bearer}`,
          "Idempotency-Key": crypto.randomUUID(),
        },
        body: JSON.stringify({ slug, name }),
      });
      return response.status;
    },
    { slug: created.slug, name: created.name, bearer: syntheticBearer },
  );
  expect(committed).toBe(201);
  await expect(rail.getByRole("button", { name: created.name })).toBeVisible({
    timeout: 2_000,
  });
  await expect(page).toHaveURL(
    new RegExp(`/\\?project=current&status=resolved$`, "u"),
  );
  await expect(other).toHaveURL(otherUrlBeforeCommit);
  expect(new URL(other.url()).searchParams.get("scope")).toBe("all");
  expect(new URL(other.url()).searchParams.has("project")).toBe(false);
  expect(state.posts).toHaveLength(1);
});

test("reuses the exact attempt after uncertain delivery and never stores the token or DSN", async ({
  context,
  page,
}) => {
  const state = await installApi(context);
  state.loseNextResponse = true;
  await page.goto(existingQuery);
  const create = async () => {
    await page.getByRole("button", { name: "New project" }).click();
    const dialog = page.getByRole("dialog", { name: "New project" });
    await dialog.getByLabel("Project name").fill(` ${created.name} `);
    await dialog.getByLabel("Project slug").fill(created.slug);
    await dialog.getByLabel("Provisioning token").fill(syntheticBearer);
    await dialog.getByRole("button", { name: "Create project" }).click();
    return dialog;
  };
  const first = await create();
  await expect(first.getByRole("alert")).toContainText("same project details");
  await expect(first.getByRole("alert")).toBeFocused();
  await page.reload();
  const second = await create();
  await expect(second.getByText("Staging project created")).toBeVisible();
  expect(state.posts).toHaveLength(2);
  expect(state.posts[0] === state.posts[1]).toBe(true);
  const noSecret = await page.evaluate(
    ({ bearer, dsn, name }) => {
      return [
        JSON.stringify(localStorage),
        JSON.stringify(sessionStorage),
      ].every(
        (text) =>
          !text.includes(bearer) && !text.includes(dsn) && !text.includes(name),
      );
    },
    { bearer: syntheticBearer, dsn: result.ingest.dsn, name: created.name },
  );
  expect(noSecret).toBe(true);
});

test("mobile create is discoverable, restores keyboard focus, and disappears when disabled", async ({
  context,
  page,
}) => {
  await page.setViewportSize({ width: 390, height: 844 });
  const state = await installApi(context);
  await page.goto(existingQuery);
  const trigger = page.getByRole("button", { name: "New project" });
  await expect(
    page.getByRole("combobox", { name: "Active project" }),
  ).toBeVisible();
  await trigger.click();
  const dialog = page.getByRole("dialog", { name: "New project" });
  await expect(dialog.getByLabel("Project name")).toBeFocused();
  const fits = await dialog.evaluate((node) => {
    const box = node.getBoundingClientRect();
    return (
      box.x >= 0 &&
      box.right <= innerWidth &&
      node.scrollWidth <= node.clientWidth
    );
  });
  expect(fits).toBe(true);
  await page.keyboard.press("Shift+Tab");
  await expect(
    dialog.getByRole("button", { name: "Close new project" }),
  ).toBeFocused();
  await page.keyboard.press("Escape");
  await expect(dialog).toHaveCount(0);
  await expect(trigger).toBeFocused();
  await trigger.click();
  state.canCreate = false;
  await expect(trigger).toHaveCount(0, { timeout: 2_000 });
  await expect(dialog).toHaveCount(0);
  expect(state.posts).toHaveLength(0);
});

test.describe("touch project form", () => {
  test.use({ hasTouch: true, viewport: { width: 896, height: 510 } });
  test("validation, fields and cancellation stay reachable above the phone breakpoint", async ({
    context,
    page,
  }) => {
    const state = await installApi(context);
    await page.goto(existingQuery);
    const trigger = page.getByRole("button", { name: "New project" });
    await trigger.tap();
    const dialog = page.getByRole("dialog", { name: "New project" });
    await dialog.getByRole("button", { name: "Create project" }).tap();
    const name = dialog.getByLabel("Project name");
    await expect(name).toBeFocused();
    await expect(name).toHaveAttribute("aria-invalid", "true");
    const fields = dialog.locator("button, input");
    await expect(fields).toHaveCount(6);
    for (const target of await fields.all()) {
      const reachable = await target.evaluate((el) => {
        el.scrollIntoView({ block: "center", behavior: "instant" });
        const { x, y, width, height } = el.getBoundingClientRect();
        return (
          width >= 44 &&
          height >= 44 &&
          [-20, 0, 20].every((dy) =>
            el.contains(
              document.elementFromPoint(x + width / 2, y + height / 2 + dy),
            ),
          )
        );
      });
      expect(reachable).toBe(true);
    }
    await dialog.getByRole("button", { name: "Cancel" }).tap();
    await expect(trigger).toBeFocused();
    expect(state.posts).toHaveLength(0);
  });
});

test("does not dispatch if the local retry receipt cannot be stored", async ({
  context,
  page,
}) => {
  const state = await installApi(context);
  await page.addInitScript(() => {
    const save = Storage.prototype.setItem;
    Storage.prototype.setItem = function (key, value) {
      if (key.startsWith("sentrybox.project-create.v1."))
        throw new Error("synthetic storage unavailable");
      save.call(this, key, value);
    };
  });
  await page.goto(existingQuery);
  await page.getByRole("button", { name: "New project" }).click();
  const dialog = page.getByRole("dialog", { name: "New project" });
  await dialog.getByLabel("Project name").fill(created.name);
  await dialog.getByLabel("Project slug").fill(created.slug);
  await dialog.getByLabel("Provisioning token").fill(syntheticBearer);
  await dialog.getByRole("button", { name: "Create project" }).click();
  await expect(dialog.getByRole("alert")).toContainText("Nothing was sent");
  expect(state.posts).toHaveLength(0);
});

test("clears the receipt on a document navigation that may use the back-forward cache", async ({
  context,
  page,
}) => {
  await installApi(context);
  await page.goto(existingQuery);
  await page.getByRole("button", { name: "New project" }).click();
  const dialog = page.getByRole("dialog", { name: "New project" });
  await dialog.getByLabel("Project name").fill(created.name);
  await dialog.getByLabel("Project slug").fill(created.slug);
  await dialog.getByLabel("Provisioning token").fill(syntheticBearer);
  await dialog.getByRole("button", { name: "Create project" }).click();
  await expect(dialog.getByText("Staging project created")).toBeVisible();
  // The same DOM event fires synchronously before a real document is cached.
  const scrubbed = await page.evaluate(() => {
    window.dispatchEvent(
      new PageTransitionEvent("pagehide", { persisted: true }),
    );
    return document.querySelector(".project-dialog") === null;
  });
  expect(scrubbed).toBe(true);
});

test("returns keyboard focus to the dialog after a denied create", async ({
  context,
  page,
}) => {
  const state = await installApi(context);
  await page.goto(existingQuery);
  const newProject = page.getByRole("button", { name: "New project" });
  await newProject.focus();
  await page.keyboard.press("Enter");
  const dialog = page.getByRole("dialog", { name: "New project" });
  await dialog.getByLabel("Project name").fill(created.name);
  await dialog.getByLabel("Project slug").fill(created.slug);
  const token = dialog.getByLabel("Provisioning token");
  await token.fill("e".repeat(64));
  await page.keyboard.press("Tab"); // Cancel.
  await page.keyboard.press("Tab"); // Create.
  await expect(
    dialog.getByRole("button", { name: "Create project" }),
  ).toBeFocused();
  await page.keyboard.press("Enter");
  const error = dialog.getByRole("alert");
  await expect(error).toContainText("Project creation is not permitted");
  await expect(error).toBeFocused();
  expect((await token.inputValue()) === "").toBe(true);
  await page.keyboard.press("Shift+Tab");
  await expect(token).toBeFocused();
  expect(state.posts).toHaveLength(0);
});
test("shows Unicode and slug limits before submission and focuses the first problem through rotation", async ({
  context,
  page,
}) => {
  const state = await installApi(context);
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto(existingQuery);
  await page.getByRole("button", { name: "New project" }).click();
  const form = page.getByRole("dialog", { name: "New project" });
  const name = form.getByLabel("Project name"),
    slug = form.getByLabel("Project slug");
  await name.fill(" " + "𐐀".repeat(101) + " ");
  await slug.fill("Bad_slug");
  await expect(name).toHaveAttribute("aria-invalid", "true");
  await expect(form.getByText(/101 of 100/)).toBeVisible();
  await expect(slug).toHaveAttribute("aria-invalid", "true");
  await form.getByRole("button", { name: "Create project" }).click();
  await expect(name).toBeFocused();
  await page.setViewportSize({ width: 844, height: 390 });
  await expect(name).toBeFocused();
  await expect(name).toBeInViewport();
  await name.fill("  " + "Z\u0307".repeat(100) + " ");
  await expect(form.getByText(/100 of 100/)).toBeVisible();
  await expect(name).toHaveAttribute("aria-invalid", "false");
  await form.getByRole("button", { name: "Create project" }).click();
  await expect(slug).toBeFocused();
  await slug.fill("a".repeat(64));
  await expect(slug).toHaveAttribute("aria-invalid", "true");
  await slug.fill("shop-api");
  await form.getByRole("button", { name: "Create project" }).click();
  await expect(form.getByLabel("Provisioning token")).toBeFocused();
  await expect(form.getByLabel("Provisioning token")).toHaveAttribute(
    "type",
    "password",
  );
  await expect(
    form.getByText("Enter a valid provisioning token."),
  ).toBeVisible();
  await form.getByRole("button", { name: "Cancel" }).click();
  expect(state.posts).toHaveLength(0);
});
test("keeps the public fields on conflict and does not send a second request while pending", async ({
  context,
  page,
}) => {
  const state = await installApi(context);
  const release = Promise.withResolvers<void>();
  let attempts = 0;
  await page.route("**/api/projects", async (route) => {
    if (route.request().method() !== "POST") {
      await route.fallback();
      return;
    }
    attempts++;
    await release.promise;
    await route.fulfill({ status: 409, json: {} });
  });
  await page.goto(existingQuery);
  await page.getByRole("button", { name: "New project" }).click();
  const form = page.getByRole("dialog", { name: "New project" });
  const name = form.getByLabel("Project name"),
    slug = form.getByLabel("Project slug"),
    token = form.getByLabel("Provisioning token");
  await name.fill(created.name);
  await slug.fill(created.slug);
  await token.fill(syntheticBearer);
  const button = form.getByRole("button", { name: "Create project" });
  try {
    await button.click();
    await expect(button).toBeDisabled();
    await page.keyboard.press("Enter");
    await expect.poll(() => attempts).toBe(1);
  } finally {
    release.resolve();
  }
  await expect(form.getByRole("alert")).toContainText("already in use");
  await expect(name).toHaveValue(created.name);
  await expect(slug).toHaveValue(created.slug);
  expect((await token.inputValue()) === "").toBe(true);
  expect(attempts).toBe(1);
  expect(state.posts).toHaveLength(0);
});
test("T11.3 refreshes project counts once on first receipt while another scope is open", async ({
  context,
  page,
}) => {
  const state = await installApi(context);
  const fixture = await createFixtureApi().operatorIssues(
    new URLSearchParams("project=intexuraos&status=unresolved"),
    new AbortController().signal,
  );
  let countReads = 0;
  await page.route("**/api/operator/project-counts", async (route) => {
    countReads++;
    const counts = Object.fromEntries(
      state.items.map(({ slug }) => [
        slug,
        slug === original.slug ? 2 : Number(state.ingest === "received"),
      ]),
    );
    await route.fulfill({ json: { v: 1, counts } });
  });
  await page.route("**/api/operator/issues?project=empty-project&**", (route) =>
    route.fulfill({
      json: {
        ...fixture,
        items: [{ ...fixture.items[0], project: created }],
      },
    }),
  );
  await page.goto(existingQuery);
  const all = page.locator(".all-projects .project-count");
  const badge = page.locator(
    '.project-link[title$=" · empty-project"] .project-count',
  );
  await expect(all).toHaveText("2");
  await page.getByRole("button", { name: "New project" }).click();
  const form = page.getByRole("dialog", { name: "New project" });
  await form.getByLabel("Project name").fill(created.name);
  await form.getByLabel("Project slug").fill(created.slug);
  await form.getByLabel("Provisioning token").fill(syntheticBearer);
  await form.getByRole("button", { name: "Create project" }).click();
  await expect(form.getByText("Waiting for your first event")).toBeVisible();
  await expect(badge).toHaveText("0");
  const baseline = countReads;
  state.ingest = "received";
  await form.getByRole("button", { name: "Check again" }).click();
  await expect(form.getByText("First event received")).toBeVisible();
  await expect(page).toHaveURL(existingQuery);
  await expect(badge).toHaveText("1");
  await expect(all).toHaveText("3");
  await form.getByRole("button", { name: "Open project" }).click();
  await expect(page).toHaveURL("/?project=empty-project&status=unresolved");
  await expect(page.locator('a[href*="issue="]')).toHaveCount(1);
  await expect(badge).toHaveText("1");
  await expect(all).toHaveText("3");
  expect(countReads).toBe(baseline + 1);
});

test("T11.4 separates the URL and DSN and reopens instructions without the key", async ({
  context,
  page,
}) => {
  const state = await installApi(context);
  await page.goto(existingQuery);
  await page.getByRole("button", { name: "New project" }).click();
  const form = page.getByRole("dialog", { name: "New project" });
  await form.getByLabel("Project name").fill(created.name);
  await form.getByLabel("Project slug").fill(created.slug);
  await form.getByLabel("Provisioning token").fill(syntheticBearer);
  await form.getByRole("button", { name: "Create project" }).click();
  await expect(form.getByRole("button", { name: "Copy URL" })).toBeVisible();
  await expect(form.getByRole("button", { name: "Copy DSN" })).toBeVisible();
  expect(
    await form
      .locator(".project-copy-field code")
      .evaluateAll(
        (nodes) =>
          nodes.length === 2 && nodes[0]?.textContent !== nodes[1]?.textContent,
      ),
  ).toBe(true);
  await page.evaluate(({ url, dsn }) => {
    const expected = [url, dsn];
    Object.defineProperty(navigator, "clipboard", {
      value: {
        writeText: async (value: string) => {
          if (value !== expected.shift())
            throw new Error("Unexpected copy value");
        },
      },
    });
  }, result.ingest);
  for (const label of ["URL", "DSN"]) {
    await form.getByRole("button", { name: "Copy " + label }).click();
    await expect(form.getByText(label + " copied.")).toBeVisible();
  }
  await form.getByRole("button", { name: "Open project" }).click();
  await expect(form).toHaveCount(0);
  await expect(page).toHaveURL(/project=empty-project&status=unresolved/);
  await expect(
    page.getByRole("heading", { name: "Waiting for your first event" }),
  ).toBeVisible();
  const guide = page.getByRole("button", { name: "View integration guide" });
  await guide.click();
  await expect(page.getByText(/process.env.SENTRY_DSN/)).toBeVisible();
  await expect(page.getByTestId("project-dsn")).toHaveCount(0);
  await expect(page.getByLabel("Provisioning token")).toHaveCount(0);
  const checks = state.checks.length;
  await page.getByRole("button", { name: "Check again" }).click();
  await expect.poll(() => state.checks.length).toBeGreaterThan(checks);
  expect(state.checks.at(-1)).toBe(
    `/api/operator/projects/${created.id}/ingest-state`,
  );
  expect(state.posts).toHaveLength(1);
});

test("T11.2–3 first mobile project verifies only its own event and protects the receipt", async ({
  page,
  context,
}) => {
  const state = await installApi(context);
  state.items = [];
  await page.setViewportSize({ width: 390, height: 844 });
  await page.addInitScript(() => {
    Object.defineProperty(navigator, "clipboard", {
      value: {
        writeText: async () => {
          throw new Error("Clipboard unavailable");
        },
      },
    });
  });
  await page.goto("/");
  const create = page.getByRole("button", {
    name: "Create project",
    exact: true,
  });
  await expect(create).toHaveCount(1);
  await expect(page.getByRole("button", { name: "New project" })).toHaveCount(
    0,
  );
  await create.click();
  const dialog = page.getByRole("dialog", { name: "New project" });
  await expect(
    dialog.getByText("Connect application", { exact: true }),
  ).toBeVisible();
  await expect(
    dialog.getByText("Verify integration", { exact: true }),
  ).toBeVisible();
  await dialog.getByLabel("Project name").fill(created.name);
  await dialog.getByLabel("Project slug").fill(created.slug);
  await dialog.getByLabel("Provisioning token").fill(syntheticBearer);
  await dialog.getByRole("button", { name: "Create project" }).click();
  await expect(dialog.getByText("Waiting for your first event")).toBeVisible();
  await expect(dialog.getByText("First event received")).toHaveCount(0);
  await expect(dialog.getByText(/Save the private DSN/)).toBeVisible();
  await expect(dialog.getByText(/process.env.SENTRY_DSN/)).toBeVisible();
  await expect(dialog.getByText(/captureException/)).toBeVisible();
  expect(
    await dialog.evaluate((node) => node.scrollWidth <= node.clientWidth),
  ).toBe(true);
  await dialog.getByRole("button", { name: "Copy DSN" }).click();
  await expect(dialog.getByText(/Copy unavailable/)).toBeVisible();
  await expect(dialog.getByText(/copied/i)).toHaveCount(0);
  const check = dialog.getByRole("button", { name: "Check again" });
  state.ingest = "failed";
  await check.click();
  await expect(dialog.getByText("Unable to verify integration")).toBeVisible();
  state.ingest = "waiting";
  await dialog.getByRole("button", { name: "Retry", exact: true }).click();
  await expect(dialog.getByText("Waiting for your first event")).toBeVisible();
  state.ingest = "unknown";
  await check.click();
  await expect(dialog.getByText("Ingestion history is unknown")).toBeVisible();
  await expect(dialog.getByText("First event received")).toHaveCount(0);
  state.ingest = "received";
  await check.click();
  await expect(page.getByText("First event received")).toBeVisible();
  await expect(
    dialog.getByRole("button", { name: "Open project" }),
  ).toBeEnabled();
  await expect(dialog.getByRole("button", { name: "Copy URL" })).toBeVisible();
  expect(
    (await dialog.getByTestId("project-dsn").textContent()) ===
      result.ingest.dsn,
  ).toBe(true);
  expect(state.checks.length).toBeGreaterThanOrEqual(4);
  expect(
    state.checks.every(
      (path) => path === `/api/operator/projects/${created.id}/ingest-state`,
    ),
  ).toBe(true);
  await page.keyboard.press("Escape");
  await expect(dialog).toHaveCount(0);
  const scrubbed = await page.evaluate(
    ({ dsn, bearer }) => {
      const sources = [
        location.href,
        document.documentElement.outerHTML,
        JSON.stringify(history.state),
        JSON.stringify(localStorage),
        JSON.stringify(sessionStorage),
      ];
      return sources.every(
        (value) =>
          !value.includes(new URL(dsn).username) && !value.includes(bearer),
      );
    },
    { dsn: result.ingest.dsn, bearer: syntheticBearer },
  );
  expect(scrubbed).toBe(true);
  expect(state.posts).toHaveLength(1);
});

test("T11.3 closing the dialog cancels the outstanding project check", async ({
  page,
  context,
}) => {
  const state = await installApi(context);
  const path = `/api/operator/projects/${created.id}/ingest-state`;
  const release = Promise.withResolvers<void>();
  await page.route("**" + path, async (route) => {
    await release.promise;
    await route.fulfill({ json: { v: 1, state: "received" } });
  });
  await page.goto(existingQuery);
  await page.getByRole("button", { name: "New project" }).click();
  const dialog = page.getByRole("dialog", { name: "New project" });
  await dialog.getByLabel("Project name").fill(created.name);
  await dialog.getByLabel("Project slug").fill(created.slug);
  await dialog.getByLabel("Provisioning token").fill(syntheticBearer);
  await dialog.getByRole("button", { name: "Create project" }).click();
  try {
    await expect(dialog.getByText("Checking integration…")).toBeVisible();
    const aborted = page.waitForEvent("requestfailed", {
      predicate: (request) => new URL(request.url()).pathname === path,
      timeout: 2_500,
    });
    await dialog.getByRole("button", { name: "Done" }).click();
    await aborted;
  } finally {
    release.resolve();
  }
  await expect(page.getByText("First event received")).toHaveCount(0);
  await expect(dialog).toHaveCount(0);
  expect(state.posts).toHaveLength(1);
});
