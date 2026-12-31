import { resultSummary } from "./issue-list.js";
import { operatorParams, statusOptions, windows } from "../issue-query.js";

import { ApiRequestError } from "../api/client.js";
import {
  act,
  fireEvent,
  cleanup,
  render,
  screen,
  waitFor,
  within,
} from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { createFixtureApi } from "../api/fixture-api.js";
import { App } from "../app.js";
import { archiveKey } from "../local-archive.js";
import {
  preferenceKey,
  readPreferences,
  savePreferences,
} from "../preferences.js";

function updateArchive(archive: readonly string[]) {
  storeArchive(archive)();
}

function storeArchive(archive: readonly string[]) {
  const key = preferenceKey("live");
  const oldValue = localStorage.getItem(key);
  expect(savePreferences("live", { ...readPreferences("live"), archive })).toBe(
    true,
  );
  const event = new StorageEvent("storage", {
    key,
    oldValue,
    newValue: localStorage.getItem(key),
    storageArea: localStorage,
  });
  return () => fireEvent(window, event);
}

describe("project-first issue list", () => {
  beforeEach(() => {
    vi.setSystemTime(new Date("2026-07-30T12:00:00.000Z"));
    window.history.replaceState({}, "", "/");
  });

  afterEach(() => {
    cleanup();
    localStorage.clear();
    vi.useRealTimers();
    vi.restoreAllMocks();
  });

  it.each([
    "all&status=resolved",
    "resolved&status=all",
    "archived&status=all",
    "all&status=archived",
    "archived&status=unresolved",
    "unresolved&status=archived",
    "resolved&status=resolved",
    "unknown&status=all",
  ])(
    "blocks ambiguous status %s before reading or enabling actions until the operator corrects it",
    async (raw) => {
      const base = createFixtureApi();
      const operatorIssues = vi.fn(base.operatorIssues);
      const mutateIssue = vi.fn(base.mutateIssue);
      const query = "?project=intexuraos&status=" + raw;
      window.history.replaceState({}, "", "/" + query);
      render(<App api={{ ...base, operatorIssues, mutateIssue }} />);
      await screen.findByRole("heading", { name: "Issues" });
      expect(operatorIssues).not.toHaveBeenCalled();
      expect(location.search).toBe(query);
      expect(screen.getByRole("alert").textContent).toMatch(
        /Choose one issue status/,
      );
      const choices = within(
        screen.getByRole("group", { name: "Issue status" }),
      );
      expect(choices.queryByRole("button", { pressed: true })).toBeNull();
      expect(
        screen.queryByRole("checkbox", { name: /Select issue/ }),
      ).toBeNull();
      expect(screen.queryByRole("button", { name: /^Resolve \d/ })).toBeNull();
      await userEvent.click(choices.getByRole("button", { name: "Open" }));
      await typeErrorLink(41);
      expect(operatorIssues).toHaveBeenCalledTimes(1);
      expect(operatorIssues.mock.calls[0]![0].getAll("status")).toEqual([
        "unresolved",
      ]);
      expect(new URLSearchParams(location.search).getAll("status")).toEqual([
        "unresolved",
      ]);
      expect(screen.queryByRole("alert")).toBeNull();
      expect(mutateIssue).not.toHaveBeenCalled();
    },
  );

  it("T06 opens the first issue and its latest event with one click", async () => {
    render(<App api={createFixtureApi()} />);
    const link = await typeErrorLink(41);
    expect(document.querySelector(".queue-row a")).toBe(link);
    expect(location.search).toBe("?scope=all&status=unresolved");
    expect(screen.getByText("Select one project to make changes")).toBeTruthy();
    await userEvent.click(link);
    expect(new URLSearchParams(location.search).get("issue")).toBe("41");
    await screen.findAllByText(/fixture-41-0/);
  });
  it.each([
    ["project=intexuraos&query=%2fcheckout", "%2Fcheckout"],
    ["query=%2Fcheckout", "%2Fcheckout"],
    ["query=%252Fcheckout", "%252Fcheckout"],
    ["query=/checkout&code=%2Fignored", "/checkout"],
  ])(
    "T02.1 preserves slash validation during initial list canonicalization for %s",
    async (input, expected) => {
      window.history.replaceState({}, "", "/?" + input);
      render(<App api={createFixtureApi()} />);
      await screen.findByRole("heading", { name: /^Issues$/u });
      expect(location.search).toContain("query=" + expected);
      expect(location.search).not.toContain("code=");
    },
  );

  it("T06 keeps filter-only links in All from the first request", async () => {
    window.history.replaceState({}, "", "/?level=error");
    const api = createFixtureApi();
    const operatorIssues = vi.fn(api.operatorIssues);
    render(<App api={{ ...api, operatorIssues }} />);
    await typeErrorLink(41);
    expect(operatorIssues.mock.calls[0]![0].toString()).toBe(
      "scope=all&level=error&status=unresolved",
    );
  });

  it("clears dependent filters when the active project changes", async () => {
    window.history.replaceState(
      {},
      "",
      "/?project=intexuraos&status=unresolved&level=error&sort=events-desc",
    );
    render(<App api={createFixtureApi()} />);
    expect(
      await screen.findByRole("heading", { name: "Issues" }),
    ).not.toBeNull();

    await userEvent.click(
      screen.getByRole("button", { name: /^Billing Portal\b/ }),
    );

    await waitFor(() =>
      expect(window.location.search).toBe(
        "?project=billing-portal&status=unresolved",
      ),
    );
    expect(
      await screen.findByRole("link", {
        name: /Invoice export failed during PDF rendering$/,
      }),
    ).not.toBeNull();
  });

  it("sends project-scoped filter values to the API and exposes removable chips", async () => {
    window.history.replaceState(
      {},
      "",
      "/?project=intexuraos&status=unresolved",
    );
    const base = createFixtureApi();
    const operatorIssues = vi.fn(base.operatorIssues);
    render(<App api={{ ...base, operatorIssues }} />);
    await typeErrorLink(41);

    await userEvent.click(screen.getByRole("button", { name: "Filters" }));
    await userEvent.click(screen.getByRole("checkbox", { name: /warn/i }));
    expect(window.location.search).not.toContain("level=warn");
    await userEvent.click(screen.getByRole("button", { name: "Show issues" }));

    await waitFor(() => {
      const query = operatorIssues.mock.calls.at(-1)?.[0];
      expect(query?.get("project")).toBe("intexuraos");
      expect(query?.get("level")).toBe("warn");
    });
    expect(window.location.search).toContain("level=warn");
    expect(screen.getByRole("button", { name: "Filters 1" })).toBeTruthy();
    expect(screen.getByRole("button", { name: /warn/i })).not.toBeNull();
    expect(
      await screen.findByRole("link", {
        name: /Message delivery returned an invalid response$/,
      }),
    ).not.toBeNull();
  });

  it("sorts the complete filtered project scope by event count", async () => {
    window.history.replaceState(
      {},
      "",
      "/?project=intexuraos&status=unresolved",
    );
    render(<App api={createFixtureApi()} />);
    await typeErrorLink(41);

    await userEvent.selectOptions(
      screen.getByRole("combobox", { name: "Sort issues" }),
      "events-asc",
    );

    await waitFor(() => {
      const links =
        document.querySelectorAll<HTMLAnchorElement>(".issue-table-link");
      expect(links[0]?.textContent).toContain(
        "Message delivery returned an invalid response",
      );
      expect(links[1]?.href).toContain("issue=45");
      expect(links[3]?.href).toContain("issue=41");
      expect(links[3]?.textContent).toContain(
        "TypeError: Cannot read properties of undefined",
      );
    });
    expect(window.location.search).toContain("sort=events-asc");
  });

  it("persists the All status in the URL without sending it to the API", async () => {
    function expectSelectedStatus(name: string) {
      const group = screen.getByRole("group", { name: "Issue status" });
      const selected = within(group).getByRole("button", { pressed: true });
      expect(selected.getAttribute("aria-label")).toBe(name);
      expect(group.querySelectorAll("svg")).toHaveLength(1);
      expect(selected.querySelector('svg[aria-hidden="true"]')).not.toBeNull();
    }

    window.history.replaceState(
      {},
      "",
      "/?project=intexuraos&status=unresolved",
    );
    const base = createFixtureApi();
    const operatorIssues = vi.fn(base.operatorIssues);
    const view = render(<App api={{ ...base, operatorIssues }} />);
    await typeErrorLink(41);

    expectSelectedStatus("Open");
    await userEvent.click(screen.getByRole("button", { name: "All" }));

    await waitFor(() =>
      expect(window.location.search).toBe("?project=intexuraos&status=all"),
    );
    expect(operatorIssues.mock.calls.at(-1)?.[0].has("status")).toBe(false);
    expectSelectedStatus("All");

    view.unmount();
    const reloaded = createFixtureApi();
    const reloadedListIssues = vi.fn(reloaded.operatorIssues);
    render(<App api={{ ...reloaded, operatorIssues: reloadedListIssues }} />);
    await typeErrorLink(41);
    expectSelectedStatus("All");
    expect(reloadedListIssues.mock.calls.at(-1)?.[0].has("status")).toBe(false);
  });

  it("canonicalizes unsupported list state from a shared URL", async () => {
    window.history.replaceState(
      {},
      "",
      "/?project=intexuraos&status=broken&sort=unknown&cursor=stale",
    );
    const base = createFixtureApi();
    const operatorIssues = vi.fn(base.operatorIssues);
    render(<App api={{ ...base, operatorIssues }} />);

    await typeErrorLink(41);

    expect(window.location.search).toBe(
      "?project=intexuraos&status=unresolved",
    );
    expect(
      screen.getByRole<HTMLSelectElement>("combobox", {
        name: "Sort issues",
      }).value,
    ).toBe("last-desc");
    expect(operatorIssues.mock.calls.at(-1)?.[0].has("limit")).toBe(false);
  });

  it("debounces search and keeps the project constraint", async () => {
    window.history.replaceState(
      {},
      "",
      "/?project=intexuraos&status=unresolved",
    );
    const base = createFixtureApi();
    const operatorIssues = vi.fn(base.operatorIssues);
    render(<App api={{ ...base, operatorIssues }} />);
    await typeErrorLink(41);

    await userEvent.type(
      screen.getByRole("searchbox", { name: "Search issues" }),
      "timeout",
    );

    await waitFor(() =>
      expect(window.location.search).toContain("query=timeout"),
    );
    expect(
      await screen.findByRole("link", {
        name: /TimeoutError: upstream request exceeded 10s$/,
      }),
    ).not.toBeNull();
    const query = operatorIssues.mock.calls.at(-1)?.[0];
    expect(query?.get("project")).toBe("intexuraos");
  });
});

async function typeErrorLink(id: number) {
  const links = await screen.findAllByRole("link", {
    name: /TypeError: Cannot read properties of undefined$/,
  });
  const link = links.find(
    (el) =>
      new URL((el as HTMLAnchorElement).href).searchParams.get("issue") ===
      String(id),
  );
  if (!link) throw new Error("Expected stable TypeError identity");
  return link;
}
describe("T12 empty queue and recovery", () => {
  const engine = {
    id: "1",
    name: "IntexuraOS",
    slug: "intexuraos",
    enabled: true,
  };
  const path = "/?project=intexuraos&status=unresolved";
  const waiting = "Waiting for your first event";
  const retention = "No events in the retention period";
  const titles = [
    "Loading projects…",
    "Loading issues…",
    "Projects are unavailable",
    "Unable to load issues",
    "Checking integration…",
    "Unable to verify integration",
    "Project unavailable",
    "Connect your first application",
    "No projects available",
    "No active projects",
    "Loaded issues are hidden on this browser",
    "No hidden issues in these results",
    waiting,
    retention,
    "No open issues",
    "No issues match these filters",
  ];
  const button = (name: string) =>
    within(screen.getByRole("main")).getByRole("button", { name });
  async function expectState(title: string, role = "heading") {
    const element = await screen.findByRole(role, { name: title });
    expect(element.hidden).toBe(false);
    for (const other of titles)
      if (title !== other) expect(screen.queryByText(other)).toBeNull();
    if (role === "alert")
      expect(screen.queryByText("No open issues")).toBeNull();
  }
  async function emptyApi() {
    const api = createFixtureApi();
    const page = await api.operatorIssues(
      new URLSearchParams("project=intexuraos&status=unresolved"),
      new AbortController().signal,
    );
    const empty = { ...page, items: [] };
    const operatorIssues = vi
      .fn<typeof api.operatorIssues>()
      .mockResolvedValue(empty);
    const ingestState = vi
      .fn<NonNullable<typeof api.ingestState>>()
      .mockResolvedValue("waiting");
    return {
      api: { ...api, operatorIssues, ingestState },
      operatorIssues,
      ingestState,
      page,
    };
  }
  beforeEach(() => {
    window.history.replaceState({}, "", path);
  });
  afterEach(() => {
    cleanup();
    localStorage.clear();
    vi.restoreAllMocks();
  });

  it.each([
    ["listProjects", "Loading projects…", "Projects are unavailable"],
    ["operatorIssues", "Loading issues…", "Unable to load issues"],
  ] as const)(
    "T12.1 %s waits, reports failure and retries the failed read",
    async (method, pending, title) => {
      const base = createFixtureApi();
      const held = Promise.withResolvers<never>();
      const listProjects = vi.fn(base.listProjects);
      const operatorIssues = vi.fn(base.operatorIssues);
      const failed = method === "listProjects" ? listProjects : operatorIssues;
      failed.mockReturnValueOnce(held.promise);
      render(<App api={{ ...base, listProjects, operatorIssues }} />);
      await expectState(pending, "status");
      expect(
        screen.queryByRole("button", { name: "Create project" }),
      ).toBeNull();
      await act(async () => held.reject(new Error("offline")));
      await expectState(title, "alert");
      await userEvent.click(button("Retry"));
      await typeErrorLink(41);
      expect(failed).toHaveBeenCalledTimes(2);
      expect(
        method === "listProjects" ? operatorIssues : listProjects,
      ).toHaveBeenCalledTimes(1);
      expect(screen.queryByRole("alert")).toBeNull();
    },
  );

  it.each([
    ["Connect your first application", true, "Create project"],
    ["No projects available", false, "Refresh projects"],
  ] as const)("T12.1 %s", async (title, canCreate, action) => {
    window.history.replaceState({}, "", "/");
    const api = createFixtureApi();
    const listProjects = vi
      .fn(api.listProjects)
      .mockResolvedValueOnce({ items: [], canCreate });
    render(<App api={{ ...api, listProjects }} />);
    await expectState(title);
    if (!canCreate) {
      expect(screen.getByText(/Ask your installation operator/)).toBeTruthy();
      expect(
        screen.queryByRole("button", { name: "Create project" }),
      ).toBeNull();
      expect(screen.queryByLabelText("Provisioning token")).toBeNull();
    }
    await userEvent.click(button(action));
    if (canCreate) {
      expect(screen.getByRole("dialog", { name: "New project" })).toBeTruthy();
      expect(screen.getByLabelText("Provisioning token")).toBeTruthy();
    } else await typeErrorLink(41);
  });

  it.each([true, false])(
    "T12.1 Project unavailable with empty catalogue %s keeps the explicit URL until a choice",
    async (empty) => {
      window.history.replaceState(
        {},
        "",
        "/?project=missing&status=unresolved",
      );
      const api = createFixtureApi();
      const listProjects = vi.fn(api.listProjects);
      if (empty)
        listProjects.mockResolvedValueOnce({ items: [], canCreate: true });
      const operatorIssues = vi.fn(api.operatorIssues);
      render(<App api={{ ...api, listProjects, operatorIssues }} />);
      await expectState("Project unavailable");
      expect(
        screen.queryByRole("button", { name: "Create project" }),
      ).toBeNull();
      expect(screen.getByText(/missing/)).toBeTruthy();
      if (empty) {
        await userEvent.click(button("Refresh projects"));
        await screen.findByRole("button", { name: /^IntexuraOS\b/ });
      }
      await userEvent.click(button("Choose projects"));
      const dialog = within(
        screen.getByRole("dialog", { name: "Choose projects" }),
      );
      expect(location.search).toBe("?project=missing&status=unresolved");
      expect(operatorIssues).not.toHaveBeenCalled();
      await userEvent.click(
        dialog.getByRole("checkbox", { name: "IntexuraOS" }),
      );
      await userEvent.click(dialog.getByRole("button", { name: "Apply" }));
      await typeErrorLink(41);
      expect(location.search).toBe(path.slice(1));
    },
  );

  it.each(["/", "/?scope=all"])(
    "T12.1 No active projects at %s allows inspection without writes",
    async (url) => {
      window.history.replaceState({}, "", url);
      const api = createFixtureApi();
      const ingestState = vi.fn<NonNullable<typeof api.ingestState>>();
      render(
        <App
          api={{
            ...api,
            ingestState,
            listProjects: async () => ({
              items: [{ ...engine, enabled: false }],
              canCreate: false,
            }),
          }}
        />,
      );
      await expectState("No active projects");
      await userEvent.click(button("IntexuraOS (disabled)"));
      await typeErrorLink(41);
      expect(
        screen.getByText(/IntexuraOS is disabled · Read only/),
      ).toBeTruthy();
      expect(
        screen.queryByRole("checkbox", { name: /Select issue/ }),
      ).toBeNull();
      expect(ingestState).not.toHaveBeenCalled();
    },
  );

  it.each([true, false])(
    "T12.1 stale catalogue (empty %s) blocks writes and retries without setup",
    async (empty) => {
      if (empty) window.history.replaceState({}, "", "/");
      const api = createFixtureApi();
      const listProjects = vi.fn(api.listProjects);
      if (empty)
        listProjects.mockResolvedValueOnce({ items: [], canCreate: false });
      render(<App api={{ ...api, listProjects }} />);
      if (empty) await expectState("No projects available");
      else await typeErrorLink(41);
      listProjects.mockRejectedValueOnce(Error("offline"));
      fireEvent(document, new Event("visibilitychange"));
      if (empty) await expectState("Projects are unavailable", "alert");
      else {
        await screen.findByText(/Project catalogue is stale/);
        expect(await typeErrorLink(41)).toBeTruthy();
      }
      expect(
        screen.queryByRole("button", { name: /^(New|Create) project$/ }),
      ).toBeNull();
      expect(
        screen.queryByRole("checkbox", { name: /Select issue/ }),
      ).toBeNull();
      await userEvent.click(button("Retry"));
      await typeErrorLink(41);
      expect(screen.queryByText(/Project catalogue is stale/)).toBeNull();
      expect(listProjects).toHaveBeenCalledTimes(3);
    },
  );

  it.each([
    ["waiting", "single", waiting],
    ["waiting", "one in all", waiting],
    ["unknown", "single", retention],
    ["received", "single", retention],
    ["waiting", "many", retention],
    ["waiting", "set", retention],
    ["waiting", "disabled", retention],
    ["waiting", "preview", retention],
    ["waiting", "preview all", retention],
  ] as const)(
    "T12.1 history %s in %s shows %s and refreshes the same queue",
    async (history, scope, title) => {
      const { api, ingestState, operatorIssues, page } = await emptyApi();
      ingestState.mockResolvedValue(history);
      const aggregate =
        scope === "many" || scope === "one in all" || scope === "preview all";
      if (aggregate)
        window.history.replaceState({}, "", "/?scope=all&status=unresolved");
      if (scope === "set")
        window.history.replaceState(
          {},
          "",
          "/?scope=set&project=intexuraos&project=billing-portal&status=unresolved",
        );
      if (scope === "one in all")
        api.listProjects = async () => ({ items: [engine], canCreate: false });
      if (scope === "disabled")
        api.listProjects = async () => ({
          items: [{ ...engine, enabled: false }],
          canCreate: false,
        });
      const url = location.search;
      render(<App api={api} readOnly={scope.startsWith("preview")} />);
      await expectState(title);
      if (scope === "preview all") {
        expect(screen.getByText("Read only")).toBeTruthy();
        expect(
          screen.queryByText("Select one project to make changes"),
        ).toBeNull();
      }
      expect(operatorIssues.mock.calls[1]![0].get("asOf")).toBe(page.asOf);
      const verifies = scope === "single" || scope === "one in all";
      expect(ingestState.mock.calls.map(([id]) => id)).toEqual(
        verifies ? ["1"] : [],
      );
      if (title === waiting) {
        await userEvent.click(button("View integration guide"));
        expect(screen.getByText(/process.env.SENTRY_DSN/)).toBeTruthy();
        expect(screen.queryByTestId("project-dsn")).toBeNull();
        ingestState.mockResolvedValue("received");
        await userEvent.click(button("Check again"));
        await expectState(retention);
        expect(ingestState.mock.calls.map(([id]) => id)).toEqual(["1", "1"]);
      }
      expect(
        screen.queryByRole("button", { name: "View integration guide" }),
      ).toBeNull();
      operatorIssues.mockResolvedValue(page);
      await userEvent.click(button("Check again"));
      await typeErrorLink(41);
      expect(location.search).toBe(url);
      expect(ingestState).toHaveBeenCalledTimes(
        verifies ? (title === waiting ? 2 : 1) : 0,
      );
      expect(screen.queryByText(retention)).toBeNull();
    },
  );

  it("T12.1 waits for verification and retries only the integration read on failure", async () => {
    const { api, ingestState, operatorIssues } = await emptyApi();
    const held = Promise.withResolvers<never>();
    ingestState.mockReturnValueOnce(held.promise);
    render(<App api={api} />);
    await expectState("Checking integration…", "status");
    await act(async () => held.reject(Error("offline")));
    await expectState("Unable to verify integration", "alert");
    await userEvent.click(button("Retry"));
    await expectState(waiting);
    expect(ingestState.mock.calls.map(([id]) => id)).toEqual(["1", "1"]);
    expect(operatorIssues).toHaveBeenCalledTimes(2);
    expect(screen.queryByRole("dialog")).toBeNull();
  });

  it("T12.2 ignores a late check after switching projects", async () => {
    const { api, ingestState } = await emptyApi();
    const held = Promise.withResolvers<"waiting">();
    ingestState.mockReturnValueOnce(held.promise).mockResolvedValue("received");
    render(<App api={api} />);
    await expectState("Checking integration…", "status");
    await userEvent.click(
      screen.getByRole("button", { name: /^Billing Portal\b/ }),
    );
    await expectState(retention);
    expect(ingestState.mock.calls.map(([id]) => id)).toEqual(["1", "2"]);
    expect(ingestState.mock.calls[0]![1].aborted).toBe(true);
    await act(async () => held.resolve("waiting"));
    await expectState(retention);
  });

  it("T12.2 cancels a previous check when refreshing the same project", async () => {
    const { api, ingestState } = await emptyApi();
    const held = Promise.withResolvers<"waiting">();
    ingestState.mockReturnValueOnce(held.promise).mockResolvedValue("received");
    render(<App api={api} />);
    await expectState("Checking integration…", "status");
    await userEvent.click(button("Refresh issues"));
    await expectState(retention);
    expect(ingestState.mock.calls.map(([id]) => id)).toEqual(["1", "1"]);
    expect(ingestState.mock.calls[0]![1].aborted).toBe(true);
    await act(async () => held.resolve("waiting"));
    await expectState(retention);
  });

  async function pollOnce() {
    const interval = screen.getByRole("combobox", {
      name: "Automatic refresh",
    });
    fireEvent.change(interval, { target: { value: "0" } });
    vi.useFakeTimers();
    try {
      fireEvent.change(interval, { target: { value: "15" } });
      await act(async () => vi.advanceTimersByTimeAsync(15000));
    } finally {
      vi.useRealTimers();
    }
  }

  it("T08.2 recovers counts when retrying a failed initial queue read", async () => {
    const { api, operatorIssues, page } = await emptyApi();
    const projectCounts = vi
      .fn(api.projectCounts)
      .mockRejectedValueOnce(Error("offline"));
    operatorIssues
      .mockRejectedValueOnce(Error("offline"))
      .mockResolvedValue(page);
    render(<App api={{ ...api, projectCounts }} />);
    await expectState("Unable to load issues", "alert");
    const count = () =>
      screen
        .getByRole("button", { name: /^IntexuraOS\b/ })
        .querySelector(".project-count")?.textContent;
    expect(count()).toBe("—");
    await userEvent.click(button("Retry"));
    await typeErrorLink(41);
    expect(projectCounts).toHaveBeenCalledTimes(2);
    expect(count()).toBe("4");
  });

  it("T08.1 refreshes counts only for a changed empty poll or a successful explicit refresh", async () => {
    const { api, operatorIssues, page } = await emptyApi();
    const projectCounts = vi.fn(api.projectCounts);
    render(<App api={{ ...api, projectCounts }} />);
    await expectState(waiting);
    await pollOnce();
    expect(projectCounts).toHaveBeenCalledTimes(1);
    operatorIssues.mockResolvedValue({ ...page, revision: "first-event" });
    await pollOnce();
    await typeErrorLink(41);
    expect(projectCounts).toHaveBeenCalledTimes(2);
    operatorIssues.mockRejectedValueOnce(Error("offline"));
    await userEvent.click(button("Refresh issues"));
    expect(projectCounts).toHaveBeenCalledTimes(2);
    await userEvent.click(button("Retry refresh"));
    await waitFor(() => expect(projectCounts).toHaveBeenCalledTimes(3));
  });

  it.each([
    ["resolved", "unresolved", "No issues match these filters"],
    ["unresolved", "resolved", "No open issues"],
  ] as const)(
    "T12.2 rechecks an unchanged empty %s poll against a first %s issue without flicker",
    async (filter, status, title) => {
      const { api, operatorIssues, ingestState, page } = await emptyApi();
      const count = status === "unresolved" ? 1 : 0;
      const projectCounts = vi
        .fn(api.projectCounts)
        .mockResolvedValueOnce({ intexuraos: 0 })
        .mockResolvedValue({ intexuraos: count });
      const badge = () =>
        screen
          .getByRole("button", { name: /^IntexuraOS\b/ })
          .querySelector(".project-count")?.textContent;
      window.history.replaceState(
        {},
        "",
        "/?project=intexuraos&status=" + filter,
      );
      render(<App api={{ ...api, projectCounts }} />);
      await expectState(waiting);
      await userEvent.click(button("View integration guide"));
      const instructions = screen.getByText(/process.env.SENTRY_DSN/);
      const sample = Promise.withResolvers<typeof page>();
      const asOf = new Date(Date.parse(page.asOf) + 15000).toISOString();
      const empty = { ...page, asOf, serverTime: asOf, items: [] };
      operatorIssues
        .mockResolvedValueOnce(empty)
        .mockReturnValueOnce(sample.promise);
      await pollOnce();
      expect(operatorIssues).toHaveBeenCalledTimes(4);
      expect([...operatorIssues.mock.calls[3]![0]]).toEqual([
        ["project", "intexuraos"],
        ["limit", "1"],
        ["asOf", asOf],
      ]);
      await expectState(waiting);
      expect(instructions.isConnected).toBe(true);
      await act(async () => sample.resolve(empty));
      await expectState(waiting);
      expect(instructions.isConnected).toBe(true);
      expect(projectCounts).toHaveBeenCalledTimes(1);
      expect(badge()).toBe("0");
      expect(ingestState).toHaveBeenCalledTimes(1);
      const later = new Date(Date.parse(asOf) + 15000).toISOString();
      const poll = { ...empty, asOf: later, serverTime: later };
      operatorIssues.mockResolvedValueOnce(poll).mockResolvedValueOnce({
        ...poll,
        items: [{ ...page.items[0]!, status }],
      });
      await pollOnce();
      await expectState(title);
      expect(instructions.isConnected).toBe(false);
      expect(operatorIssues).toHaveBeenCalledTimes(6);
      expect(operatorIssues.mock.calls[5]![0].get("asOf")).toBe(later);
      expect(projectCounts).toHaveBeenCalledTimes(2);
      expect(badge()).toBe(String(count));
      expect(screen.queryByText("Updates available")).toBeNull();
    },
  );

  it("T12.2 ignores late samples from an unchanged empty poll after switching projects", async () => {
    const { api, operatorIssues, page } = await emptyApi();
    const projectCounts = vi.fn(api.projectCounts);
    render(<App api={{ ...api, projectCounts }} />);
    await expectState(waiting);
    const held = Promise.withResolvers<typeof page>();
    operatorIssues
      .mockResolvedValueOnce({ ...page, items: [] })
      .mockReturnValueOnce(held.promise);
    await pollOnce();
    expect(operatorIssues).toHaveBeenCalledTimes(4);
    const signal = operatorIssues.mock.calls[3]![1];
    await userEvent.click(
      screen.getByRole("button", { name: /^Billing Portal\b/ }),
    );
    await expectState(waiting);
    expect(signal.aborted).toBe(true);
    await act(async () => held.resolve(page));
    await expectState(waiting);
    expect(projectCounts).toHaveBeenCalledTimes(1);
  });

  it("T12.2 the first row from a poll replaces waiting and the integration guide", async () => {
    const { api, operatorIssues, ingestState, page } = await emptyApi();
    render(<App api={api} />);
    await expectState(waiting);
    await userEvent.click(button("View integration guide"));
    expect(screen.getByText(/process.env.SENTRY_DSN/)).toBeTruthy();
    operatorIssues.mockResolvedValueOnce({
      ...page,
      items: page.items.filter((row) => row.id === 41),
      revision: "first-event",
    });
    await pollOnce();
    expect(screen.queryByText(waiting)).toBeNull();
    expect(screen.queryByText(/integration guide/i)).toBeNull();
    expect(screen.queryByText(/process.env.SENTRY_DSN/)).toBeNull();
    expect(screen.queryByText("Updates available")).toBeNull();
    await typeErrorLink(41);
    expect(operatorIssues).toHaveBeenCalledTimes(3);
    expect(ingestState).toHaveBeenCalledTimes(1);
  });

  it("T12.2 a failed poll cannot report No open issues without a reliable queue", async () => {
    const { api, operatorIssues, page } = await emptyApi();
    const resolved = await createFixtureApi().operatorIssues(
      new URLSearchParams("project=intexuraos&status=resolved"),
      new AbortController().signal,
    );
    operatorIssues
      .mockResolvedValueOnce({ ...page, items: [] })
      .mockResolvedValueOnce(resolved);
    render(<App api={api} />);
    await expectState("No open issues");
    operatorIssues
      .mockRejectedValueOnce(Error("offline"))
      .mockResolvedValue(page);
    await pollOnce();
    await expectState("Unable to load issues", "alert");
    await userEvent.click(button("Retry"));
    await typeErrorLink(41);
  });

  it("T12.2 retries an empty queue failure without presenting a previous success", async () => {
    const { api, operatorIssues, page } = await emptyApi();
    render(<App api={api} />);
    await expectState(waiting);
    operatorIssues
      .mockRejectedValueOnce(Error("offline"))
      .mockResolvedValue(page);
    await userEvent.click(button("Check again"));
    await expectState("Unable to load issues", "alert");
    await userEvent.click(button("Retry"));
    await typeErrorLink(41);
    expect(screen.queryByRole("alert")).toBeNull();
  });

  it.each([
    [
      "unresolved",
      "Loaded issues are hidden on this browser",
      "Show all",
      "all",
    ],
    [
      "archived",
      "No hidden issues in these results",
      "Show open issues",
      "unresolved",
    ],
    [
      "archived&query=missing",
      "No hidden issues in these results",
      "Show open issues",
      "unresolved",
    ],
    [
      "unresolved&level=fatal&query=missing",
      "No issues match these filters",
      "Clear filters",
      "unresolved",
    ],
    [
      "resolved",
      "No issues match these filters",
      "Clear filters",
      "unresolved",
    ],
    ["open-empty", "No open issues", "Show all", "all"],
  ] as const)(
    "T12.1 %s offers %s then %s",
    async (query, title, action, next) => {
      const { api, ingestState, operatorIssues, page } = await emptyApi();
      const fixture = createFixtureApi();
      const onlyResolved = query === "open-empty";
      window.history.replaceState(
        {},
        "",
        "/?project=intexuraos&status=" + (onlyResolved ? "unresolved" : query),
      );
      if (query === "unresolved") updateArchive(page.items.map(archiveKey));
      if (onlyResolved) {
        const resolved = await fixture.operatorIssues(
          new URLSearchParams("project=intexuraos&status=resolved"),
          new AbortController().signal,
        );
        operatorIssues
          .mockResolvedValueOnce({ ...page, items: [] })
          .mockResolvedValue(resolved);
      } else if (query === "resolved") {
        operatorIssues
          .mockResolvedValueOnce({ ...page, items: [] })
          .mockResolvedValue(page);
      } else operatorIssues.mockImplementation(fixture.operatorIssues);
      render(<App api={api} />);
      await expectState(title);
      await userEvent.click(button(action));
      if (onlyResolved)
        await screen.findByRole("link", {
          name: /Authentication token is no longer valid/,
        });
      else await typeErrorLink(41);
      expect(location.search).toBe("?project=intexuraos&status=" + next);
      expect(ingestState).not.toHaveBeenCalled();
      expect(screen.queryByText(title)).toBeNull();
    },
  );
});

describe("explicit project scopes", () => {
  afterEach(() => {
    cleanup();
    localStorage.clear();
  });
  it("shows a legacy duplicate read-only and requires deliberate re-selection", async () => {
    window.history.replaceState(
      {},
      "",
      "/?project=missing&project=intexuraos&project=billing-portal",
    );
    render(<App api={createFixtureApi()} />);
    expect(await screen.findByText(/reselect/i)).not.toBeNull();
    await typeErrorLink(41);
    expect(
      new URLSearchParams(window.location.search).getAll("project"),
    ).toHaveLength(3);
    expect(
      screen.queryByRole("checkbox", { name: /Select issue 41/ }),
    ).toBeNull();
    await userEvent.click(
      screen.getByRole("button", { name: /^IntexuraOS\b/ }),
    );
    await waitFor(() =>
      expect(
        new URLSearchParams(window.location.search).getAll("project"),
      ).toEqual(["intexuraos"]),
    );
    expect(
      await screen.findByRole("checkbox", { name: /Select issue 41/ }),
    ).not.toBeNull();
  });
  it("keeps a lone result in All read-only, and discards a picker draft", async () => {
    window.history.replaceState({}, "", "/?scope=all&query=timeout");
    const base = createFixtureApi(),
      projectCounts = vi.fn(base.projectCounts);
    render(<App api={{ ...base, projectCounts }} />);
    await screen.findByRole("link", { name: /TimeoutError/ });
    expect(screen.queryByRole("checkbox", { name: /Select issue/ })).toBeNull();
    const main = within(screen.getByRole("main"));
    expect(main.getAllByText(/All projects/)).toHaveLength(1);
    const heading = document.querySelector<HTMLElement>(".issues-heading")!;
    expect(within(heading).getByText("All projects")).toBeTruthy();
    expect(main.queryByText(/Read only/)).toBeNull();
    expect(
      main.getByText("Select one project to make changes").closest("header"),
    ).toBe(heading);
    expect(main.getByText("1 issue")).toBeTruthy();
    expect(projectCounts).toHaveBeenCalledTimes(1);
    await userEvent.click(
      screen.getByRole("button", { name: "Choose projects" }),
    );
    const dialog = screen.getByRole("dialog", { name: "Choose projects" });
    await userEvent.type(
      within(dialog).getByRole("searchbox"),
      "billing-portal",
    );
    await userEvent.click(
      within(dialog).getByRole("checkbox", { name: "Billing Portal" }),
    );
    await userEvent.click(
      within(dialog).getByRole("button", { name: "Cancel" }),
    );
    expect(window.location.search).toContain("scope=all");
    expect(projectCounts).toHaveBeenCalledTimes(1);
  });
  it("T06.3 and T09.1 describe a set and its write restriction once in the header", async () => {
    window.history.replaceState(
      {},
      "",
      "/?scope=set&project=intexuraos&project=billing-portal",
    );
    render(<App api={createFixtureApi()} />);
    await typeErrorLink(41);
    const main = within(screen.getByRole("main"));
    const label = main.getByText("intexuraos, billing-portal");
    const note = main.getByText("Select one project to make changes");
    expect(label.closest("header")).toBeTruthy();
    expect(note.closest("header")).toBe(label.closest("header"));
    expect(main.queryByText(/Read only|Multiple projects/)).toBeNull();
    expect(main.queryByRole("checkbox", { name: /Select issue/ })).toBeNull();
  });
  it("revokes an active selection and confirmation on a conflicting catalogue refresh", async () => {
    window.history.replaceState({}, "", "/?project=intexuraos");
    const base = createFixtureApi(),
      mutateIssue = vi.fn(base.mutateIssue);
    const data = await base.listProjects(new AbortController().signal);
    const listProjects = vi.fn(async () => data);
    render(<App api={{ ...base, listProjects, mutateIssue }} />);
    await userEvent.click(
      await screen.findByRole("checkbox", { name: /Select issue 41/ }),
    );
    await userEvent.click(
      screen.getByRole("button", { name: "Delete 1 issue" }),
    );
    expect(screen.getByRole("dialog")).not.toBeNull();
    listProjects.mockResolvedValue({
      ...data,
      items: data.items.map((p) => ({ ...p, enabled: false })),
    });
    document.dispatchEvent(new Event("visibilitychange"));
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
    expect(
      screen.queryByRole("checkbox", { name: /Select issue 41/ }),
    ).toBeNull();
    expect(mutateIssue).not.toHaveBeenCalled();
  });
});
describe("pending text and applied filters", () => {
  afterEach(() => {
    vi.useRealTimers();
    cleanup();
    localStorage.clear();
    vi.restoreAllMocks();
  });
  async function open() {
    window.history.replaceState(
      {},
      "",
      "/?project=intexuraos&status=unresolved",
    );
    const api = createFixtureApi(),
      operatorIssues = vi.fn(api.operatorIssues);
    render(<App api={{ ...api, operatorIssues }} />);
    await typeErrorLink(41);
    const input = screen.getByRole<HTMLInputElement>("searchbox", {
      name: "Search issues",
    });
    return { input, operatorIssues };
  }
  it.each([0, 300, 349, 351, 600])(
    "commits the same pending search before opening Filters at %i ms",
    async (ms) => {
      const { input } = await open();
      vi.useFakeTimers();
      fireEvent.change(input, { target: { value: "absent-needle" } });
      await act(() => vi.advanceTimersByTimeAsync(ms));
      fireEvent.click(screen.getByRole("button", { name: "Filters" }));
      fireEvent.change(screen.getByRole("combobox", { name: "Time range" }), {
        target: { value: "30d" },
      });
      fireEvent.click(screen.getByRole("button", { name: "Show issues" }));
      vi.useRealTimers();
      const query = new URLSearchParams(window.location.search);
      expect(query.get("query")).toBe("absent-needle");
      expect(query.get("window")).toBe("30d");
      expect(input.value).toBe("absent-needle");
      expect(
        await screen.findByRole("heading", {
          name: "No issues match these filters",
        }),
      ).not.toBeNull();
      expect(document.querySelector('a[href*="issue="]')).toBeNull();
    },
  );
  it.each([0, 300, 349, 351, 600])(
    "keeps a single matching issue at %i ms",
    async (ms) => {
      const { input } = await open();
      vi.useFakeTimers();
      fireEvent.change(input, { target: { value: "TimeoutError" } });
      await act(() => vi.advanceTimersByTimeAsync(ms));
      fireEvent.click(screen.getByRole("button", { name: "Filters" }));
      fireEvent.change(screen.getByRole("combobox", { name: "Time range" }), {
        target: { value: "30d" },
      });
      fireEvent.click(screen.getByRole("button", { name: "Show issues" }));
      vi.useRealTimers();
      expect(new URLSearchParams(window.location.search).get("query")).toBe(
        "TimeoutError",
      );
      expect(input.value).toBe("TimeoutError");
      await screen.findByRole("link", { name: /TimeoutError/ });
      expect(
        [
          ...document.querySelectorAll<HTMLAnchorElement>('a[href*="issue="]'),
        ].map((a) => new URL(a.href).searchParams.get("issue")),
      ).toEqual(["42"]);
    },
  );
  it.each([70, 400])(
    "never carries old text across projects after %i ms",
    async (ms) => {
      const { input, operatorIssues } = await open();
      vi.useFakeTimers();
      fireEvent.change(input, { target: { value: "absent-needle" } });
      await act(() => vi.advanceTimersByTimeAsync(ms));
      fireEvent.click(
        screen.getByRole("button", { name: /^Billing Portal\b/ }),
      );
      await act(() => vi.advanceTimersByTimeAsync(700));
      vi.useRealTimers();
      await screen.findByRole("link", { name: /Invoice export failed/ });
      const calls = operatorIssues.mock.calls
        .map(([p]) => p)
        .filter((q) => q.get("project") === "billing-portal");
      expect(calls.length).toBeGreaterThan(0);
      expect(calls.every((q) => !q.has("query"))).toBe(true);
      expect(new URLSearchParams(window.location.search).has("query")).toBe(
        false,
      );
    },
  );
  it("commits tokens once, blocks invalid input and supports Escape, removing a chip and Clear all", async () => {
    const { input } = await open();
    fireEvent.change(input, {
      target: { value: "service:checkout-worker level:error TypeError" },
    });
    fireEvent.keyDown(input, { key: "Enter" });
    await waitFor(() =>
      expect(document.querySelectorAll('a[href*="issue="]')).toHaveLength(1),
    );
    expect(document.querySelector('a[href*="issue=45"]')).not.toBeNull();
    expect(input.value).toBe("TypeError");
    fireEvent.change(input, { target: { value: "is:bad" } });
    expect(screen.getByRole("alert").textContent).toMatch(/status/i);
    expect(
      screen.queryByRole("checkbox", { name: /Select issue 45/ }),
    ).toBeNull();
    fireEvent.keyDown(input, { key: "Escape" });
    expect(input.value).toBe("TypeError");
    fireEvent.click(screen.getByRole("button", { name: /Remove service/i }));
    await typeErrorLink(41);
    fireEvent.click(screen.getByRole("button", { name: "Clear all" }));
    expect(input.value).toBe("");
    expect(window.location.search).toBe(
      "?project=intexuraos&status=unresolved",
    );
  });
});
describe("bounded queue", () => {
  afterEach(() => {
    cleanup();
    localStorage.clear();
    vi.restoreAllMocks();
  });
  async function synthetic() {
    const api = createFixtureApi();
    const page = await api.operatorIssues(
      new URLSearchParams("project=intexuraos"),
      new AbortController().signal,
    );
    const rows = Array.from({ length: 101 }, (_, i) => ({
      ...page.items[0]!,
      id: 1000 + i,
      title: "Item " + String(i),
      source: {
        ...page.items[0]!.source,
        title: "Item " + String(i),
        exceptionType: null,
      },
    }));
    window.history.replaceState(
      {},
      "",
      "/?project=intexuraos&status=unresolved&sort=events-asc",
    );
    return { api, page, rows };
  }
  it("keeps the Back restoration pinned while page two and Dot status are delayed", async () => {
    const { api, page, rows } = await synthetic();
    const point = {
      id: 1100,
      index: 100,
      depth: 101,
      offset: 60,
      asOf: page.asOf,
    };
    history.replaceState({ queue: point }, "");
    const status = Promise.withResolvers<void>();
    const second = Promise.withResolvers<void>();
    const signal = new AbortController().signal;
    const client = api.dotmail!;
    const initial = await client.status(signal);
    await client.connect(initial!.bindingVersion);
    const connected = await client.status(signal);
    await client.update(connected!.bindingVersion, {
      recipient: "demo@dotmail.com",
      enabled: true,
    });
    const operatorIssues = vi.fn(
      async (query: URLSearchParams, request: AbortSignal) => {
        if (!query.has("cursor"))
          return { ...page, items: rows.slice(0, 100), nextCursor: "second" };
        await second.promise;
        request.throwIfAborted();
        return {
          ...page,
          items: rows.slice(100),
          nextCursor: null,
          facets: null,
        };
      },
    );
    render(
      <App
        api={{
          ...api,
          operatorIssues,
          dotmail: {
            ...client,
            async status(request) {
              await status.promise;
              return client.status(request);
            },
          },
        }}
        logout={async () => {}}
      />,
    );
    await waitFor(() => expect(operatorIssues).toHaveBeenCalledTimes(2));
    await act(async () => status.resolve());
    expect(operatorIssues.mock.calls[1]![1].aborted).toBe(false);
    await act(async () => second.resolve());
    await screen.findByRole("columnheader", { name: "Dot" });
    expect(document.activeElement).toBe(
      screen.getByRole("link", { name: /Item 100/ }),
    );
    const pinnedPages = [
      [null, page.asOf],
      ["second", page.asOf],
    ];
    const requests = () =>
      operatorIssues.mock.calls.map(([query]) => [
        query.get("cursor"),
        query.get("asOf"),
      ]);
    expect(requests()).toEqual(pinnedPages);
    fireEvent.focus(window);
    await waitFor(() =>
      expect(requests()).toEqual([...pinnedPages, ...pinnedPages]),
    );
    expect(document.activeElement).toBe(
      screen.getByRole("link", { name: /Item 100/ }),
    );
    history.replaceState({}, "");
  });
  it("uses server time and generation for state and explains counts beyond the chart", async () => {
    const { api, page, rows } = await synthetic();
    const ages = [-1, 0, 86399999, 86400000, 5, 5, 5];
    const items = ages.map((age, i) => ({
      ...rows[i]!,
      generation: i === 4 || i === 5 ? 2 : 1,
      createdAt: new Date(Date.parse(page.serverTime) - age).toISOString(),
      bins: [...Array<number>(23).fill(0), 1],
      status: i === 5 ? ("resolved" as const) : ("unresolved" as const),
    }));
    window.history.replaceState({}, "", "/?project=intexuraos&status=all");
    render(
      <App
        api={{ ...api, operatorIssues: async () => ({ ...page, items }) }}
      />,
    );
    await screen.findByRole("link", { name: /Item 0/ });
    const states = Array.from(
      document.querySelectorAll("[data-issue-row]"),
      (row) => row.querySelector(".queue-state")?.textContent?.split(". ")[0],
    );
    expect(states).toEqual([
      "Open",
      "Open · New",
      "Open · New",
      "Open",
      "Open · Regressed",
      "Resolved",
      "Open · New",
    ]);
    expect(screen.getByText(/manual reopen alone/)).not.toBeNull();
    expect(screen.getAllByText(/outside chart/)).toHaveLength(items.length);
    const first = document.querySelector(
      "[data-issue-row] a",
    ) as HTMLAnchorElement;
    expect(new URL(first.href).searchParams.get("event")).toBe(
      items[0]!.matchingEventId,
    );
  });
  it("T11.1 suppresses creation for an empty read-only console even if the API allows it", async () => {
    window.history.replaceState({}, "", "/");
    render(
      <App
        readOnly
        api={{
          ...createFixtureApi(),
          listProjects: async () => ({ items: [], canCreate: true }),
        }}
      />,
    );
    await screen.findByRole("heading", { name: "No projects available" });
    expect(
      screen.queryByRole("button", { name: /^(New|Create) project$/ }),
    ).toBeNull();
    expect(screen.queryByLabelText("Provisioning token")).toBeNull();
  });
  it("distinguishes no projects from unavailable results and permits an explicit restart after an invalid cursor", async () => {
    const { api, page, rows } = await synthetic();
    window.history.replaceState({}, "", "/");
    const view = render(
      <App
        api={{
          ...api,
          listProjects: async () => ({ items: [], canCreate: false }),
        }}
      />,
    );
    await screen.findByRole("heading", { name: "No projects available" });
    view.unmount();
    window.history.replaceState({}, "", "/?project=intexuraos");
    const operatorIssues = vi
      .fn(async (params: URLSearchParams) => {
        if (params.has("cursor"))
          throw new ApiRequestError(400, "Invalid cursor");
        return { ...page, items: rows.slice(0, 1), nextCursor: "old" };
      })
      .mockRejectedValueOnce(Error("offline"));
    render(<App api={{ ...api, operatorIssues }} />);
    await screen.findByRole("alert", { name: "Unable to load issues" });
    await userEvent.click(screen.getByRole("button", { name: "Retry" }));
    await userEvent.click(
      await screen.findByRole("button", { name: "Load more" }),
    );
    await userEvent.click(
      await screen.findByRole("button", { name: "Restart" }),
    );
    await screen.findByRole("link", { name: /Item 0/ });
    expect(operatorIssues.mock.calls.at(-1)?.[0].has("cursor")).toBe(false);
    expect(operatorIssues).toHaveBeenCalledTimes(4);
  });
  it("requests one page per action, pins asOf and handles duplicate arrivals without substituting a selected row", async () => {
    const { api, page, rows } = await synthetic();
    const operatorIssues = vi.fn(async (params: URLSearchParams) => {
      const cursor = params.get("cursor");
      if (!cursor)
        return { ...page, items: rows.slice(0, 50), nextCursor: "one" };
      if (cursor === "one")
        return {
          ...page,
          items: [
            {
              ...rows[0]!,
              title: "Changed",
              source: { ...rows[0]!.source, title: "Changed" },
            },
            ...rows.slice(50, 99),
          ],
          nextCursor: "two",
          facets: null,
        };
      return { ...page, items: rows.slice(99), nextCursor: null, facets: null };
    });
    render(<App api={{ ...api, operatorIssues }} />);
    const master = await screen.findByRole("checkbox", {
      name: /Select displayed/,
    });
    await userEvent.click(master);
    expect(operatorIssues).toHaveBeenCalledTimes(1);
    expect(operatorIssues.mock.calls[0]![0].get("sort")).toBe("events-asc");
    await userEvent.click(screen.getByRole("button", { name: "Load more" }));
    await screen.findByText(/Updates available/i);
    expect(operatorIssues.mock.calls[1]![0].get("asOf")).toBe(page.asOf);
    expect(screen.queryByText("Changed")).toBeNull();
    expect(
      screen.getAllByRole("checkbox", { name: /Select issue / }),
    ).toHaveLength(99);
    expect(
      screen.getByRole<HTMLInputElement>("checkbox", {
        name: /Select issue 1050/,
      }).checked,
    ).toBe(false);
    await userEvent.click(screen.getByRole("button", { name: "Load more" }));
    expect(
      await screen.findByRole("link", { name: /Item 100/ }),
    ).not.toBeNull();
    expect(operatorIssues).toHaveBeenCalledTimes(3);
  });
  it.each(["list", "detail"] as const)(
    "a late resolved %s cannot expire a newly added or replaced marker",
    async (route) => {
      const api = createFixtureApi();
      const read = () =>
        api.operatorIssues(
          new URLSearchParams("project=intexuraos"),
          new AbortController().signal,
        );
      const initial = (await read()).items.find((row) => row.id === 41)!;
      expect(await api.mutateIssue("resolve", 41, initial.validator)).toBe(
        "confirmed",
      );
      const page = await read();
      const resolved = page.items.find((row) => row.id === 41)!;
      const snapshot = await api.getOperatorIssue(
        41,
        new AbortController().signal,
      );
      const marker = archiveKey(resolved);
      const unrelated = archiveKey(page.items.find((row) => row.id === 45)!);
      const held = Promise.withResolvers<void>();
      const operatorIssues = vi.fn(async () => {
        await held.promise;
        return page;
      });
      const getOperatorIssue = vi
        .fn(api.getOperatorIssue)
        .mockImplementationOnce(async () => {
          await held.promise;
          return snapshot;
        });
      const path =
        "/?project=intexuraos&" +
        (route === "list" ? "status=all" : "issue=41");
      window.history.replaceState({}, "", path);
      if (route === "detail") updateArchive([marker]);
      const view = render(
        <App api={{ ...api, operatorIssues, getOperatorIssue }} />,
      );
      await waitFor(() =>
        expect(
          route === "list" ? operatorIssues : getOperatorIssue,
        ).toHaveBeenCalledTimes(1),
      );
      if (route === "detail") updateArchive([]);
      expect(await api.mutateIssue("reopen", 41, resolved.validator)).toBe(
        "confirmed",
      );
      const reopened = (await read()).items.find((row) => row.id === 41)!;
      expect(archiveKey(reopened)).toBe(marker);
      updateArchive([marker, unrelated]);
      await act(async () => held.resolve());
      if (route === "list") await typeErrorLink(41);
      else {
        await screen.findByLabelText("Selected occurrence metadata");
        expect(getOperatorIssue).toHaveBeenCalledTimes(2);
        expect(screen.getByRole("button", { name: "Resolve" })).not.toBeNull();
      }
      expect(readPreferences("live").archive).toEqual([marker, unrelated]);
      view.unmount();

      // A new read after a real resolution still expires its exact marker.
      expect(await api.mutateIssue("resolve", 41, reopened.validator)).toBe(
        "confirmed",
      );
      window.history.replaceState({}, "", path);
      render(<App api={api} />);
      await waitFor(() =>
        expect(readPreferences("live").archive).toEqual([unrelated]),
      );
    },
  );

  it("distinguishes a re-added marker from an unchanged one across queued storage events", async () => {
    const { api, page } = await synthetic();
    const items = page.items
      .slice(0, 2)
      .map((row) => ({ ...row, status: "resolved" as const }));
    const markers = items.map(archiveKey);
    const pending = Promise.withResolvers<void>();
    const operatorIssues = vi.fn(async () => {
      await pending.promise;
      return { ...page, items };
    });
    window.history.replaceState({}, "", "/?project=intexuraos&status=all");
    updateArchive(markers);
    render(<App api={{ ...api, operatorIssues }} />);
    await waitFor(() => expect(operatorIssues).toHaveBeenCalledTimes(1));
    const unarchived = storeArchive(markers.slice(1));
    const archived = storeArchive(markers);
    // Both notifications arrive after the second edit has reached storage.
    unarchived();
    archived();
    await act(async () => pending.resolve());
    await screen.findAllByRole("checkbox", { name: /^Select issue / });
    expect(readPreferences("live").archive).toEqual([markers[0]]);
  });

  it("does not apply an old resolved row again when appending a different page", async () => {
    const { api, page } = await synthetic();
    const resolved = page.items.find((row) => row.status === "resolved")!;
    const marker = archiveKey(resolved);
    const operatorIssues = vi.fn(async (params: URLSearchParams) =>
      params.has("cursor")
        ? {
            ...page,
            items: page.items.filter((row) => row !== resolved),
            facets: null,
          }
        : { ...page, items: [resolved], nextCursor: "next" },
    );
    window.history.replaceState({}, "", "/?project=intexuraos&status=all");
    render(<App api={{ ...api, operatorIssues }} />);
    const more = await screen.findByRole("button", { name: "Load more" });
    updateArchive([marker]);
    expect(readPreferences("live").archive).toEqual([marker]);
    fireEvent.click(more);
    await typeErrorLink(41);
    expect(readPreferences("live").archive).toEqual([marker]);
    expect(operatorIssues).toHaveBeenCalledTimes(2);
  });
  it.each([
    ["resolve", "confirmed", "before"],
    ["resolve", "confirmed", "after"],
    ["delete", "confirmed", "before"],
    ["delete", "confirmed", "after"],
    ["resolve", "unknown", "before"],
    ["delete", "unknown", "after"],
    ["resolve", "rejected", "before"],
    ["delete", "stale", "before"],
  ] as const)(
    "handles %s (%s) with storage delivered %s the acknowledgement",
    async (action, result, timing) => {
      const { api, page } = await synthetic();
      const row = page.items.find((item) => item.id === 41)!;
      const other = [
        archiveKey({ ...row, generation: row.generation + 1 }),
        archiveKey({ ...row, createdAt: row.lastSeen }),
        archiveKey({ ...row, project: { ...row.project, slug: "other" } }),
        archiveKey(page.items.find((item) => item.id === 45)!),
      ];
      const markers = [archiveKey(row), ...other];
      const held = Promise.withResolvers<void>();
      const mutateIssue = vi.fn<typeof api.mutateIssue>(async (...args) => {
        await held.promise;
        return result === "confirmed" ? api.mutateIssue(...args) : result;
      });
      const operatorIssues = vi.fn(api.operatorIssues);
      render(<App api={{ ...api, operatorIssues, mutateIssue }} />);
      const checkbox = await screen.findByRole("checkbox", {
        name: /^Select issue 41:/,
      });
      fireEvent.click(checkbox);
      if (action === "delete") {
        fireEvent.click(screen.getByRole("button", { name: "Delete 1 issue" }));
        fireEvent.click(
          screen.getByRole("button", { name: "Delete 1 issue permanently" }),
        );
      } else
        fireEvent.click(
          screen.getByRole("button", { name: "Resolve 1 issue" }),
        );
      await waitFor(() => expect(mutateIssue).toHaveBeenCalledTimes(1));
      const deliver = storeArchive(markers);
      if (timing === "before") {
        deliver();
        if (action === "delete")
          expect(screen.getByRole("dialog").textContent).toContain(
            "143 retained",
          );
      }
      expect(readPreferences("live").archive).toEqual(markers);
      await act(async () => {
        held.resolve();
        expect(await mutateIssue.mock.results[0]!.value).toBe(result);
      });
      await waitFor(() => expect(operatorIssues).toHaveBeenCalledTimes(2));
      await act(async () => {
        await operatorIssues.mock.results[1]!.value;
      });
      const expected = result === "confirmed" ? other : markers;
      expect(readPreferences("live").archive).toEqual(expected);
      if (timing === "after") deliver();
      expect(readPreferences("live").archive).toEqual(expected);
      expect(mutateIssue).toHaveBeenCalledExactlyOnceWith(
        action,
        41,
        row.validator,
      );
    },
  );

  it.each(["confirmed", "unknown"] as const)(
    "keeps only the post-reopen marker while the last Resolve is pending and the first outcome is %s",
    async (outcome) => {
      const { api, page } = await synthetic();
      const markers = [41, 45].map((id) =>
        archiveKey(page.items.find((item) => item.id === id)!),
      );
      window.history.replaceState({}, "", "/?project=intexuraos&status=all");
      updateArchive(markers);
      const committed = Promise.withResolvers<void>();
      const last = Promise.withResolvers<void>();
      const mutateIssue = vi.fn<typeof api.mutateIssue>(async (...args) => {
        const result = await api.mutateIssue(...args);
        if (args[1] === 45) {
          committed.resolve();
          await last.promise;
        }
        return args[1] === 41 && result === "confirmed" ? outcome : result;
      });
      const getIssue = vi.fn(api.getIssue);
      const operatorIssues = vi.fn(api.operatorIssues);
      render(<App api={{ ...api, mutateIssue, operatorIssues, getIssue }} />);
      for (const id of [41, 45])
        fireEvent.click(
          await screen.findByRole("checkbox", {
            name: new RegExp("^Select issue " + String(id) + ":"),
          }),
        );
      fireEvent.click(screen.getByRole("button", { name: "Resolve 2 issues" }));
      await screen.findByText(/Resolving issues: 1 of 2 processed/);
      await committed.promise;
      const resolved = await api.operatorIssues(
        new URLSearchParams("project=intexuraos&status=resolved"),
        new AbortController().signal,
      );
      // Another tab observes resolution for 41. Both issues reopen, but only
      // 41 is archived anew. The old marker on 45 must still expire.
      updateArchive([markers[1]!]);
      for (const id of [41, 45]) {
        const row = resolved.items.find((item) => item.id === id)!;
        expect(await api.mutateIssue("reopen", id, row.validator)).toBe(
          "confirmed",
        );
      }
      updateArchive(markers);
      await act(async () => last.resolve());
      await screen.findByText(
        outcome === "confirmed"
          ? "Resolve: 2 confirmed."
          : "Resolve: 1 confirmed, 1 unconfirmed.",
      );
      expect(readPreferences("live").archive).toEqual([markers[0]]);
      expect(mutateIssue).toHaveBeenCalledTimes(2);
      expect(operatorIssues).toHaveBeenCalledTimes(2);
      expect(getIssue.mock.calls.map(([id]) => id)).toEqual(
        outcome === "confirmed" ? [41] : [],
      );
    },
  );

  it.each([
    "unavailable",
    "for a different project",
    "replaced",
    "abandoned",
  ] as const)(
    "protects a changed marker when the post-Resolve check is %s",
    async (mode) => {
      const { api, page } = await synthetic();
      const row = page.items.find((item) => item.id === 41)!;
      const marker = archiveKey(row);
      const unrelated = archiveKey(page.items.find((item) => item.id === 45)!);
      const reply = Promise.withResolvers<void>();
      const read = Promise.withResolvers<void>();
      const mutateIssue = vi.fn<typeof api.mutateIssue>(async (...args) => {
        await reply.promise;
        return api.mutateIssue(...args);
      });
      const getIssue = vi.fn<typeof api.getIssue>(async (id, signal) => {
        const latest = await api.getIssue(id, signal);
        await read.promise;
        if (mode === "unavailable") throw Error("Read unavailable");
        return mode === "for a different project"
          ? { ...latest, project: { ...latest.project, id: "other" } }
          : latest;
      });
      const operatorIssues = vi.fn(api.operatorIssues);
      const view = render(
        <App api={{ ...api, getIssue, mutateIssue, operatorIssues }} />,
      );
      fireEvent.click(
        await screen.findByRole("checkbox", { name: /^Select issue 41:/ }),
      );
      fireEvent.click(screen.getByRole("button", { name: "Resolve 1 issue" }));
      await waitFor(() => expect(mutateIssue).toHaveBeenCalledTimes(1));
      updateArchive([marker, unrelated]);
      await act(async () => reply.resolve());
      await waitFor(() => expect(getIssue).toHaveBeenCalledTimes(1));
      expect(readPreferences("live").archive).toEqual([marker, unrelated]);
      if (mode === "replaced") {
        const resolved = await api.operatorIssues(
          new URLSearchParams("project=intexuraos&status=resolved"),
          new AbortController().signal,
        );
        const current = resolved.items.find((item) => item.id === 41)!;
        updateArchive([unrelated]);
        expect(await api.mutateIssue("reopen", 41, current.validator)).toBe(
          "confirmed",
        );
        updateArchive([marker, unrelated]);
      }
      if (mode === "abandoned") view.unmount();
      await act(async () => read.resolve());
      if (mode === "abandoned") {
        expect(getIssue.mock.calls[0]![1]?.aborted).toBe(true);
        expect(operatorIssues).toHaveBeenCalledTimes(1);
      } else {
        await screen.findByText("Resolve: 1 confirmed.");
        expect(operatorIssues).toHaveBeenCalledTimes(2);
        if (mode !== "replaced")
          expect(
            screen.getByText(/Could not verify the local archive/),
          ).toBeTruthy();
      }
      expect(readPreferences("live").archive).toEqual([marker, unrelated]);
      expect(mutateIssue).toHaveBeenCalledExactlyOnceWith(
        "resolve",
        41,
        row.validator,
      );
    },
  );

  it("cleans a confirmed detail deletion even before notification from another tab", async () => {
    const { api, page } = await synthetic();
    const marker = archiveKey(page.items.find((item) => item.id === 41)!);
    window.history.replaceState({}, "", "/?project=intexuraos&issue=41");
    const held = Promise.withResolvers<void>();
    const mutateIssue = vi.fn<typeof api.mutateIssue>(async (...args) => {
      await held.promise;
      return api.mutateIssue(...args);
    });
    render(<App api={{ ...api, mutateIssue }} />);
    await screen.findByLabelText("Selected occurrence metadata");
    fireEvent.click(screen.getByLabelText("More issue actions"));
    fireEvent.click(screen.getByRole("button", { name: "Delete permanently" }));
    fireEvent.click(
      screen.getByRole("button", { name: "Delete 143 events permanently" }),
    );
    await waitFor(() => expect(mutateIssue).toHaveBeenCalledTimes(1));
    const deliver = storeArchive([marker]);
    await act(async () => held.resolve());
    await screen.findByText("Issue deleted permanently.");
    expect(readPreferences("live").archive).toEqual([]);
    deliver();
    expect(readPreferences("live").archive).toEqual([]);
    expect(mutateIssue).toHaveBeenCalledTimes(1);
  });
  it("keeps a post-reopen archive created before the Reopen response arrives", async () => {
    const { api, page } = await synthetic();
    const row = page.items.find((item) => item.status === "resolved")!;
    const marker = archiveKey(row);
    const committed = Promise.withResolvers<void>();
    const response = Promise.withResolvers<void>();
    const mutateIssue = vi.fn<typeof api.mutateIssue>(async (...args) => {
      const result = await api.mutateIssue(...args);
      committed.resolve();
      await response.promise;
      return result;
    });
    window.history.replaceState({}, "", "/?project=intexuraos&status=resolved");
    render(<App api={{ ...api, mutateIssue }} />);
    fireEvent.click(
      await screen.findByRole("checkbox", { name: /^Select issue 44:/ }),
    );
    fireEvent.click(screen.getByLabelText("More group actions"));
    fireEvent.click(screen.getByRole("button", { name: "Reopen 1 issue" }));
    await committed.promise;
    const fresh = await api.getIssue(row.id, new AbortController().signal);
    expect(fresh.status).toBe("unresolved");
    expect(archiveKey(fresh)).toBe(marker);
    updateArchive([marker]);
    await act(async () => response.resolve());
    await screen.findByText("Reopen: 1 confirmed.");
    expect(readPreferences("live").archive).toEqual([marker]);
    expect(mutateIssue).toHaveBeenCalledExactlyOnceWith(
      "reopen",
      row.id,
      row.validator,
    );
  });
  it.each(["getItem", "setItem"] as const)(
    "reports failed local cleanup (%s) separately from a confirmed Resolve and never retries the write",
    async (method) => {
      const { api, page } = await synthetic();
      const marker = archiveKey(page.items.find((item) => item.id === 41)!);
      const held = Promise.withResolvers<void>();
      const mutateIssue = vi.fn<typeof api.mutateIssue>(async (...args) => {
        await held.promise;
        return api.mutateIssue(...args);
      });
      render(<App api={{ ...api, mutateIssue }} />);
      fireEvent.click(
        await screen.findByRole("checkbox", { name: /^Select issue 41:/ }),
      );
      fireEvent.click(screen.getByRole("button", { name: "Resolve 1 issue" }));
      await waitFor(() => expect(mutateIssue).toHaveBeenCalledTimes(1));
      updateArchive([marker]);
      const unavailable = vi
        .spyOn(Storage.prototype, method)
        .mockImplementation(() => {
          throw Error("unavailable");
        });
      await act(async () => held.resolve());
      await screen.findByText("Resolve: 1 confirmed.");
      expect(screen.getByText(/Archive not saved/)).toBeTruthy();
      unavailable.mockRestore();
      expect(readPreferences("live").archive).toEqual([marker]);
      expect(mutateIssue).toHaveBeenCalledTimes(1);
    },
  );
  it("keeps an in-flight target but drops its selection after it was hidden and restored", async () => {
    const { api, page } = await synthetic();
    const marker = archiveKey(page.items.find((row) => row.id === 41)!);
    const pending = Promise.withResolvers<"rejected">();
    const mutateIssue = vi.fn(() => pending.promise);
    render(<App api={{ ...api, mutateIssue }} />);
    const issue = () =>
      screen.queryByRole<HTMLInputElement>("checkbox", {
        name: /Select issue 41:/,
      });
    await typeErrorLink(41);
    fireEvent.click(issue()!);
    fireEvent.click(screen.getByRole("button", { name: "Resolve 1 issue" }));
    await waitFor(() => expect(mutateIssue).toHaveBeenCalledTimes(1));
    updateArchive([marker]);
    expect(issue()).toBeNull();
    updateArchive([]);
    await act(async () => pending.resolve("rejected"));
    await screen.findByText(/1 rejected/i);
    await waitFor(() => expect(issue()?.disabled).toBe(false));
    expect(issue()?.checked).toBe(false);
    expect(mutateIssue).toHaveBeenCalledTimes(1);
  });
  it("T12.3 keeps paging available after archiving an entire page without lifecycle mutations", async () => {
    const { api, page, rows } = await synthetic();
    const mutateIssue = vi.fn(api.mutateIssue);
    const operatorIssues = vi.fn(async (params: URLSearchParams) =>
      params.has("cursor")
        ? { ...page, items: rows.slice(2, 3), nextCursor: null, facets: null }
        : { ...page, items: rows.slice(0, 2), nextCursor: "next" },
    );
    render(<App api={{ ...api, operatorIssues, mutateIssue }} />);
    await userEvent.click(
      await screen.findByRole("checkbox", { name: /Select displayed/ }),
    );
    await userEvent.click(screen.getByRole("button", { name: "Archive here" }));
    await screen.findByText(
      /Hidden on this browser. Events and notifications continue/,
    );
    expect(screen.queryByRole("link", { name: /Item 0/ })).toBeNull();
    expect(
      screen.getByRole("heading", {
        name: "Loaded issues are hidden on this browser",
      }).hidden,
    ).toBe(false);
    expect(
      screen.getByText(
        "0 of 2 loaded · 2 hidden on this browser · More available",
      ),
    ).toBeTruthy();
    await userEvent.click(screen.getByRole("button", { name: "Load more" }));
    await screen.findByRole("link", { name: /Item 2/ });
    await userEvent.click(
      screen.getByRole("button", { name: "Hidden on this browser" }),
    );
    await screen.findByRole("link", { name: /Item 0/ });
    await userEvent.click(
      screen.getByRole("checkbox", { name: /Select displayed/ }),
    );
    await userEvent.click(screen.getByRole("button", { name: "Unarchive" }));
    expect(screen.queryByRole("link", { name: /Item 0/ })).toBeNull();
    expect(mutateIssue).not.toHaveBeenCalled();
  });
  it("explains a failed archive and repeated cursor without losing loaded results", async () => {
    const { api, page, rows } = await synthetic();
    const operatorIssues = vi.fn(async (params: URLSearchParams) => ({
      ...page,
      items: params.has("cursor") ? rows.slice(1, 2) : rows.slice(0, 1),
      nextCursor: "loop",
    }));
    render(<App api={{ ...api, operatorIssues }} />);
    await userEvent.click(
      await screen.findByRole("checkbox", { name: /Select displayed/ }),
    );
    vi.spyOn(Storage.prototype, "setItem").mockImplementation(() => {
      throw Error("denied");
    });
    await userEvent.click(screen.getByRole("button", { name: "Archive here" }));
    expect(screen.getByText(/Archive not saved/i)).not.toBeNull();
    expect(screen.getByRole("link", { name: /Item 0/ })).not.toBeNull();
    await userEvent.click(screen.getByRole("button", { name: "Load more" }));
    expect(
      await screen.findByRole("button", { name: /Restart/ }),
    ).not.toBeNull();
    expect(operatorIssues).toHaveBeenCalledTimes(2);
  });
});
describe("polling and keyboard navigation", () => {
  afterEach(() => {
    cleanup();
    localStorage.clear();
    vi.useRealTimers();
    vi.restoreAllMocks();
  });
  async function queue(
    seconds: number,
    query = "project=intexuraos&status=unresolved&window=30d&sort=events-desc",
  ) {
    const api = createFixtureApi();
    const page = await api.operatorIssues(
      new URLSearchParams("project=intexuraos&status=unresolved"),
      new AbortController().signal,
    );
    const operatorIssues = vi.fn<typeof api.operatorIssues>(async () => page);
    window.history.replaceState({}, "", "/?" + query);
    render(<App api={{ ...api, operatorIssues }} />);
    await typeErrorLink(41);
    const interval = screen.getByRole<HTMLSelectElement>("combobox", {
      name: "Automatic refresh",
    });
    expect(interval.value).toBe("30");
    fireEvent.change(interval, { target: { value: "0" } });
    vi.useFakeTimers();
    if (seconds)
      fireEvent.change(interval, { target: { value: String(seconds) } });
    const advance = (ms: number) =>
      act(async () => {
        await vi.advanceTimersByTimeAsync(ms);
      });
    return { operatorIssues, advance, page };
  }
  it.each(["live", "fixture"] as const)(
    "uses the %s display clock across the 24-hour boundary without changing the loaded snapshot",
    async (source) => {
      const api = createFixtureApi();
      const params = new URLSearchParams(
        "project=intexuraos&status=unresolved&window=30d",
      );
      const page = await api.operatorIssues(
        params,
        new AbortController().signal,
      );
      const time = (offset: number) =>
        new Date(Date.parse(page.serverTime) + offset).toISOString();
      const issue = {
        ...page.items.find((item) => item.id === 41)!,
        generation: 1,
        createdAt: time(-86400000 + 10000),
        lastMatchingAt: time(-20000),
      };
      const others = page.items.filter((item) => item.id !== 41);
      const displayed = {
        ...page,
        items: [issue, others[0]!],
        nextCursor: "original-cursor",
      };
      const poll = {
        ...displayed,
        serverTime: time(15000),
        asOf: time(15000),
        nextCursor: "changed-cursor",
      };
      const operatorIssues = vi
        .fn<typeof api.operatorIssues>()
        .mockResolvedValueOnce(displayed)
        .mockResolvedValueOnce(poll)
        .mockRejectedValueOnce(Error("temporarily unavailable"))
        .mockResolvedValueOnce({
          ...poll,
          revision: "changed",
          items: [...displayed.items].reverse(),
          serverTime: time(45000),
        })
        .mockResolvedValueOnce({
          ...displayed,
          items: others.slice(1),
          nextCursor: null,
          serverTime: time(75000),
        });
      window.history.replaceState({}, "", "/?" + params.toString());
      render(<App api={{ ...api, operatorIssues }} source={source} />);
      const link = await typeErrorLink(41);
      const href = link.getAttribute("href");
      const rows = () => [...document.querySelectorAll("[data-issue-row]")];
      const initial = rows();
      const row = within(initial[0] as HTMLElement);
      const selected = row.getByRole<HTMLInputElement>("checkbox");
      const interval = screen.getByRole("combobox", {
        name: "Automatic refresh",
      });
      fireEvent.change(interval, { target: { value: "0" } });
      vi.useFakeTimers();
      fireEvent.change(interval, { target: { value: "15" } });
      const advance = (ms: number) =>
        act(async () => {
          await vi.advanceTimersByTimeAsync(ms);
        });
      expect(row.getByText("New")).not.toBeNull();
      expect(row.getByText("just now")).not.toBeNull();
      await advance(15000);
      expect(operatorIssues).toHaveBeenCalledTimes(2);
      expect(Boolean(row.queryByText("New"))).toBe(source === "fixture");
      const age = source === "fixture" ? "just now" : "35 seconds ago";
      expect(row.getByText(age)).not.toBeNull();
      expect(screen.queryByText("Updates available")).toBeNull();
      await advance(15000);
      expect(
        screen.getByText(/Refresh unavailable. Results may be stale/),
      ).toBeTruthy();
      expect(screen.queryByText("No open issues")).toBeNull();
      expect(rows()).toEqual(initial);
      expect(row.getByText(age)).not.toBeNull();
      await advance(15000);
      expect(screen.getByText("Updates available")).not.toBeNull();
      expect(
        row.getByText(source === "fixture" ? "just now" : "1 minute ago"),
      ).not.toBeNull();
      expect(rows()).toEqual(initial);
      expect(link.getAttribute("href")).toBe(href);
      expect(
        new URL((link as HTMLAnchorElement).href).searchParams.get("asOf"),
      ).toBe(displayed.asOf);
      expect(location.search).toBe("?" + params.toString());
      expect(selected.checked).toBe(false);
      fireEvent.click(selected);
      await advance(30000);
      expect(operatorIssues).toHaveBeenCalledTimes(4);
      fireEvent.click(screen.getByRole("button", { name: "Load more" }));
      await advance(0);
      const more = operatorIssues.mock.calls[4]![0];
      expect(more.get("cursor")).toBe("original-cursor");
      expect(more.get("asOf")).toBe(displayed.asOf);
      expect(selected.checked).toBe(true);
      expect(
        row.getByText(source === "fixture" ? "just now" : "2 minutes ago"),
      ).not.toBeNull();
      expect(rows().slice(0, 2)).toEqual(initial);
      expect(rows()).toHaveLength(page.items.length);
    },
  );
  it.each(["15m", "custom"])(
    "compares actual occurrence bounds for %s when one expires and another arrives",
    async (windowKey) => {
      let now = "2026-07-30T11:54:00.000Z";
      const api = createFixtureApi(() => new Date(now));
      const params = new URLSearchParams(
        "project=intexuraos&status=unresolved&window=" + windowKey,
      );
      if (windowKey === "custom") {
        params.set("from", "2026-07-30T11:39:00.000Z");
        params.set("to", now);
      }
      const initial = await api.operatorIssues(
        params,
        new AbortController().signal,
      );
      now = "2026-07-30T12:06:00.000Z";
      const later = await api.operatorIssues(
        params,
        new AbortController().signal,
      );
      expect(initial.items.map((row) => row.id)).toEqual([45]);
      expect(later.items.map((row) => row.id)).toEqual([
        windowKey === "custom" ? 45 : 41,
      ]);
      const operatorIssues = vi
        .fn<typeof api.operatorIssues>()
        .mockResolvedValueOnce(initial)
        .mockResolvedValue(later);
      window.history.replaceState({}, "", "/?" + params.toString());
      render(<App api={{ ...api, operatorIssues }} />);
      const link = await typeErrorLink(45);
      const href = link.getAttribute("href");
      const interval = screen.getByRole("combobox", {
        name: "Automatic refresh",
      });
      fireEvent.change(interval, { target: { value: "0" } });
      vi.useFakeTimers();
      fireEvent.change(interval, { target: { value: "15" } });
      await act(() => vi.advanceTimersByTimeAsync(15000));
      expect(operatorIssues).toHaveBeenCalledTimes(2);
      expect(link.getAttribute("href")).toBe(href);
      expect(link.isConnected).toBe(true);
      expect(!!screen.queryByText("Updates available")).toBe(
        windowKey !== "custom",
      );
      expect(operatorIssues.mock.calls.at(-1)?.[0].toString()).toBe(
        params.toString(),
      );
    },
  );
  it.each([0, 15, 30, 60, 300])(
    "checks at %i seconds without pinning the previous window or moving rows",
    async (seconds) => {
      const { operatorIssues, advance, page } = await queue(seconds);
      operatorIssues
        .mockResolvedValueOnce({
          ...page,
          nextCursor: "new-token",
          chartTo: "2026-07-30T12:00:30.000Z",
        })
        .mockResolvedValueOnce({
          ...page,
          revision: "arrival-and-expiry",
          items: page.items.slice().reverse(),
        });
      const ids = () =>
        Array.from(document.querySelectorAll("[data-issue-row]"), (el) =>
          el.getAttribute("data-issue-row"),
        );
      const initial = ids();
      const step = (seconds || 600) * 1000;
      await advance(step - 1);
      expect(operatorIssues).toHaveBeenCalledTimes(1);
      await advance(1);
      expect(operatorIssues).toHaveBeenCalledTimes(seconds ? 2 : 1);
      expect(screen.queryByText("Updates available")).toBeNull();
      if (!seconds) return;
      const query = operatorIssues.mock.calls[1]![0];
      expect(query.has("asOf") || query.has("cursor")).toBe(false);
      expect(query.get("window")).toBe("30d");
      expect(query.get("sort")).toBe("events-desc");
      await advance(step);
      expect(screen.getByText("Updates available")).not.toBeNull();
      expect(ids()).toEqual(initial);
      operatorIssues.mockResolvedValueOnce({
        ...page,
        revision: "arrival-and-expiry",
        items: page.items.slice().reverse(),
      });
      fireEvent.click(screen.getByText("Updates available"));
      await advance(0);
      expect(ids()).toEqual(initial.reverse());
      expect(screen.queryByText("Updates available")).toBeNull();
    },
  );
  it("resumes once when a second tab hides the last selection and never restores it", async () => {
    const { operatorIssues, page, advance } = await queue(15);
    const marker = archiveKey(page.items.find((row) => row.id === 41)!);
    const issue = () =>
      screen.queryByRole<HTMLInputElement>("checkbox", {
        name: /Select issue 41:/,
      });
    fireEvent.click(issue()!);
    fireEvent.click(screen.getByRole("button", { name: "Delete 1 issue" }));
    await advance(15000);
    expect(operatorIssues).toHaveBeenCalledTimes(1);
    updateArchive([marker]);
    expect(screen.queryByRole("dialog")).toBeNull();
    expect(issue()).toBeNull();
    expect(
      screen.queryByRole("button", { name: "Clear selection" }),
    ).toBeNull();
    await advance(0);
    expect(operatorIssues).toHaveBeenCalledTimes(2);
    await advance(45000);
    expect(operatorIssues).toHaveBeenCalledTimes(5);
    updateArchive([]);
    expect(issue()?.checked).toBe(false);
    expect(
      screen.queryByRole("button", { name: "Resolve 1 issue" }),
    ).toBeNull();
  });

  it("drops a hidden range anchor and preserves the other explicit selections", async () => {
    const { operatorIssues, page, advance } = await queue(15);
    const boxes = () =>
      screen.getAllByRole<HTMLInputElement>("checkbox", {
        name: /^Select issue /,
      });
    const last = page.items.at(-1)!;
    expect(boxes()).toHaveLength(4);
    fireEvent.click(boxes()[0]!);
    fireEvent.click(boxes()[3]!);
    updateArchive([archiveKey(last)]);
    expect(boxes()).toHaveLength(3);
    await advance(30000);
    expect(operatorIssues).toHaveBeenCalledTimes(1);
    updateArchive([]);
    fireEvent.click(boxes()[1]!, { shiftKey: true });
    expect(boxes().map((box) => box.checked)).toEqual([
      true,
      true,
      false,
      false,
    ]);
    expect(
      screen.getByRole("button", { name: "Resolve 2 issues" }),
    ).toBeTruthy();
  });
  it("pauses for selection, a hidden page and offline, resumes once and prevents overlap", async () => {
    const { operatorIssues, advance, page } = await queue(15);
    const pending = Promise.withResolvers<typeof page>();
    operatorIssues.mockReturnValueOnce(pending.promise);
    await advance(60000);
    expect(operatorIssues).toHaveBeenCalledTimes(2);
    const checkbox = screen.getByRole("checkbox", { name: /Select issue 41:/ });
    fireEvent.click(checkbox);
    expect(operatorIssues.mock.calls[1]![1].aborted).toBe(true);
    pending.resolve({ ...page, revision: "late" });
    await advance(30000);
    expect(operatorIssues).toHaveBeenCalledTimes(2);
    expect(screen.queryByText("Updates available")).toBeNull();
    fireEvent.click(checkbox);
    await advance(0);
    expect(operatorIssues).toHaveBeenCalledTimes(3);
    const state = vi
      .spyOn(document, "visibilityState", "get")
      .mockReturnValue("hidden");
    // A timer can run before the queued visibilitychange handler.
    await advance(15000);
    expect(operatorIssues).toHaveBeenCalledTimes(3);
    fireEvent(document, new Event("visibilitychange"));
    await advance(30000);
    expect(operatorIssues).toHaveBeenCalledTimes(3);
    state.mockReturnValue("visible");
    fireEvent(document, new Event("visibilitychange"));
    fireEvent(document, new Event("visibilitychange"));
    await advance(0);
    expect(operatorIssues).toHaveBeenCalledTimes(4);
    fireEvent(window, new Event("offline"));
    await advance(30000);
    expect(operatorIssues).toHaveBeenCalledTimes(4);
    expect(screen.getByText(/Offline/)).not.toBeNull();
    operatorIssues.mockRejectedValueOnce(new Error("offline"));
    fireEvent(window, new Event("online"));
    await advance(0);
    expect(screen.getByText(/results may be stale/i)).not.toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "Retry" }));
    await advance(0);
    expect(operatorIssues).toHaveBeenCalledTimes(6);
    expect(screen.queryByText(/results may be stale/i)).toBeNull();
  });
  it("preserves custom endpoints and clears selection on deliberate refresh", async () => {
    const query =
      "project=intexuraos&status=unresolved&window=custom&from=2026-07-28T00:00:00.000Z&to=2026-07-30T12:00:00.000Z";
    const { operatorIssues, advance } = await queue(15, query);
    await advance(15000);
    const params = operatorIssues.mock.calls[1]![0];
    expect(params.get("from")).toBe("2026-07-28T00:00:00.000Z");
    expect(params.get("to")).toBe("2026-07-30T12:00:00.000Z");
    fireEvent.click(screen.getByRole("checkbox", { name: /Select issue 41:/ }));
    fireEvent.click(screen.getByRole("button", { name: "Refresh issues" }));
    await advance(0);
    expect(operatorIssues).toHaveBeenCalledTimes(3);
    expect(
      screen.getByRole<HTMLInputElement>("checkbox", {
        name: /Select issue 41:/,
      }).checked,
    ).toBe(false);
  });
});

describe("T09 issue list", () => {
  it("reports the loaded extent only for partial results", () => {
    expect(resultSummary(3, 3, 0, false)).toBe("3 issues");
    expect(resultSummary(1, 1, 0, false)).toBe("1 issue");
    expect(resultSummary(12, 3, 9, true)).toBe(
      "3 of 12 loaded · 9 hidden on this browser · More available",
    );
    expect(resultSummary(1, 1, 0, true)).toBe("1 of 1 loaded · More available");
  });
  it("preserves URL and API values for renamed filters", () => {
    const params = new URLSearchParams({
      status: statusOptions.find(
        ([, label]) => label === "Hidden on this browser",
      )![0],
      window: windows.find(([, label]) => label === "All retained events")![0],
    });
    expect(operatorParams(params).toString()).toBe(
      "status=unresolved&window=all",
    );
    expect(params.toString()).toBe("status=archived&window=all");
  });
});
