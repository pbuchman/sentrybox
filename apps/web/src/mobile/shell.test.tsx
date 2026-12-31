// @vitest-environment jsdom
import {
  act,
  cleanup,
  fireEvent,
  render,
  screen,
  within,
  waitFor,
} from "@testing-library/react";
import { afterEach, expect, it, vi } from "vitest";
import type { Library } from "../api/library.js";
import { createFixtureApi } from "../api/fixture-api.js";
import { createApiClient } from "../api/client.js";
import type { ProjectCatalogue } from "../api/project-contract.js";
import { createScenario } from "../../test/mobile-ux/scenarios.js";
import { MobileShell } from "./shell.js";
import { validView } from "../preferences.js";
import { readAndroidArchive, saveAndroidArchive } from "../local-archive.js";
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
  return { account, api: scenario.api, back: () => act(() => goBack?.()) };
}

function openTab(name: string) {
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
    within(control.closest("header")!).getByRole("button", { name: "Refresh" }),
  ).toBeTruthy();
  expect(screen.getAllByText("Librus Calendar")).toEqual([
    within(control).getByText("Librus Calendar"),
  ]);
});

it("tabs_and_scope_have_distinct_destinations", async () => {
  const { back } = showShell();
  const scope = await screen.findByRole("button", {
    name: "IntexuraOS Backend",
  });
  const nav = screen.getByRole("navigation", { name: "Screens" });
  expect(within(nav).getAllByRole("button")).toHaveLength(4);
  expect(
    within(nav).getByRole("button", { name: "Dashboard", current: "page" }),
  ).toBeTruthy();
  expect(screen.queryByRole("button", { name: "Back" })).toBeNull();
  fireEvent.click(scope);
  const picker = screen.getByRole("dialog", { name: "Select projects" });
  expect(within(picker).queryByRole("navigation")).toBeNull();
  expect(document.activeElement).toBe(
    within(picker).getByRole("heading", { name: "Select projects" }),
  );
  back();
  expect(document.activeElement).toBe(scope);
});

it("keeps a single current destination and stable navigation targets when switching tabs", async () => {
  showShell();
  await screen.findByRole("region", { name: "Event trend" });
  const nav = within(screen.getByRole("navigation", { name: "Screens" }));
  const targets = ["Issues", "Views", "Settings", "Dashboard"].map((name) =>
    nav.getByRole("button", { name }),
  );
  for (const target of targets) {
    fireEvent.click(target);
    expect(nav.getByRole("button", { current: "page" })).toBe(target);
  }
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
  fireEvent.click(screen.getByRole("button", { name: "Views" }));
  fireEvent.click(
    await screen.findByRole("button", { name: /^Explicit project/u }),
  );

  const trigger = await screen.findByRole("button", {
    name: "Librus Calendar PROD",
  });
  fireEvent.click(trigger);
  const picker = within(
    screen.getByRole("dialog", { name: "Select projects" }),
  );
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
  expect(screen.getByRole("heading", { name: "Saved views" })).toBeTruthy();
  openTab("Dashboard");
  const control = screen.getByRole("button", { name: "IntexuraOS Backend" });
  fireEvent.click(control);
  fireEvent.click(screen.getByRole("button", { name: "Close" }));
  expect(document.activeElement).toBe(control);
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
    within(screen.getByRole("dialog", { name: "Select projects" })).getByRole(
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
    const picker = within(
      screen.getByRole("dialog", { name: "Select projects" }),
    );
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
    const scroll = search.closest<HTMLDivElement>(".sb-sheet-body")!;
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
  const picker = within(
    screen.getByRole("dialog", { name: "Select projects" }),
  );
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
  openTab("Settings");
  fireEvent.click(await screen.findByText("Dot integration"));
  fireEvent.click(await screen.findByRole("button", { name: "Connect Gmail" }));
  expect(open).toHaveBeenCalledExactlyOnceWith();
  expect(get.mock.calls.every(([, init]) => init?.method === "GET")).toBe(true);
});

async function dotShell(single = false) {
  const api = createFixtureApi();
  const mail = api.dotmail!;
  await mail.connect(1);
  await mail.update(2, { recipient: "qa@dotmail.com", enabled: true });
  const assign = vi.spyOn(mail, "assignDot");
  const shell = showShell("S3", (context) => {
    context.api = api;
    writeScope(context.profile.accountKey, {
      active: single ? { kind: "single", slug: "intexuraos" } : { kind: "all" },
      lastSingle: "intexuraos",
      lastSet: [],
    });
  });
  openTab("Issues");
  await screen.findByText("#41");
  return { ...shell, api, mail, assign };
}

function card(id: number) {
  return within(screen.getByText("#" + id).closest("li")!);
}
const assignButton = { name: "Assign to Dot" };
async function draft(id: number) {
  fireEvent.click(await card(id).findByRole("button", assignButton));
  const field = screen.getByLabelText(/Instructions.*optional/u);
  fireEvent.change(field, { target: { value: "  Check the last request  " } });
}

it.each([false, true])(
  "confirms only the matching row in Issues (single %s)",
  async (single) => {
    const { back, assign } = await dotShell(single);
    await draft(45);
    expect(
      screen.getByRole("dialog", {
        name: "Assign IntexuraOS #45 to Dot by email?",
      }),
    ).toBeTruthy();
    expect(document.activeElement).toBe(
      screen.getByRole("button", { name: "No" }),
    );
    back();
    expect(screen.queryByRole("dialog")).toBeNull();
    expect(assign).not.toHaveBeenCalled();
    expect(document.activeElement).toBe(
      card(45).getByRole("button", assignButton),
    );
    const id = single ? 41 : 51;
    await draft(id);
    expect(
      screen.getByRole("dialog", {
        name: single
          ? "Assign IntexuraOS #41 to Dot by email?"
          : "Assign Billing Portal #51 to Dot by email?",
      }),
    ).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "Yes" }));
    await card(id).findByText("Assigned to Dot");
    expect(assign).toHaveBeenCalledExactlyOnceWith(
      id,
      expect.stringMatching(/^"[\w-]{43}"$/u),
      {
        id: expect.any(String),
        projectId: single ? 1 : 2,
        environment: "production",
        eventId: single ? "fixture-41-0" : "fixture-51-0",
        bindingVersion: 3,
        instructions: "Check the last request",
      },
    );
    expect(card(id).queryByRole("button", assignButton)).toBeNull();
    expect(card(45).getByRole("button", assignButton)).toBeTruthy();
    expect(screen.queryByText("Check the last request")).toBeNull();
    fireEvent.click(card(id).getByRole("button"));
    await screen.findByText("Instructions for Dot");
    expect(screen.getByText("Check the last request")).toBeTruthy();
    expect(screen.queryByRole("button", assignButton)).toBeNull();
  },
);

it("uses the chosen detail occurrence and discards old instructions before showing a new address", async () => {
  const { mail, assign, api } = await dotShell();
  fireEvent.click(card(41).getByRole("button", { name: /TypeError/u }));
  expect(screen.queryByRole("navigation", { name: "Screens" })).toBeNull();
  fireEvent.click(
    await screen.findByRole("button", { name: /View timeline/u }),
  );
  fireEvent.click(
    await screen.findByRole("button", { name: /Event ID: fixture-41-1$/u }),
  );
  await screen.findByText("fixture-41-1", { selector: ".sb-event-meta code" });
  fireEvent.click(await screen.findByRole("button", assignButton));
  fireEvent.change(screen.getByLabelText(/Instructions.*optional/u), {
    target: { value: "Trace the retry" },
  });
  fireEvent.click(screen.getByRole("button", { name: "Yes" }));
  await screen.findByText("Trace the retry");
  expect(assign).toHaveBeenCalledExactlyOnceWith(
    41,
    expect.any(String),
    expect.objectContaining({
      eventId: "fixture-41-1",
      instructions: "Trace the retry",
    }),
  );
  await mail.update(3, { recipient: "another@dotmail.com", enabled: true });
  const read = api.getOperatorIssue;
  const paused = Promise.withResolvers<void>();
  api.getOperatorIssue = async (...args) => {
    await paused.promise;
    return read(...args);
  };
  await act(async () => window.dispatchEvent(new Event("focus")));
  expect(screen.queryByText("Trace the retry")).toBeNull();
  await act(async () => paused.resolve());
  await screen.findByText("Assigned to Dot");
  expect(screen.queryByText("Instructions for Dot")).toBeNull();
  await mail.update(4, "disconnect");
  await act(async () => window.dispatchEvent(new Event("focus")));
  expect(screen.queryByText("Assigned to Dot")).toBeNull();
  expect(screen.queryByRole("button", assignButton)).toBeNull();
});

it("drops a draft when settings change or the project becomes unavailable", async () => {
  const { api, mail, assign } = await dotShell();
  await draft(45);
  await mail.update(3, { recipient: "qa@dotmail.com", enabled: false });
  await act(async () => window.dispatchEvent(new Event("focus")));
  expect(screen.queryByRole("dialog")).toBeNull();
  expect(screen.queryByRole("button", assignButton)).toBeNull();
  await mail.update(4, { recipient: "qa@dotmail.com", enabled: true });
  await act(async () => window.dispatchEvent(new Event("focus")));
  await draft(45);
  api.listProjects = async () => ({ items: [], canCreate: false });
  await act(async () =>
    fireEvent.click(screen.getByRole("button", { name: "Yes" })),
  );
  expect(screen.queryByRole("dialog")).toBeNull();
  expect(screen.queryByRole("button", assignButton)).toBeNull();
  expect(assign).not.toHaveBeenCalled();
});

it("recovers an unavailable first owner read upon entering settings", async () => {
  const api = createFixtureApi();
  vi.spyOn(api.dotmail!, "status").mockRejectedValueOnce(new Error("lost"));
  showShell("S3", (context) => {
    context.api.dotmail = api.dotmail!;
  });
  await screen.findByRole("region", { name: "Event trend" });
  openTab("Settings");
  fireEvent.click(await screen.findByText("Dot integration"));
  expect(
    await screen.findByRole("button", { name: "Connect Gmail" }),
  ).toBeTruthy();
  expect(screen.queryByRole("switch")).toBeNull();
});

it("resumes Dot once and preserves a manual collapse on refresh", async () => {
  const scenario = createScenario("S7-first", Date.UTC(2026, 11, 23));
  const view = render(<MobileShell {...scenario} resumeDot />);
  const title = await screen.findByText("Dot integration");
  const section = title.closest("details")!;
  expect(section.open).toBe(true);
  fireEvent.click(title);
  view.rerender(<MobileShell {...scenario} resumeDot />);
  await act(async () => window.dispatchEvent(new Event("focus")));
  expect(section.open).toBe(false);
  expect(section.isConnected).toBe(true);
});

it("enables Dot without sending from the first-use mobile fixture", async () => {
  const scenario = createScenario("S7-first", Date.UTC(2026, 11, 23));
  const assign = vi.spyOn(scenario.api.dotmail!, "assignDot");
  render(<MobileShell {...scenario} />);
  openTab("Settings");
  fireEvent.click(await screen.findByText("Dot integration"));
  fireEvent.click(await screen.findByRole("button", { name: "Connect Gmail" }));
  await screen.findByRole("heading", { name: "Gmail connected" });
  const panel = screen.getByRole("region", { name: "Dot integration" });
  expect(within(panel).getAllByText("Gmail connected")).toHaveLength(1);
  fireEvent.change(screen.getByLabelText("Dot email address"), {
    target: { value: "new@dotmail.com" },
  });
  fireEvent.click(screen.getByRole("button", { name: "Save and enable Dot" }));
  expect((await screen.findByRole("switch")).getAttribute("aria-checked")).toBe(
    "true",
  );
  expect(screen.getByText("new@dotmail.com")).toBeTruthy();
  expect(assign).not.toHaveBeenCalled();
});

it("verifies the project on a WebView without AbortSignal.any", async () => {
  const { assign } = await dotShell();
  await draft(45);
  vi.stubGlobal(
    "AbortSignal",
    Object.create(AbortSignal, { any: { value: undefined } }),
  );
  try {
    fireEvent.click(screen.getByRole("button", { name: "Yes" }));
    await card(45).findByText("Assigned to Dot");
    expect(assign).toHaveBeenCalledTimes(1);
  } finally {
    vi.unstubAllGlobals();
  }
});

it("keeps a draft on an unchanged issue refresh and removes all Dot controls on Off without focus", async () => {
  vi.useFakeTimers({ toFake: ["setInterval", "clearInterval"] });
  try {
    const { mail, assign } = await dotShell();
    await draft(41);
    fireEvent.click(screen.getByRole("button", { name: "Yes" }));
    await card(41).findByText("Assigned to Dot");
    await draft(45);
    await act(async () => vi.advanceTimersByTimeAsync(30_000));
    await waitFor(() =>
      expect(
        screen.getByRole<HTMLButtonElement>("button", { name: "Refresh" })
          .disabled,
      ).toBe(false),
    );
    expect(
      screen.getByLabelText<HTMLTextAreaElement>(/Instructions.*optional/u)
        .value,
    ).toContain("Check the last request");
    await mail.update(3, { recipient: "qa@dotmail.com", enabled: false });
    await act(async () => vi.advanceTimersByTimeAsync(30_000));
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
    expect(screen.queryByText("Assigned to Dot")).toBeNull();
    expect(screen.queryByRole("button", assignButton)).toBeNull();
    expect(assign).toHaveBeenCalledTimes(1);
  } finally {
    vi.useRealTimers();
  }
});

it("shows a restored block without offering assignment on Android and hides it on Off", async () => {
  const { api, mail } = await dotShell();
  const dot = { status: "unavailable" as const };
  const list = api.operatorIssues;
  const detail = api.getOperatorIssue;
  api.operatorIssues = async (...args) => {
    const page = await list(...args);
    return {
      ...page,
      items: page.items.map((row) => (row.id === 41 ? { ...row, dot } : row)),
    };
  };
  api.getOperatorIssue = async (...args) => ({
    ...(await detail(...args)),
    dot,
  });
  fireEvent.click(screen.getByRole("button", { name: "Refresh" }));
  await card(41).findByText("Dot · Unavailable");
  expect(card(41).queryByRole("button", assignButton)).toBeNull();
  fireEvent.click(card(41).getByRole("button"));
  await waitFor(() =>
    expect(screen.queryByText("#41")?.closest("li")).toBeFalsy(),
  );
  await screen.findByText("Dot · Unavailable");
  expect(screen.queryByRole("button", assignButton)).toBeNull();
  expect(screen.queryByText("Instructions for Dot")).toBeNull();
  await mail.update(3, { recipient: "qa@dotmail.com", enabled: false });
  await act(async () => window.dispatchEvent(new Event("focus")));
  expect(screen.queryByText("Dot · Unavailable")).toBeNull();
});

it.each([
  [/open issues All time/iu, "dashboardOpen", "1"],
  [/^\d+ New$/u, "attention", "created"],
  [/^\d+ Reopened$/u, "attention", "regressed"],
  [/^\d+ Events$/u, "activity", "received"],
] as const)(
  "keeps the snapshot when changing project and saving %s",
  async (name, marker, value) => {
    const scenario = createScenario("V21-list", Date.now());
    const save = vi.spyOn(scenario.library, "saveLibrary");
    render(<MobileShell {...scenario} />);
    fireEvent.click(await screen.findByRole("button", { name }));
    openTab("All projects, 6 projects");
    fireEvent.click(
      within(screen.getByRole("dialog")).getByRole("button", {
        name: "Librus Calendar PROD",
      }),
    );
    openTab("Save this view");
    openTab("Save view");
    await waitFor(() => expect(save).toHaveBeenCalledOnce());
    const view = save.mock.calls[0]![0].views[0]!;
    expect(validView(view)).toBe(true);
    const filters = new URLSearchParams(view.params);
    expect(filters.get("project")).toBe("A");
    expect(filters.get(marker)).toBe(value);
    expect(filters.get("asOf")).toBeTruthy();
    openTab("Views");
    expect(await screen.findByText(view.name)).toBeTruthy();
  },
);

async function openIssueFromList(id: number) {
  const shell = showShell("V21-list", (scenario) => {
    writeScope(scenario.profile.accountKey, {
      active: { kind: "all" },
      lastSingle: null,
      lastSet: [],
    });
  });
  openTab("Issues");
  await screen.findByText("#" + id);
  fireEvent.click(card(id).getByRole("button", { name: new RegExp("#" + id) }));
  await screen.findByRole("button", { name: "Issue actions" });
  return shell;
}

it("restores keyboard focus to the opened issue after returning from detail", async () => {
  const { back } = await openIssueFromList(319);
  back();
  await screen.findByText("#319");
  expect(document.activeElement).toBe(
    card(319).getByRole("button", { name: /generateTitle/u }),
  );
});

it.each([
  [319, 318],
  [318, 319],
])("returns to the adjacent issue after hiding #%i", async (id, adjacent) => {
  const { back } = await openIssueFromList(id);
  openTab("Issue actions");
  openTab("Hide on this device");
  back();
  back();
  await screen.findByText("#" + adjacent);
  expect(screen.queryByText("#" + id)).toBeNull();
  expect(document.activeElement).toBe(
    card(adjacent).getByRole("button", { name: new RegExp("#" + adjacent) }),
  );
});

it("focuses the list heading if the return read fails", async () => {
  const { back, api } = await openIssueFromList(319);
  vi.spyOn(api, "operatorIssues").mockRejectedValue(new Error("offline"));
  back();
  await screen.findByText(/Issues unavailable/u);
  expect(document.activeElement).toBe(
    screen.getByRole("heading", { name: "Open issues" }),
  );
});

it("preserves keyboard focus moved while the list is loading", async () => {
  const pending = Promise.withResolvers<void>();
  const { back, api } = await openIssueFromList(319);
  const list = api.operatorIssues;
  vi.spyOn(api, "operatorIssues").mockImplementation(async (...args) => {
    await pending.promise;
    return list(...args);
  });
  back();
  const filters = screen.getByRole("button", { name: "Filters" });
  filters.focus();
  await act(async () => pending.resolve());
  await screen.findByText("#319");
  expect(document.activeElement).toBe(filters);
});

it("dismisses Delete view before the options sheet or navigation on Android Back", async () => {
  const { back } = showShell();
  openTab("Views");
  fireEvent.click(
    await screen.findByRole("button", {
      name: "View options for Explicit project",
    }),
  );
  openTab("Delete view");
  expect(screen.getByText("Delete saved view?")).toBeTruthy();
  back();
  expect(screen.queryByText("Delete saved view?")).toBeNull();
  expect(screen.getByText("View options")).toBeTruthy();
  back();
  expect(screen.queryByRole("dialog")).toBeNull();
  expect(screen.getByText("Explicit project")).toBeTruthy();
});

it("dismisses the shared status prompt before the action sheet on Android Back", async () => {
  const { back, api } = await openIssueFromList(319);
  const mutate = vi.spyOn(api, "mutateIssue");
  openTab("Issue actions");
  const trigger = screen.getByRole("button", { name: "Mark as Resolved" });
  trigger.focus();
  fireEvent.click(trigger);
  expect(screen.getByText("Confirm shared status change")).toBeTruthy();
  back();
  expect(screen.queryByText("Confirm shared status change")).toBeNull();
  expect(document.activeElement).toBe(trigger);
  back();
  expect(screen.queryByRole("dialog")).toBeNull();
  expect(mutate).not.toHaveBeenCalled();
});

it("drops a hidden marker after a confirmed resolution and invalidates the dashboard count", async () => {
  const { account, back } = showShell("V21-list", ({ profile }) =>
    writeScope(profile.accountKey, {
      active: { kind: "all" },
      lastSingle: null,
      lastSet: [],
    }),
  );
  fireEvent.click(
    await screen.findByRole("button", { name: /open issues All time/iu }),
  );
  await screen.findByText("#319");
  expect(screen.getByRole("navigation").querySelector("b")?.textContent).toBe(
    "3",
  );
  fireEvent.click(card(319).getByRole("button", { name: /generateTitle/u }));
  fireEvent.click(await screen.findByRole("button", { name: "Issue actions" }));
  openTab("Hide on this device");
  expect(readAndroidArchive(account)).toHaveLength(1);
  openTab("Mark as Resolved");
  openTab("Confirm resolve");
  await waitFor(() => expect(readAndroidArchive(account)).toHaveLength(0));
  back();
  back();
  expect(screen.getByRole("navigation").querySelector("b")).toBeNull();
  await screen.findByText("#318");
  expect(document.activeElement).toBe(
    card(318).getByRole("button", { name: /#318/u }),
  );
  openTab("Settings");
  expect(await screen.findByText("0 hidden issues")).toBeTruthy();
  openTab("Issues");
  expect(await screen.findByText("#318")).toBeTruthy();
  expect(screen.queryByText("#319")).toBeNull();
  openTab("Filters");
  openTab("Resolved");
  openTab("Apply filters");
  await screen.findByText("#319");
  fireEvent.click(card(319).getByRole("button", { name: /generateTitle/u }));
  fireEvent.click(await screen.findByRole("button", { name: "Issue actions" }));
  const reopen = screen.getByRole("button", { name: "Reopen" });
  reopen.focus();
  fireEvent.click(reopen);
  openTab("Cancel");
  expect(document.activeElement).toBe(reopen);
  fireEvent.click(reopen);
  back();
  expect(document.activeElement).toBe(reopen);
  fireEvent.click(reopen);
  openTab("Confirm reopen");
  await screen.findByRole("button", { name: "Mark as Resolved" });
  back();
  back();
  await screen.findByText("No matching issues.");
  expect(document.activeElement).toBe(
    screen.getByRole("heading", { name: "Resolved (0)" }),
  );
  openTab("Settings");
  openTab("Issues");
  expect(await screen.findByText("#319")).toBeTruthy();
});

it("prunes an older generation in the loaded list but retains unseen hidden groups", async () => {
  const scenario = createScenario("V21-list", Date.now());
  const account = scenario.profile.accountKey;
  const unseen = "A#122@2020-01-01T00:00:00.000Z/1";
  const page = await scenario.api.operatorIssues(
    new URLSearchParams("scope=all&status=unresolved"),
    new AbortController().signal,
  );
  const issue = page.items.find((i) => i.id === 319)!;
  saveAndroidArchive(account, [
    unseen,
    issue.project.slug + "#319@" + issue.createdAt + "/0",
  ]);
  render(<MobileShell {...scenario} />);
  openTab("Issues");
  await screen.findByText("#319");
  await waitFor(() => expect(readAndroidArchive(account)).toEqual([unseen]));
});

it("clears the hidden issue on confirmed resolution even if the occurrence refresh fails", async () => {
  const scenario = createScenario("V21-list", Date.now());
  const { accountKey } = scenario.profile;
  render(<MobileShell {...scenario} />);
  openTab("Issues");
  await screen.findByText("#319");
  fireEvent.click(card(319).getByRole("button", { name: /generateTitle/u }));
  fireEvent.click(await screen.findByRole("button", { name: "Issue actions" }));
  openTab("Hide on this device");
  expect(readAndroidArchive(accountKey)).toHaveLength(1);
  const retry = vi
    .spyOn(scenario.api, "getOperatorIssue")
    .mockRejectedValue(new Error("Unavailable"));
  openTab("Mark as Resolved");
  openTab("Confirm resolve");
  await waitFor(() => expect(retry).toHaveBeenCalled());
  expect(readAndroidArchive(accountKey)).toEqual([]);
  expect(
    screen
      .getByRole("button", { name: "Hide on this device" })
      .hasAttribute("disabled"),
  ).toBe(true);
});
