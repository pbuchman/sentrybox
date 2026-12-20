import { expect, test, type Page } from "@playwright/test";
import { installSeed, queueQuery } from "./refined-seed.js";

const metadata = (page: Page) =>
  page.getByLabel("Selected occurrence metadata");
const go = (page: Page, name: string) =>
  page.getByRole("button", { name, exact: true }).click();

for (const index of [1, 31, 75, 140]) {
  test(
    "one bounded read for the exact retained event at position " +
      String(index),
    async ({ page }) => {
      const { facts, requests } = await installSeed(page);
      const group = facts.groups.find((g) => g.id === 1)!;
      const event = group.events.toSorted(
        (a, b) =>
          b.occurredAt.localeCompare(a.occurredAt) || b.id.localeCompare(a.id),
      )[index - 1]!;
      await page.goto("/?" + queueQuery + "&issue=1&event=" + event.id);
      await expect(metadata(page)).toContainText(event.id);
      await expect(metadata(page)).toContainText(event.release!);
      const row = Number.parseInt(event.id, 16);
      await expect(
        page.getByRole("link", { name: /Download occurrence/ }),
      ).toHaveAttribute("href", "/api/events/" + String(row) + "/download");
      const history = requests.filter((x) => x.pathname.endsWith("/history"));
      expect(history).toHaveLength(1);
      expect(history[0]!.searchParams.get("anchor")).toBe(event.id);
      expect(Number(history[0]!.searchParams.get("limit"))).toBeLessThanOrEqual(
        50,
      );
      expect(
        requests.filter((x) => x.pathname.endsWith("/events")),
      ).toHaveLength(0);
      await go(page, "History");
      const list = page.getByRole("listbox");
      await expect(list).toBeFocused();
      await expect(list.getByRole("option", { selected: true })).toContainText(
        event.id,
      );
      await expect(
        list.getByRole("option", { selected: true }),
      ).toBeInViewport();
      expect(await list.locator('button, a, [tabindex="0"]').count()).toBe(0);
      await page.keyboard.press("ArrowDown");
      await page.keyboard.press("Enter");
      await expect(list).toHaveCount(0);
      await expect(
        page.getByRole("heading", { name: event.title }),
      ).toBeFocused();
      await expect(metadata(page)).not.toContainText(event.id);
    },
  );
}

test("U03 filters, direct outside and return to matches preserve scope and the evaluation instant", async ({
  page,
}) => {
  const { facts, requests } = await installSeed(page);
  const filtered =
    "scope=set&project=shop-api&project=billing&environment=staging&release=rev-0&window=15m";
  await page.goto("/?" + filtered);
  await page.locator('a[href*="issue=1&"]').first().click();
  const group = facts.groups.find((g) => g.id === 1)!;
  const [latest, match] = group.events;
  await expect(metadata(page)).toContainText(match!.id);
  await expect(metadata(page)).toContainText("11:59:59 UTC");
  await expect(page.getByText("48 of 143 retained events match")).toBeVisible();
  await go(page, "All events");
  await go(page, "Latest");
  await expect(metadata(page)).toContainText(latest!.id);
  await expect(metadata(page)).toContainText("12:00:00 UTC");
  await expect(page.getByText("Outside the current filters")).toBeVisible();
  await expect(page.getByRole("button", { name: "Resolve" })).toBeDisabled();
  await page.reload();
  await expect(page.getByText("Outside the current filters")).toBeVisible();
  await go(page, "Return to matches");
  await expect(metadata(page)).toContainText(match!.id);
  await expect(page.getByText("Outside the current filters")).toHaveCount(0);
  expect(new URL(page.url()).searchParams.get("scope")).toBe("set");
  for (const { searchParams: q } of requests.filter((x) =>
    x.pathname.endsWith("/history"),
  )) {
    expect(q.getAll("project")).toEqual(["shop-api"]);
    expect(q.has("scope")).toBe(false);
    expect(q.get("asOf")).toBe("2026-07-30T12:00:00.000Z");
    expect(q.get("environment")).toBe("staging");
    expect(q.get("release")).toBe("rev-0");
  }
});

test("V09 two continuations, rotation, reload and Back/Forward preserve the active event", async ({
  page,
}) => {
  await page.setViewportSize({ width: 390, height: 844 });
  const { facts, requests } = await installSeed(page);
  const group = facts.groups.find((g) => g.id === 1)!;
  await page.goto("/?" + queueQuery);
  await page.locator('a[href*="issue=1&"]').first().click();
  await go(page, "Older");
  await expect(metadata(page)).toContainText(group.events[1]!.id);
  await go(page, "History");
  const options = page.getByRole("option");
  for (let n = 1; n <= 2; n++) {
    await go(page, "Load older");
    await expect(page.getByRole("listbox").getByRole("option")).toHaveCount(
      (1 + n) * 30,
    );
    await expect(
      page.getByRole("listbox").getByRole("option", { selected: true }),
    ).toBeInViewport();
  }
  expect(
    requests.filter(
      (x) => x.pathname.endsWith("/history") && x.searchParams.has("cursor"),
    ),
  ).toHaveLength(2);
  const picked = group.events[78]!;
  await options.filter({ hasText: picked.id }).click();
  const assertPicked = async () => {
    await expect(metadata(page)).toContainText(picked.id);
    await expect(metadata(page)).toContainText(picked.release!);
    await expect(
      page.getByRole("link", { name: /Download occurrence/ }),
    ).toHaveAttribute("href", "/api/events/79/download");
    expect(
      await page.evaluate(
        () => document.documentElement.scrollWidth <= innerWidth,
      ),
    ).toBe(true);
  };
  await assertPicked();
  await page.reload();
  await assertPicked();
  await page.goBack();
  await expect(page.locator('a[href*="issue=1&"]').first()).toBeFocused();
  await page.goForward();
  await assertPicked();
  await go(page, "History");
  for (const [width, height] of [
    [844, 390],
    [390, 844],
  ] as const) {
    await page.setViewportSize({ width, height });
    const active = page
      .getByRole("listbox")
      .getByRole("option", { selected: true });
    await expect(active).toContainText(picked.id);
    await expect(active).toBeInViewport();
    await expect(page.getByRole("listbox")).toBeFocused();
  }
  await page.keyboard.press("Escape");
  await expect(
    page.getByRole("button", { name: "History", exact: true }),
  ).toBeFocused();
  await go(page, "First");
  await expect(metadata(page)).toContainText(group.events.at(-1)!.id);
  await go(page, "Latest");
  await expect(metadata(page)).toContainText(group.events[0]!.id);
});

test("a legacy issue link, an exact event and a missing issue have a safe exit", async ({
  page,
}) => {
  const { facts } = await installSeed(page);
  const group = facts.groups.find((g) => g.id === 1)!;
  await page.goto("/organizations/demo/issues/1/");
  await expect(metadata(page)).toContainText(group.events[0]!.id);
  await page.goto(
    "/organizations/demo/issues/1/events/" + group.events[58]!.id + "/",
  );
  await expect(metadata(page)).toContainText(group.events[58]!.id);
  await page.goto("/?project=shop-api&issue=987654");
  await expect(
    page.getByRole("heading", { name: "Issue no longer available" }),
  ).toBeFocused();
  await go(page, "Back to issues");
  await expect(page.getByRole("heading", { name: "Issues" })).toBeFocused();
});
test("U03 browser fixture keeps a later release separate from 48 matching events", async ({
  page,
}) => {
  const apiCalls: string[] = [];
  page.on("request", (req) => {
    if (new URL(req.url()).pathname.startsWith("/api/"))
      apiCalls.push(new URL(req.url()).pathname);
  });
  await page.goto(
    "http://127.0.0.1:4174/?project=intexuraos&environment=production&release=2026.07.29-b&issue=41",
  );
  await expect(page.getByText("48 of 143 retained events match")).toBeVisible();
  await expect(metadata(page)).toContainText("fixture-41-1");
  await expect(metadata(page)).toContainText("worker-service");
  await expect(metadata(page)).toContainText("11:31:00 UTC");
  await go(page, "All events");
  await go(page, "Latest");
  await expect(page.getByText("Outside the current filters")).toBeVisible();
  await expect(metadata(page)).toContainText("fixture-41-0");
  await expect(metadata(page)).toContainText("whatsapp-service");
  await expect(metadata(page)).toContainText("11:56:00 UTC");
  await go(page, "Return to matches");
  await expect(metadata(page)).toContainText("fixture-41-1");
  await expect(page.getByText("48 of 143 retained events match")).toBeVisible();
  expect(apiCalls).toEqual([]);
});

async function historyAnchor(page: Page) {
  return page.locator('[role="option"][data-active="true"]').evaluate((row) => {
    const list = row.parentElement!;
    return {
      id: row.querySelector("code")!.textContent,
      active: list.getAttribute("aria-activedescendant") === row.id,
      // Prepending changes scrollTop. Compare the rendered pixel, not the scroll range.
      offset: Math.round(
        row.getBoundingClientRect().top - list.getBoundingClientRect().top,
      ),
      outer: scrollY,
    };
  });
}

for (const direction of ["newer", "older"] as const) {
  for (const intent of ["stay", "leave", "scroll"] as const) {
    const behavior = {
      stay: "preserves the keyboard cursor through paging",
      leave: "respects focus moved during loading",
      scroll: "keeps user scrolling after a late failure",
    }[intent];
    test("history " + direction + " " + behavior, async ({ page }) => {
      const { facts } = await installSeed(page);
      const events = facts.groups
        .find((g) => g.id === 1)!
        .events.toSorted(
          (a, b) =>
            b.occurredAt.localeCompare(a.occurredAt) ||
            b.id.localeCompare(a.id),
        );
      const list = page.getByRole("listbox");
      const options = list.getByRole("option");
      const close = page.getByRole("button", { name: "Close history" });
      const button = page.getByRole("button", { name: "Load " + direction });
      const step = direction === "older" ? 1 : -1;
      const arrow = step === 1 ? "ArrowDown" : "ArrowUp";
      for (const colorScheme of ["light", "dark"] as const) {
        await page.emulateMedia({ colorScheme });
        for (const [width, height] of [
          [320, 640],
          [390, 844],
          [1280, 800],
        ] as const) {
          const id = events[74]!.id;
          await page.setViewportSize({ width, height });
          await page.goto("/?" + queueQuery + "&issue=1&event=" + id);
          await expect(metadata(page)).toContainText(id);
          await go(page, "History");
          await expect(list).toBeFocused();
          await expect(options).toHaveCount(30);
          await page.keyboard.press(arrow);
          const before = await historyAnchor(page);
          expect(before).toMatchObject({
            id: events[74 + step]!.id,
            active: true,
          });

          const reply = Promise.withResolvers<void>();
          await page.route(
            (url) =>
              url.pathname.endsWith("/history") &&
              url.searchParams.get("direction") === direction,
            async (route) => {
              await reply.promise;
              if (intent === "scroll") {
                await route.fulfill({ status: 503, json: {} });
              } else {
                await route.fallback();
              }
            },
            { times: 1 },
          );
          try {
            await page.keyboard.press("Tab");
            if (direction === "older") await page.keyboard.press("Tab");
            await expect(button).toBeFocused();
            await page.keyboard.press("Enter");
            await expect(button).toBeDisabled();
            if (intent === "leave") await close.focus();
            if (intent === "scroll") {
              await list.hover();
              await page.mouse.wheel(
                0,
                await list.evaluate((el) => -el.scrollHeight),
              );
              await expect(options.first()).toBeInViewport({ ratio: 1 });
            }
          } finally {
            reply.resolve();
          }
          if (intent === "scroll") {
            const alert = page.getByRole("alert");
            await expect(alert).toContainText(
              "Could not load more events. Try again.",
            );
            await expect(alert).toBeInViewport({ ratio: 1 });
            await expect(list).toBeFocused();
            await expect(options.first()).toBeInViewport({ ratio: 1 });
            await expect(options).toHaveCount(30);
            continue;
          }
          await expect(options).toHaveCount(60);
          await expect(
            list.getByRole("option", { selected: true }),
          ).toContainText(id);
          await expect(list.locator('[data-active="true"]')).toBeInViewport({
            ratio: 1,
          });
          expect(await historyAnchor(page)).toEqual(before);
          await expect(intent === "leave" ? close : list).toBeFocused();
          if (intent === "stay") {
            await expect(list).toHaveCSS("outline-style", "solid");
            await page.keyboard.press(arrow);
            expect((await historyAnchor(page)).id).toBe(
              events[74 + step * 2]!.id,
            );
          }
        }
      }
    });
  }
}

for (const direction of ["newer", "older"] as const) {
  test(
    "history " + direction + " respects a scroll when the error footer grows",
    async ({ page }) => {
      const { facts } = await installSeed(page);
      const events = facts.groups
        .find((group) => group.id === 1)!
        .events.toSorted(
          (a, b) =>
            b.occurredAt.localeCompare(a.occurredAt) ||
            b.id.localeCompare(a.id),
        );
      const id = events[74]!.id;
      const list = page.getByRole("listbox");
      const options = list.getByRole("option");
      const active = options.and(page.locator('[data-active="true"]'));
      await page.setViewportSize({ width: 320, height: 640 });
      await page.goto("/?" + queueQuery + "&issue=1&event=" + id);
      await expect(metadata(page)).toContainText(id);
      // Exercise a real line break without relying on the runner's installed fonts.
      await page.addStyleTag({
        content: '.history-dialog footer [role="alert"] { flex: 0 0 100%; }',
      });
      await go(page, "History");
      await expect(options).toHaveCount(30);
      await page.keyboard.press("ArrowDown");
      const height = () => list.evaluate((el) => el.clientHeight);
      const before = await height();
      const requested = Promise.withResolvers<void>();
      const reply = Promise.withResolvers<void>();
      await page.route(
        (url) =>
          url.pathname.endsWith("/history") &&
          url.searchParams.get("direction") === direction,
        async (route) => {
          requested.resolve();
          await reply.promise;
          await route.fulfill({ status: 503, json: {} });
        },
        { times: 1 },
      );
      try {
        await go(page, "Load " + direction);
        await requested.promise;
        await expect(list).toBeFocused();
        await list.hover();
        await page.mouse.wheel(
          0,
          await list.evaluate((el) => -el.scrollHeight),
        );
        await expect(options.first()).toBeInViewport({ ratio: 1 });
        await expect(active).not.toBeInViewport();
      } finally {
        reply.resolve();
      }
      await expect(page.getByRole("alert")).toBeInViewport({ ratio: 1 });
      await expect.poll(height).toBeLessThan(before);
      await expect(list).toBeFocused();
      await expect(options.first()).toBeInViewport({ ratio: 1 });
      await expect(active).toContainText(events[75]!.id);
      await page.keyboard.press("ArrowDown");
      await expect(active).toContainText(events[76]!.id);
      await expect(active).toBeInViewport({ ratio: 1 });
      await page.setViewportSize({ width: 320, height: 480 });
      await expect(active).toBeInViewport({ ratio: 1 });
      await expect(list).toBeFocused();
    },
  );
}
