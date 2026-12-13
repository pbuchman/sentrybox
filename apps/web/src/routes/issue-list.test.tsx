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

  it("requires a project before showing issues and stores the scope in the URL", async () => {
    render(<App api={createFixtureApi()} />);

    const chooser = await screen.findByRole("heading", {
      name: "Choose a project",
    });
    const chooserSection = chooser.closest("section");
    expect(chooserSection).not.toBeNull();
    await userEvent.click(
      within(chooserSection!).getByRole("button", { name: "IntexuraOS" }),
    );

    expect(
      await screen.findByRole("heading", { name: "Issues" }),
    ).not.toBeNull();
    expect(await typeErrorLink(41)).not.toBeNull();
    expect(window.location.search).toBe(
      "?project=intexuraos&status=unresolved",
    );
    expect(screen.getByText("System healthy")).not.toBeNull();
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
      screen.getByRole("button", { name: "Billing Portal" }),
    );

    await waitFor(() =>
      expect(window.location.search).toBe(
        "?project=billing-portal&status=unresolved",
      ),
    );
    expect(
      await screen.findByRole("link", {
        name: "Invoice export failed during PDF rendering",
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
    const listIssues = vi.fn(base.listIssues);
    render(<App api={{ ...base, listIssues }} />);
    await typeErrorLink(41);

    await userEvent.click(screen.getByRole("button", { name: "Filters" }));
    await userEvent.click(screen.getByRole("checkbox", { name: /warn/i }));
    expect(window.location.search).not.toContain("level=warn");
    await userEvent.click(screen.getByRole("button", { name: "Show issues" }));

    await waitFor(() => {
      const query = listIssues.mock.calls.at(-1)?.[0];
      expect(query?.get("project")).toBe("intexuraos");
      expect(query?.get("level")).toBe("warn");
    });
    expect(window.location.search).toContain("level=warn");
    expect(screen.getByRole("button", { name: /warn/i })).not.toBeNull();
    expect(
      await screen.findByRole("link", {
        name: "Message delivery returned an invalid response",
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
    window.history.replaceState(
      {},
      "",
      "/?project=intexuraos&status=unresolved",
    );
    const base = createFixtureApi();
    const listIssues = vi.fn(base.listIssues);
    const view = render(<App api={{ ...base, listIssues }} />);
    await typeErrorLink(41);

    await userEvent.click(screen.getByRole("button", { name: "All" }));

    await waitFor(() =>
      expect(window.location.search).toBe("?project=intexuraos&status=all"),
    );
    expect(listIssues.mock.calls.at(-1)?.[0].has("status")).toBe(false);

    view.unmount();
    const reloaded = createFixtureApi();
    const reloadedListIssues = vi.fn(reloaded.listIssues);
    render(<App api={{ ...reloaded, listIssues: reloadedListIssues }} />);
    await typeErrorLink(41);
    expect(
      screen.getByRole("button", { name: "All" }).getAttribute("aria-pressed"),
    ).toBe("true");
    expect(reloadedListIssues.mock.calls.at(-1)?.[0].has("status")).toBe(false);
  });

  it("canonicalizes unsupported list state from a shared URL", async () => {
    window.history.replaceState(
      {},
      "",
      "/?project=intexuraos&status=broken&sort=unknown&cursor=stale",
    );
    const base = createFixtureApi();
    const listIssues = vi.fn(base.listIssues);
    render(<App api={{ ...base, listIssues }} />);

    await typeErrorLink(41);

    expect(window.location.search).toBe(
      "?project=intexuraos&status=unresolved",
    );
    expect(
      screen.getByRole<HTMLSelectElement>("combobox", {
        name: "Sort issues",
      }).value,
    ).toBe("last-desc");
    expect(listIssues.mock.calls.at(-1)?.[0].has("limit")).toBe(false);
  });

  it("debounces search and keeps the project constraint", async () => {
    window.history.replaceState(
      {},
      "",
      "/?project=intexuraos&status=unresolved",
    );
    const base = createFixtureApi();
    const listIssues = vi.fn(base.listIssues);
    render(<App api={{ ...base, listIssues }} />);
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
        name: "TimeoutError: upstream request exceeded 10s",
      }),
    ).not.toBeNull();
    const query = listIssues.mock.calls.at(-1)?.[0];
    expect(query?.get("project")).toBe("intexuraos");
  });

  it("explains an empty result and restores the project default", async () => {
    window.history.replaceState(
      {},
      "",
      "/?project=intexuraos&status=unresolved&level=fatal&query=missing",
    );
    render(<App api={createFixtureApi()} />);
    expect(
      await screen.findByRole("heading", {
        name: "No issues match these filters",
      }),
    ).not.toBeNull();

    await userEvent.click(
      screen.getByRole("button", { name: "Clear filters" }),
    );

    expect(await typeErrorLink(41)).not.toBeNull();
    expect(window.location.search).toBe(
      "?project=intexuraos&status=unresolved",
    );
  });

  it("names a project-catalog failure and recovers without reloading the page", async () => {
    const base = createFixtureApi();
    const listProjects = vi
      .fn(base.listProjects)
      .mockRejectedValueOnce(new Error("offline"));
    render(<App api={{ ...base, listProjects }} />);

    expect(
      await screen.findByRole("heading", {
        name: "Projects could not be loaded",
      }),
    ).not.toBeNull();
    await userEvent.click(screen.getByRole("button", { name: "Try again" }));

    expect(
      await screen.findByRole("heading", { name: "Choose a project" }),
    ).not.toBeNull();
    expect(listProjects).toHaveBeenCalledTimes(2);
  });
});

async function typeErrorLink(id: number) {
  const links = await screen.findAllByRole("link", {
    name: "TypeError: Cannot read properties of undefined",
  });
  const link = links.find(
    (el) =>
      new URL((el as HTMLAnchorElement).href).searchParams.get("issue") ===
      String(id),
  );
  if (!link) throw new Error("Expected stable TypeError identity");
  return link;
}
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
    await userEvent.click(screen.getByRole("button", { name: "IntexuraOS" }));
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
    expect(projectCounts).not.toHaveBeenCalled();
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
      operatorIssues = vi.fn(api.operatorIssues),
      listIssues = vi.fn(api.listIssues);
    render(<App api={{ ...api, listIssues, operatorIssues }} />);
    await typeErrorLink(41);
    const input = screen.getByRole<HTMLInputElement>("searchbox", {
      name: "Search issues",
    });
    return { input, listIssues, operatorIssues };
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
      const { input, listIssues, operatorIssues } = await open();
      vi.useFakeTimers();
      fireEvent.change(input, { target: { value: "absent-needle" } });
      await act(() => vi.advanceTimersByTimeAsync(ms));
      fireEvent.click(screen.getByRole("button", { name: "Billing Portal" }));
      await act(() => vi.advanceTimersByTimeAsync(700));
      vi.useRealTimers();
      await screen.findByRole("link", { name: /Invoice export failed/ });
      const calls = [...listIssues.mock.calls, ...operatorIssues.mock.calls]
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
