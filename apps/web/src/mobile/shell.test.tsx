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
import type { AgentApi, AgentQueueItem } from "../api/agent-queue.js";
import { createApiClient } from "../api/client.js";
import { createMobileTransport, type MobileBridge } from "./transport.js";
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

const task: AgentQueueItem = {
  id: 8,
  revision: 1,
  issueId: 41,
  generation: 2,
  project: "A",
  environment: "prod",
  eventId: "e41-1",
  status: "queued",
  requestedBy: "Test operator",
  requestedAt: "2026-12-23T00:00:00.000Z",
  updatedAt: "2026-12-23T00:00:00.000Z",
  instructions: null,
  message: null,
  leaseUntil: null,
  evidenceAvailable: true,
  issueAvailable: true,
  title: "Connection timed out",
  occurrenceCount: 3,
};

function openMenuScreen(name: string) {
  fireEvent.click(screen.getByRole("button", { name: "Open menu" }));
  fireEvent.click(screen.getByRole("button", { name }));
}

it("opens the exact queued occurrence and restores the queue page, filter and project set on Back", async () => {
  const queue = vi.fn<AgentApi["agentQueue"]>(async (params) => ({
    v: 1,
    items: params.has("after") ? [task] : [{ ...task, id: 7 }],
    nextAfter: params.has("after") ? null : 7,
  }));
  const readEvent = vi.fn();
  const change = vi.fn<AgentApi["changeAgentTask"]>();
  const { back } = showShell("S3", ({ api, profile }) => {
    writeScope(profile.accountKey, {
      active: { kind: "set", slugs: ["A", "B"] },
      lastSingle: "C",
      lastSet: ["A", "B"],
    });
    api.agentQueue = queue;
    api.changeAgentTask = change;
    readEvent.mockImplementation(api.getIssueEvent);
    api.getIssueEvent = readEvent;
    const read = api.getOperatorIssue;
    api.getOperatorIssue = async (...args) => ({
      ...(await read(...args)),
      agentTask: task,
    });
  });
  await screen.findByRole("region", { name: "Event trend" });
  openMenuScreen("Agent queue");
  await screen.findByRole("button", { name: "Next page" });
  expect(queue.mock.calls[0]![0].getAll("project")).toEqual(["A", "B"]);
  fireEvent.change(screen.getByRole("combobox"), {
    target: { value: "queued" },
  });
  fireEvent.click(await screen.findByRole("button", { name: "Next page" }));
  fireEvent.click(
    await screen.findByRole("button", { name: /Open occurrence.*#41/u }),
  );
  await screen.findByRole("button", { name: "Remove from queue" });
  expect(readEvent).toHaveBeenCalledWith(
    41,
    "e41-1",
    expect.anything(),
    task.id,
  );
  expect(
    screen
      .getByRole("button", { name: /Event ID: e41-1/u })
      .getAttribute("aria-pressed"),
  ).toBe("true");
  back();
  await screen.findByRole("button", { name: "First page" });
  const restored = queue.mock.calls.at(-1)![0];
  expect(restored.getAll("project")).toEqual(["A", "B"]);
  expect(restored.get("status")).toBe("queued");
  expect(restored.get("after")).toBe("7");
  fireEvent.click(screen.getByRole("button", { name: "Back" }));
  await screen.findByRole("region", { name: "Event trend" });
  expect(change).not.toHaveBeenCalled();
});

it("refreshes the Android queue if Back precedes the cancellation response", async () => {
  const pending = Promise.withResolvers<AgentQueueItem>();
  const cancelled = {
    ...task,
    status: "cancelled" as const,
    revision: task.revision + 1,
  };
  let current = task;
  const { back } = showShell("S3", ({ api }) => {
    api.agentQueue = async () => ({ v: 1, items: [current], nextAfter: null });
    const read = api.getOperatorIssue;
    api.getOperatorIssue = async (...args) => ({
      ...(await read(...args)),
      agentTask: current,
    });
    api.changeAgentTask = async () => {
      current = await pending.promise;
      return current;
    };
  });
  openMenuScreen("Agent queue");
  fireEvent.click(
    await screen.findByRole("button", { name: /Open occurrence.*#41/u }),
  );
  await screen.findByRole("button", { name: "Remove from queue" });
  fireEvent.click(screen.getByRole("button", { name: "Issue actions" }));
  fireEvent.click(screen.getByRole("button", { name: "Resolve" }));
  expect(screen.getByRole("alertdialog").textContent).toContain(
    "cancels any active agent task",
  );
  fireEvent.click(screen.getByRole("button", { name: "Cancel" }));
  fireEvent.click(screen.getByRole("button", { name: "Remove from queue" }));
  back();
  await screen.findByText("Agent · Queued");
  await act(async () => pending.resolve(cancelled));
  await screen.findByText("Agent · Cancelled");
});

it.each([task.eventId, "e41"])(
  "requires an explicit choice to open a reused event ID %s from a stale queue row",
  async (eventId) => {
    const readEvent = vi.fn();
    showShell("S3", ({ api, profile }) => {
      writeScope(profile.accountKey, {
        active: { kind: "single", slug: "A" },
        lastSingle: "A",
        lastSet: [],
      });
      api.agentQueue = async () => ({
        v: 1,
        items: [{ ...task, eventId }],
        nextAfter: null,
      });
      const read = api.getIssueEvent;
      // History has a replacement with the same SDK ID. The task-bound lookup
      // returns 404 for the expired original, while an unbound lookup finds it.
      readEvent.mockImplementation(
        async (
          id: number,
          eventId: string,
          signal: AbortSignal,
          taskId?: number,
        ) => (taskId === task.id ? null : read(id, eventId, signal)),
      );
      api.getIssueEvent = readEvent;
    });
    openMenuScreen("Agent queue");
    fireEvent.click(
      await screen.findByRole("button", { name: /Open occurrence.*#41/u }),
    );
    await screen.findByRole("heading", {
      name: "Occurrence no longer retained",
    });
    expect(readEvent).toHaveBeenCalledExactlyOnceWith(
      41,
      eventId,
      expect.anything(),
      task.id,
    );
    expect(screen.queryByRole("button", { pressed: true })).toBeNull();
    fireEvent.click(
      screen.getByRole("button", { name: "Open latest retained occurrence" }),
    );
    await screen.findByRole("button", { name: /Selected.*Event ID: e41$/u });
    expect(readEvent).toHaveBeenLastCalledWith(41, "e41", expect.anything());
    fireEvent.click(screen.getByRole("button", { name: /Event ID: e41-1$/u }));
    await screen.findByRole("button", { name: /Selected.*Event ID: e41-1$/u });
    expect(readEvent).toHaveBeenLastCalledWith(41, "e41-1", expect.anything());
    fireEvent.click(screen.getByRole("button", { name: /Event ID: e41$/u }));
    await screen.findByRole("button", { name: /Selected.*Event ID: e41$/u });
    expect(readEvent).toHaveBeenLastCalledWith(41, "e41", expect.anything());
  },
);

it("opens the retained group for expired evidence and accepts a new decision with an explicitly picked older occurrence", async () => {
  const expired = {
    ...task,
    status: "cancelled" as const,
    evidenceAvailable: false,
    eventId: "gone",
  };
  const next = { ...task, id: task.id + 1 };
  const change = vi.fn<AgentApi["changeAgentTask"]>().mockResolvedValue(next);
  showShell("S3", ({ api, profile }) => {
    writeScope(profile.accountKey, {
      active: { kind: "single", slug: "A" },
      lastSingle: "A",
      lastSet: [],
    });
    api.agentQueue = async () => ({ v: 1, items: [expired], nextAfter: null });
    api.changeAgentTask = change;
    const { getOperatorIssue, getIssueEvent, operatorHistory } = api;
    api.getOperatorIssue = async (...args) => ({
      ...(await getOperatorIssue(...args)),
      agentTask: change.mock.calls.length ? next : expired,
    });
    api.operatorHistory = async (...args) => {
      const page = await operatorHistory(...args);
      return {
        ...page,
        items: page.items.map((row) =>
          row.id === task.eventId ? { ...row, issueGeneration: 1 } : row,
        ),
      };
    };
    api.getIssueEvent = async (...args) => {
      const event = await getIssueEvent(...args);
      return event?.eventId === task.eventId
        ? { ...event, issueGeneration: 1 }
        : event;
    };
  });
  openMenuScreen("Agent queue");
  fireEvent.click(
    await screen.findByRole("button", { name: /Open issue.*#41/u }),
  );
  await screen.findByRole("button", { name: /Selected.*Event ID: e41$/u });
  expect(screen.getByText(/Occurrence no longer retained/u)).toBeTruthy();
  fireEvent.click(screen.getByRole("button", { name: /Event ID: e41-1/u }));
  await screen.findByRole("button", { name: /Selected.*Event ID: e41-1/u });
  expect(change).not.toHaveBeenCalled();
  fireEvent.click(screen.getByRole("button", { name: "Send to agent" }));
  await screen.findByText("Agent · Queued");
  expect(change).toHaveBeenCalledExactlyOnceWith(41, expect.any(String), {
    action: "enqueue",
    eventId: task.eventId,
    previousTaskId: task.id,
  });
});

it("sends a list occurrence, refreshes the badge and takes only the project and environment into the queue", async () => {
  const request = vi.fn<MobileBridge["request"]>(async ({ method }) => ({
    status: 200,
    headers: { "content-type": "application/json" },
    body: JSON.stringify(
      method === "POST"
        ? { v: 1, task: { ...task, eventId: "e41" } }
        : { v: 1, items: [], nextAfter: null },
    ),
  }));
  const transport = createMobileTransport({ request }, vi.fn());
  transport.activate("test", "current-view");
  const client = createApiClient(transport.fetch, "google");
  const { back } = showShell("S3", ({ api, profile }) => {
    writeScope(profile.accountKey, {
      active: { kind: "single", slug: "A" },
      lastSingle: "A",
      lastSet: [],
    });
    api.agentQueue = client.agentQueue!;
    api.changeAgentTask = client.changeAgentTask!;
    const read = api.operatorIssues;
    api.operatorIssues = async (...args) => {
      const page = await read(...args);
      return {
        ...page,
        items: page.items.map((row) => ({
          ...row,
          agentStatus: request.mock.calls.length ? task.status : null,
        })),
      };
    };
  });
  const environments = await screen.findByRole("region", {
    name: "Environments",
  });
  fireEvent.click(within(environments).getByText("Environments"));
  fireEvent.click(
    within(environments).getByRole("button", { name: /^A prod Reopened /u }),
  );
  fireEvent.click(await screen.findByRole("button", { name: "Send to agent" }));
  expect(await screen.findByText("Agent · Queued")).toBeTruthy();
  expect(request).toHaveBeenCalledExactlyOnceWith({
    view: "current-view",
    method: "POST",
    path: "/api/issues/41/agent",
    headers: {
      accept: "application/json",
      "content-type": "application/json",
      "if-match": expect.stringMatching(/^"[A-Za-z0-9_-]{43}"$/u),
    },
    body: JSON.stringify({ action: "enqueue", eventId: "e41" }),
  });
  expect(screen.queryByRole("button", { name: "Send to agent" })).toBeNull();
  fireEvent.click(screen.getByRole("button", { name: "Agent queue" }));
  await screen.findByText("No agent tasks match this selection.");
  expect(request.mock.calls[1]![0]).toMatchObject({
    method: "GET",
    path: "/api/operator/agent-queue?project=A&environment=prod",
    view: "current-view",
  });
  back();
  await screen.findByRole("heading", { name: /Reopened issues/u });
  expect(await screen.findByText("Agent · Queued")).toBeTruthy();
});

it("keeps a failed Android send visible after a competing request replaces the row", async () => {
  const change = vi
    .fn<AgentApi["changeAgentTask"]>()
    .mockRejectedValue(new Error("Conflict"));
  showShell("S3", ({ api, profile }) => {
    writeScope(profile.accountKey, {
      active: { kind: "single", slug: "A" },
      lastSingle: "A",
      lastSet: [],
    });
    api.changeAgentTask = change;
    const read = api.operatorIssues;
    api.operatorIssues = async (...args) => {
      const page = await read(...args);
      return {
        ...page,
        items: page.items.map((row) => ({
          ...row,
          agentStatus: change.mock.calls.length ? task.status : null,
        })),
      };
    };
  });
  const environments = await screen.findByRole("region", {
    name: "Environments",
  });
  fireEvent.click(within(environments).getByText("Environments"));
  fireEvent.click(
    within(environments).getByRole("button", { name: /^A prod Reopened /u }),
  );
  fireEvent.click(await screen.findByRole("button", { name: "Send to agent" }));
  await screen.findByText("Agent · Queued");
  expect(screen.queryByRole("button", { name: "Send to agent" })).toBeNull();
  expect(screen.getByRole("alert").textContent).toContain(
    "Queue change unconfirmed for issue #41",
  );
  fireEvent.click(screen.getByRole("button", { name: "Dismiss" }));
  expect(screen.queryByRole("alert")).toBeNull();
  expect(change).toHaveBeenCalledTimes(1);
});

it.each(["offline", "disabled", "all"] as const)(
  "prevents direct sends from the %s list",
  async (state) => {
    const change = vi.fn<AgentApi["changeAgentTask"]>();
    showShell("S3", (context) => {
      writeScope(context.profile.accountKey, {
        active:
          state === "all" ? { kind: "all" } : { kind: "single", slug: "A" },
        lastSingle: "A",
        lastSet: [],
      });
      context.online = state !== "offline";
      const { api } = context;
      api.changeAgentTask = change;
      const read = api.listProjects;
      if (state === "disabled")
        api.listProjects = async (signal) => {
          const projects = await read(signal);
          return {
            ...projects,
            items: projects.items.map((item) => ({ ...item, enabled: false })),
          };
        };
    });
    openMenuScreen("Issues");
    await screen.findByText("Sync failed 43");
    const sends = screen.queryAllByRole<HTMLButtonElement>("button", {
      name: "Send to agent",
    });
    if (state === "offline") {
      expect(sends.length).toBeGreaterThan(0);
      expect(sends.every((button) => button.disabled)).toBe(true);
    } else expect(sends).toHaveLength(0);
    if (state !== "all") {
      fireEvent.click(screen.getByText("Connection timed out"));
      const send = await screen.findByRole<HTMLButtonElement>("button", {
        name: "Send to agent",
      });
      expect(send.disabled).toBe(true);
    }
    expect(change).not.toHaveBeenCalled();
  },
);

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
  v: 1,
  available: true,
  sender: "operator@test.invalid",
  recipient: "receiver@dotmail.com",
  connected: false,
  canConnect: false,
  setupUrl: "https://sentrybox.intexuraos.cloud/?settings=django",
  bindingVersion: 3,
  mode: "off",
  notifyByDefault: false,
  reason: null,
  lastTest: null,
};

it("opens Django settings through the native browser without passing a URL or account data", async () => {
  const open = vi.fn(async () => {});
  const get = vi.fn<typeof fetch>(async () => Response.json(disconnected));
  showShell("S3", ({ api, native }) => {
    native.openDotmailSettings = open;
    api.dotmail = createApiClient(get, "google").dotmail!;
  });
  openMenuScreen("Account and settings");
  fireEvent.click(await screen.findByText("Django"));
  fireEvent.click(await screen.findByRole("button", { name: "Connect Gmail" }));
  expect(open).toHaveBeenCalledExactlyOnceWith();
  expect(get).toHaveBeenCalledTimes(1);
});

it("shows owner delivery independently of queue status, checking it again on demand", async () => {
  let reads = 0;
  showShell("S3", ({ api }) => {
    api.agentQueue = async () => ({
      v: 1,
      items: [{ ...task, project: "C" }],
      nextAfter: null,
    });
    api.dotmail = createApiClient(async (input) => {
      if (input === "/api/operator/dotmail") return Response.json(disconnected);
      if (input !== "/api/operator/dotmail/tasks/8") throw new Error();
      const pending = reads++ === 0;
      return Response.json({
        v: 1,
        delivery: {
          deliveryId: "12345678-1234-4234-8123-123456789012",
          attempt: 1,
          bindingVersion: 1,
          taskId: 8,
          revision: 1,
          status: pending ? "pending" : "accepted",
          sentAt: pending ? null : task.requestedAt,
          reason: null,
          nextAttemptAt: null,
          gmailId: pending ? null : "synthetic",
        },
      });
    }, "google").dotmail!;
  });
  openMenuScreen("Agent queue");
  await screen.findByText("Pending");
  fireEvent.click(screen.getByRole("button", { name: "Check delivery" }));
  await screen.findByText("Gmail accepted");
  expect(screen.getByText("Agent · Queued")).toBeTruthy();
  expect(screen.queryByRole("button", { name: "Preview email" })).toBeNull();
});

function response(value: object) {
  return {
    status: 200,
    body: JSON.stringify(value),
    headers: { "content-type": "application/json" },
  };
}

it("opens an issue without dispatching a full page of delivery reads to the native bridge", async () => {
  const root = "/api/operator/dotmail";
  const detail = "/api/issues/41?view=operator";
  const calls: string[] = [];
  const release = Promise.withResolvers<void>();
  const items = Array.from({ length: 100 }, (_, i) => ({
    ...task,
    id: task.id + i,
    issueId: task.issueId + i,
  }));
  showShell("S3", ({ api, profile }) => {
    writeScope(profile.accountKey, {
      active: { kind: "single", slug: "A" },
      lastSingle: "A",
      lastSet: [],
    });
    const read = api.getOperatorIssue;
    const transport = createMobileTransport(
      {
        async request({ path }) {
          if (path === root) return response(disconnected);
          if (path.startsWith("/api/operator/agent-queue?"))
            return response({ v: 1, items, nextAfter: null });
          calls.push(path);
          await release.promise;
          if (path === detail) return response(await read(41));
          if (path.startsWith(root + "/tasks/"))
            return response({ v: 1, delivery: null });
          throw new Error("Unexpected request");
        },
      },
      vi.fn(),
    );
    transport.activate(profile.accountKey);
    const client = createApiClient(transport.fetch, "google");
    api.agentQueue = client.agentQueue!;
    api.getOperatorIssue = client.getOperatorIssue;
    api.dotmail = client.dotmail!;
  });
  openMenuScreen("Agent queue");
  await screen.findByText("Open occurrence for issue #140");
  expect(calls[0]).toBe(root + "/tasks/8");
  fireEvent.click(screen.getByText("Open occurrence for issue #41"));
  await vi.waitFor(() => expect(calls).toContain(detail));
  const ahead = calls.indexOf(detail);
  expect(ahead).toBeLessThanOrEqual(3);
  await act(async () => release.resolve());
  await screen.findByRole("button", { name: /Event ID: e41-1/u });
  expect(calls).toHaveLength(ahead + 1);
});

it.each([200, 409])("Android issue notification %i", async (status) => {
  const root = "/api/operator/dotmail";
  let saved = false;
  let version = 3;
  const previewId = "x".repeat(43);
  const request = vi.fn<MobileBridge["request"]>(async ({ path }) => {
    if (path === root)
      return response({
        v: 1,
        available: true,
        sender: "operator@test.invalid",
        recipient: "receiver@dotmail.com",
        connected: true,
        canConnect: false,
        setupUrl: "https://sentrybox.intexuraos.cloud/?settings=django",
        bindingVersion: version,
        mode: "active",
        notifyByDefault: false,
        reason: null,
        lastTest: null,
      });
    if (path === root + "/preview")
      return response({
        v: 1,
        previewId,
        expiresAt: new Date(Date.parse(task.updatedAt) + 300000).toISOString(),
        notice: {
          issueId: 41,
          generation: 2,
          project: "A",
          projectName: "Store",
          environment: "prod",
          eventId: "e41",
          occurredAt: task.requestedAt,
          previewedAt: task.updatedAt,
          occurrenceCount: 3,
          release: null,
          description: "Android test",
          instructions: null,
          exceptionType: null,
        },
      });
    if (path !== "/api/issues/41/agent") throw new Error();
    if (status === 409) {
      version = 4;
      return { ...response({ error: { code: "conflict" } }), status };
    }
    saved = true;
    return response({ v: 1, task: { ...task, eventId: "e41" } });
  });
  const transport = createMobileTransport({ request }, vi.fn());
  transport.activate("test", "current-view");
  const client = createApiClient(transport.fetch, "google");
  showShell("S3", ({ api, profile }) => {
    writeScope(profile.accountKey, {
      active: { kind: "single", slug: "A" },
      lastSingle: "A",
      lastSet: [],
    });
    api.dotmail = client.dotmail!;
    api.changeAgentTask = client.changeAgentTask!;
    const read = api.operatorIssues;
    api.operatorIssues = async (...args) => {
      const page = await read(...args);
      return {
        ...page,
        items: page.items.map((row) => ({
          ...row,
          agentStatus: saved ? task.status : null,
        })),
      };
    };
  });
  const environments = await screen.findByRole("region", {
    name: "Environments",
  });
  fireEvent.click(within(environments).getByText("Environments"));
  fireEvent.click(
    within(environments).getByRole("button", { name: /^A prod Reopened /u }),
  );
  fireEvent.click(await screen.findByLabelText("Notify Django"));
  fireEvent.click(screen.getByRole("button", { name: "Preview email" }));
  fireEvent.click(
    await screen.findByRole("button", { name: "Send to agent and notify" }),
  );
  if (status === 409) {
    await screen.findByText(/Gmail connection.*new preview/i);
    expect(screen.queryByText(/Queue change unconfirmed/)).toBeNull();
    expect(request.mock.calls.map(([r]) => r.path)).toEqual([
      root,
      root + "/preview",
      "/api/issues/41/agent",
      root,
    ]);
    return;
  }
  await screen.findByText("Agent · Queued");
  await screen.findByText(/Notification requested for issue #41/);
  const calls = request.mock.calls.map(([r]) => r);
  expect(calls.map((r) => r.path)).toEqual([
    root,
    root + "/preview",
    "/api/issues/41/agent",
  ]);
  expect(calls[1]!.headers["if-match"]).toMatch(/^".{43}"$/);
  expect(calls[2]!.headers["if-match"]).toBe(calls[1]!.headers["if-match"]);
  expect(JSON.parse(calls[2]!.body!)).toEqual({
    action: "enqueue",
    eventId: "e41",
    notifyDjango: { bindingVersion: 3, previewId },
  });
});
