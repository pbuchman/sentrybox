// @vitest-environment jsdom
import {
  act,
  cleanup,
  fireEvent,
  render,
  screen,
  within,
} from "@testing-library/react";
import { afterEach, expect, it, vi } from "vitest";
import { createScenario } from "../../test/mobile-ux/scenarios.js";
import { MobileShell } from "./shell.js";
import { readScope, writeScope } from "./scope.js";

afterEach(() => {
  cleanup();
  localStorage.clear();
});

function showShell(id = "S2") {
  const scenario = createScenario(id, Date.UTC(2026, 11, 23));
  const account = scenario.profile.accountKey;
  writeScope(account, {
    active: { kind: "single", slug: "C" },
    lastSingle: "C",
    lastSet: ["A", "B"],
  });
  const loadLibrary = scenario.library.loadLibrary;
  scenario.library.loadLibrary = async (signal) => ({
    ...(await loadLibrary(signal)),
    views: [
      { name: "Explicit project", params: "project=A", includeText: false },
    ],
  });
  let goBack: (() => void) | undefined;
  const addListener = scenario.native.addListener;
  scenario.native.addListener = (event, handler) => {
    if (event === "back") {
      goBack = () => handler({});
      return {
        remove: vi.fn(async () => {
          goBack = undefined;
        }),
      };
    }
    return addListener(event, handler);
  };
  render(<MobileShell {...scenario} />);
  return { account, back: () => act(() => goBack?.()) };
}

it("menu_and_scope_have_distinct_destinations", async () => {
  const { back } = showShell();
  const scope = await screen.findByRole("button", {
    name: "IntexuraOS Backend",
  });
  const menu = screen.getByRole("button", { name: "Open menu" });
  fireEvent.click(menu);
  expect(screen.queryByRole("searchbox")).toBeNull();
  const projects = screen.getByRole("button", { name: "Projects" });
  fireEvent.click(projects);
  expect(screen.getByRole("dialog", { name: "Projects" })).toBeTruthy();
  back();
  expect(document.activeElement).toBe(
    screen.getByRole("button", { name: "Projects" }),
  );
  back();
  expect(document.activeElement).toBe(menu);

  fireEvent.click(scope);
  const picker = screen.getByRole("dialog", { name: "Projects" });
  expect(within(picker).queryByRole("navigation")).toBeNull();
  expect(document.activeElement).toBe(
    within(picker).getByRole("heading", { name: "Projects" }),
  );
  back();
  expect(document.activeElement).toBe(scope);
});

it("back_discards_set_and_restores_trigger", async () => {
  const { account, back } = showShell();
  const trigger = await screen.findByRole("button", {
    name: "IntexuraOS Backend",
  });
  fireEvent.click(trigger);
  fireEvent.click(
    screen.getByRole("button", { name: "Select multiple projects" }),
  );
  fireEvent.click(screen.getByRole("checkbox", { name: "IntexuraOS Backend" }));
  back();
  expect(readScope(account).active).toEqual({ kind: "single", slug: "C" });
  expect(document.activeElement).toBe(trigger);
  expect(screen.queryByRole("dialog")).toBeNull();
});

it("takes the selection from the Issues route and closes the whole dialog with X", async () => {
  const { account, back } = showShell();
  const menu = screen.getByRole("button", { name: "Open menu" });
  fireEvent.click(menu);
  fireEvent.click(screen.getByRole("button", { name: "Views" }));
  fireEvent.click(
    await screen.findByRole("button", { name: /^Explicit project/u }),
  );

  const trigger = await screen.findByRole("button", {
    name: "Librus Calendar PROD",
  });
  fireEvent.click(trigger);
  const picker = within(screen.getByRole("dialog", { name: "Projects" }));
  expect(
    picker
      .getByRole("button", { name: "Librus Calendar PROD" })
      .getAttribute("aria-pressed"),
  ).toBe("true");
  expect(
    picker
      .getByRole("button", { name: "IntexuraOS Backend" })
      .getAttribute("aria-pressed"),
  ).toBe("false");
  expect(readScope(account).active).toEqual({ kind: "single", slug: "C" });
  back();
  expect(document.activeElement).toBe(trigger);

  fireEvent.click(menu);
  fireEvent.click(screen.getByRole("button", { name: "Projects" }));
  fireEvent(
    screen.getByRole("dialog", { name: "Projects" }),
    new Event("cancel", { cancelable: true }),
  );
  expect(document.activeElement).toBe(
    screen.getByRole("button", { name: "Projects" }),
  );
  fireEvent.click(screen.getByRole("button", { name: "Projects" }));
  fireEvent.click(screen.getByRole("button", { name: "Close projects" }));
  expect(document.activeElement).toBe(menu);
  expect(screen.queryByRole("dialog")).toBeNull();
  back();
  expect(screen.getByRole("heading", { name: "Views" })).toBeTruthy();
});

it("recovers a removed project from the dashboard action", async () => {
  const { account } = showShell("S2-removed");
  expect(await screen.findByRole("alert")).toBeTruthy();
  fireEvent.click(
    within(screen.getByRole("main")).getByRole("button", {
      name: "Choose projects",
    }),
  );
  fireEvent.click(
    within(screen.getByRole("dialog", { name: "Projects" })).getByRole(
      "button",
      { name: "Librus Calendar PROD" },
    ),
  );
  expect(screen.queryByRole("dialog")).toBeNull();
  expect(screen.queryByRole("alert")).toBeNull();
  expect(readScope(account).active).toEqual({ kind: "single", slug: "A" });
});
