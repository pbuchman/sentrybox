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
import type { Library } from "../api/library.js";
import { createApiClient } from "../api/client.js";
import type { ProjectCatalogue } from "../api/project-contract.js";
import { createScenario } from "../../test/mobile-ux/scenarios.js";
import { MobileShell } from "./shell.js";
import { readScope, writeScope } from "./scope.js";

afterEach(() => {
  cleanup();
  localStorage.clear();
});

function showShell(
  id = "S2",
  setup?: (scenario: ReturnType<typeof createScenario>) => void,
) {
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
  setup?.(scenario);
  render(<MobileShell {...scenario} />);
  return { account, back: () => act(() => goBack?.()) };
}

function openMenuScreen(name: string) {
  fireEvent.click(screen.getByRole("button", { name: "Open menu" }));
  fireEvent.click(screen.getByRole("button", { name }));
}

it("shows the single project name only in the scope control", async () => {
  showShell("S1", ({ profile }) => {
    writeScope(profile.accountKey, {
      active: { kind: "single", slug: "A" },
      lastSingle: "A",
      lastSet: ["A", "B"],
    });
  });
  await screen.findByRole("region", { name: "Event trend" });
  const control = screen.getByRole("button", { name: "Librus Calendar PROD" });
  expect(
    within(screen.getByRole("banner")).getByRole("button", { name: "Refresh" }),
  ).toBeTruthy();
  expect(screen.getAllByText("Librus Calendar")).toEqual([
    within(control).getByText("Librus Calendar"),
  ]);
});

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

  expect(screen.queryByRole("button", { name: "Open menu" })).toBeNull();
  back();
  expect(screen.getByRole("heading", { name: "Views" })).toBeTruthy();
  const viewsMenu = screen.getByRole("button", { name: "Open menu" });
  fireEvent.click(viewsMenu);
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
  expect(document.activeElement).toBe(viewsMenu);
  expect(screen.queryByRole("dialog")).toBeNull();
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

it.each(["projects", "library"] as const)(
  "refresh_both_once (%s finishes first)",
  async (first) => {
    const pendingProjects = Promise.withResolvers<ProjectCatalogue>();
    const pendingLibrary = Promise.withResolvers<Library>();
    const projects = vi.fn();
    const library = vi.fn();
    const saveLibrary = vi.fn();
    showShell("S2", (scenario) => {
      const listProjects = scenario.api.listProjects;
      const loadLibrary = scenario.library.loadLibrary;
      scenario.api.listProjects = projects
        .mockImplementationOnce(listProjects)
        .mockReturnValueOnce(pendingProjects.promise)
        .mockImplementation(listProjects);
      scenario.library.loadLibrary = library
        .mockImplementationOnce(loadLibrary)
        .mockReturnValueOnce(pendingLibrary.promise)
        .mockImplementation(loadLibrary);
      saveLibrary.mockImplementation(scenario.library.saveLibrary);
      scenario.library.saveLibrary = saveLibrary;
    });
    fireEvent.click(
      await screen.findByRole("button", { name: "IntexuraOS Backend" }),
    );
    const picker = within(screen.getByRole("dialog", { name: "Projects" }));
    const button = picker.getByRole<HTMLButtonElement>("button", {
      name: "Refresh projects and views",
    });
    const favourite = picker.getByRole<HTMLButtonElement>("button", {
      name: "Favourite IntexuraOS Backend",
    });
    expect(favourite.disabled).toBe(false);
    const projectCalls = projects.mock.calls.length;
    const libraryCalls = library.mock.calls.length;
    const search = picker.getByRole<HTMLInputElement>("searchbox");
    fireEvent.change(search, { target: { value: "IntexuraOS" } });
    const scroll = search.closest<HTMLDivElement>(".sb-drawer-scroll")!;
    scroll.scrollTop = 300;

    fireEvent.click(button);
    fireEvent.click(button);
    expect(projects).toHaveBeenCalledTimes(projectCalls + 1);
    expect(library).toHaveBeenCalledTimes(libraryCalls + 1);
    expect(picker.getByRole("status").textContent).toBe("Refreshing…");
    expect(scroll.scrollTop).toBe(0);
    expect(favourite.disabled).toBe(true);
    fireEvent.click(favourite);
    expect(saveLibrary).not.toHaveBeenCalled();
    expect(library.mock.calls[libraryCalls]![0].aborted).toBe(false);
    const failed = {
      projects: () =>
        pendingProjects.reject(new Error("Catalogue unavailable")),
      library: () => pendingLibrary.reject(new Error("Library unavailable")),
    };
    await act(async () => failed[first]());
    expect(button.disabled).toBe(true);
    expect(favourite.disabled).toBe(true);
    scroll.scrollTop = 150;
    await act(async () =>
      failed[first === "projects" ? "library" : "projects"](),
    );
    expect(button.disabled).toBe(false);
    expect(favourite.disabled).toBe(false);
    expect(picker.getByRole("alert").textContent).toContain("Projects");
    expect(picker.getByRole("alert").textContent).toContain("Views");
    expect(scroll.scrollTop).toBe(0);
    expect(search.value).toBe("IntexuraOS");
    expect(
      picker
        .getByRole("button", { name: "IntexuraOS Backend" })
        .getAttribute("aria-pressed"),
    ).toBe("true");
    await act(async () => fireEvent.click(button));
    expect(picker.queryByRole("alert")).toBeNull();
  },
);

it("can retry an unavailable initial catalogue from the picker", async () => {
  showShell("S2", (scenario) => {
    scenario.api.listProjects = vi
      .fn(scenario.api.listProjects)
      .mockRejectedValueOnce(new Error("Catalogue unavailable"));
  });
  fireEvent.click(
    await screen.findByRole("button", { name: "Choose projects" }),
  );
  const picker = within(screen.getByRole("dialog", { name: "Projects" }));
  expect(picker.getByRole("alert").textContent).toContain("Projects");
  const button = picker.getByRole<HTMLButtonElement>("button", {
    name: "Refresh projects and views",
  });
  expect(button.disabled).toBe(false);
  await act(async () => fireEvent.click(button));
  expect(picker.queryByRole("alert")).toBeNull();
  expect(
    picker.getByRole("button", { name: "IntexuraOS Backend" }),
  ).toBeTruthy();
});

it("returns from a notification to the alert project, then the original dashboard", async () => {
  const { back, account } = showShell("S3", (scenario) => {
    scenario.native.pendingAlert = async () => ({
      id: "11111111-1111-4111-8111-111111111111",
    });
    scenario.native.finishAlert = vi.fn(async () => undefined);
    scenario.request = async () =>
      Response.json({ project: "A", issueId: 41, eventId: "e41" });
  });
  await screen.findByRole("button", { name: /Open in web/u });
  expect(screen.queryByRole("button", { name: "Open menu" })).toBeNull();
  back();
  await screen.findByRole("button", { name: /Connection timed out/u });
  expect(
    screen.getByRole("button", { name: "Librus Calendar PROD" }),
  ).toBeTruthy();
  expect(readScope(account).active).toEqual({ kind: "single", slug: "C" });
  back();
  expect(
    screen.getByRole("button", { name: "IntexuraOS Backend" }),
  ).toBeTruthy();
});

const disconnected = {
  sender: "operator@test.invalid",
  recipient: "receiver@dotmail.com",
  connected: false,
  enabled: false,
  bindingVersion: 3,
  lastSentAt: null,
};

it("opens Dot integration settings through the native browser without passing a URL or account data", async () => {
  const open = vi.fn(async () => {});
  const get = vi.fn<typeof fetch>(async () => Response.json(disconnected));
  showShell("S3", ({ api, native }) => {
    native.openDotmailSettings = open;
    api.dotmail = createApiClient(get, "google").dotmail!;
  });
  openMenuScreen("Account and settings");
  fireEvent.click(await screen.findByText("Dot integration"));
  fireEvent.click(await screen.findByRole("button", { name: "Connect Gmail" }));
  expect(open).toHaveBeenCalledExactlyOnceWith();
  expect(get.mock.calls.every(([, init]) => init?.method === "GET")).toBe(true);
});
