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
    "scope=set&project=shop-api&project=billing&environment=staging&window=15m";
  await page.goto("/?" + filtered);
  await page.locator('a[href*="issue=1&"]').first().click();
  const group = facts.groups.find((g) => g.id === 1)!;
  const [production, staging] = group.events;
  await expect(metadata(page)).toContainText(staging!.id);
  await expect(metadata(page)).toContainText("11:59:59 UTC");
  await expect(page.getByText("48 of 143 retained events match")).toBeVisible();
  await go(page, "All events");
  await go(page, "Latest");
  await expect(metadata(page)).toContainText(production!.id);
  await expect(metadata(page)).toContainText("12:00:00 UTC");
  await expect(page.getByText("Outside the current filters")).toBeVisible();
  await expect(page.getByRole("button", { name: "Resolve" })).toBeDisabled();
  await page.reload();
  await expect(page.getByText("Outside the current filters")).toBeVisible();
  await go(page, "Return to matches");
  await expect(metadata(page)).toContainText(staging!.id);
  await expect(page.getByText("Outside the current filters")).toHaveCount(0);
  expect(new URL(page.url()).searchParams.get("scope")).toBe("set");
  for (const { searchParams: q } of requests.filter((x) =>
    x.pathname.endsWith("/history"),
  )) {
    expect(q.getAll("project")).toEqual(["shop-api"]);
    expect(q.has("scope")).toBe(false);
    expect(q.get("asOf")).toBe("2026-07-30T12:00:00.000Z");
    expect(q.get("environment")).toBe("staging");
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
test("U03 browser fixture keeps late production evidence separate from 48 staging matches", async ({
  page,
}) => {
  const apiCalls: string[] = [];
  page.on("request", (req) => {
    if (new URL(req.url()).pathname.startsWith("/api/"))
      apiCalls.push(new URL(req.url()).pathname);
  });
  await page.goto(
    "http://127.0.0.1:4174/?project=intexuraos&environment=staging&issue=41",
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
