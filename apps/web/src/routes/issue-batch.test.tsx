import type { OperatorRow } from "../api/operator-contract.js";
import {
  act,
  cleanup,
  render,
  screen,
  waitFor,
  within,
} from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { IssueMutationResult, OperatorApi } from "../api/client.js";
import { createFixtureApi } from "../api/fixture-api.js";
import { App } from "../app.js";

const TITLE =
  /^intexuraos#41 · .+ · TypeError: Cannot read properties of undefined$/;

async function open(
  api: OperatorApi = createFixtureApi(),
  search = "project=intexuraos&status=all",
  readOnly = false,
) {
  window.history.replaceState({}, "", `/?${search}`);
  render(<App api={api} readOnly={readOnly} />);
  const links = await screen.findAllByRole("link", { name: TITLE });
  const link = links.find((el) =>
    el.getAttribute("href")?.includes("issue=41"),
  );
  if (!link) throw new Error("Expected issue 41");
  return link;
}

function delayed<T>() {
  let complete!: (value: T) => void;
  const promise = new Promise<T>((resolve) => {
    complete = resolve;
  });
  return { promise, complete };
}

function checkboxes() {
  return screen.getAllByRole("checkbox", { name: /^Select issue / });
}

async function setupPaginated() {
  const base = createFixtureApi();
  const response = await base.operatorIssues(
    new URLSearchParams("project=intexuraos"),
    new AbortController().signal,
  );
  const first = response.items.find((i) => i.id === 41),
    second = response.items.find((i) => i.id === 42);
  if (!first || !second) throw new Error("Missing synthetic issues");
  const extra = {
    ...second,
    id: 304,
    title: "Synthetic additional issue",
    source: {
      ...second.source,
      title: "Synthetic additional issue",
      exceptionType: null,
    },
  };
  return { base, response, first, second, extra };
}

describe("batch issue list", () => {
  afterEach(cleanup);

  async function cancelDraft() {
    const initial = location.href;
    await userEvent.click(screen.getByRole("button", { name: "Filters" }));
    const dialog = screen.getByRole("dialog", { name: "Filters" });
    await userEvent.click(
      within(dialog).getByRole("checkbox", { name: /staging/i }),
    );
    await userEvent.keyboard("{Escape}");
    expect(screen.queryByRole("dialog")).toBeNull();
    expect(location.href).toBe(initial);
  }

  it("finishes the frozen batch after cancelling a same-scope filter draft", async () => {
    const base = createFixtureApi();
    const wait = delayed<void>();
    let slot = 0;
    const mutateIssue = vi.fn<OperatorApi["mutateIssue"]>(async (...args) => {
      const index = slot++;
      await wait.promise;
      if (index === 0) return base.mutateIssue(...args);
      return index === 1 ? "unknown" : "rejected";
    });
    await open(
      { ...base, mutateIssue },
      "project=intexuraos&status=unresolved",
    );
    const ids = checkboxes().map((el) =>
      Number(el.getAttribute("data-issue-checkbox")),
    );
    expect(ids).toHaveLength(4);
    await userEvent.click(
      screen.getByRole("checkbox", { name: /^Select displayed/ }),
    );
    await userEvent.click(
      screen.getByRole("button", { name: "Resolve 4 issues" }),
    );
    await waitFor(() => expect(mutateIssue).toHaveBeenCalledTimes(3));
    await cancelDraft();
    await act(async () => wait.complete());
    await screen.findByText(/1 confirmed, 2 rejected, 1 unconfirmed/);
    expect(mutateIssue.mock.calls.map(([, id]) => id)).toEqual(ids);
    await userEvent.click(screen.getByText("Issues needing attention (3)"));
    expect(
      screen.getByText(
        new RegExp("#" + String(ids[1]) + ": Outcome not confirmed"),
      ),
    ).toBeTruthy();
    for (const id of ids.slice(2))
      expect(
        screen.getByText(new RegExp("#" + String(id) + ": Action rejected")),
      ).toBeTruthy();
    await waitFor(() => expect(checkboxes()).toHaveLength(3));
    expect(
      (await base.projectCounts(new AbortController().signal)).intexuraos,
    ).toBe(3);
  });

  it("keeps unresolved outcomes and the write block through draft cancellation after a failed refresh", async () => {
    const base = createFixtureApi();
    const mutateIssue = vi
      .fn<OperatorApi["mutateIssue"]>()
      .mockResolvedValue("unknown");
    const operatorIssues = vi.fn<OperatorApi["operatorIssues"]>((...args) => {
      if (mutateIssue.mock.calls.length)
        return Promise.reject(new Error("offline"));
      return base.operatorIssues(...args);
    });
    await open({ ...base, operatorIssues, mutateIssue });
    await userEvent.click(
      screen.getByRole("checkbox", { name: /^Select issue 41:/ }),
    );
    await userEvent.click(
      screen.getByRole("button", { name: "Resolve 1 issue" }),
    );
    await screen.findByRole("button", { name: "Retry refresh" });
    await cancelDraft();
    expect(screen.getByText(/1 unconfirmed/)).toBeTruthy();
    expect(screen.getByText(/#41: Outcome not confirmed/)).toBeTruthy();
    expect(checkboxes().every((el) => (el as HTMLInputElement).disabled)).toBe(
      true,
    );
    expect(operatorIssues).toHaveBeenCalledTimes(2);
    expect(mutateIssue).toHaveBeenCalledTimes(1);
  });

  it("keeps stale and uncertain targets unselected pending a successful reread and refreshes once", async () => {
    const { base, response, first, second } = await setupPaginated();
    const mutateIssue = vi
      .fn()
      .mockResolvedValueOnce("stale")
      .mockResolvedValueOnce("unknown");
    let reads = 0;
    const operatorIssues = vi.fn(async () => {
      if (++reads === 2) throw new Error("offline");
      return { ...response, items: [first, second], nextCursor: null };
    });
    await open({ ...base, operatorIssues, mutateIssue });
    await userEvent.click(
      screen.getByRole("checkbox", { name: /^Select displayed/ }),
    );
    const button = screen.getByRole("button", { name: "Resolve 2 issues" });
    await userEvent.dblClick(button);
    await screen.findByText(/1 stale, 1 unconfirmed/i);
    expect(operatorIssues).toHaveBeenCalledTimes(2);
    expect(mutateIssue).toHaveBeenCalledTimes(2);
    for (const box of checkboxes())
      expect(
        (box as HTMLInputElement).checked ||
          !(box as HTMLInputElement).disabled,
      ).toBe(false);
    await userEvent.click(
      screen.getByRole("button", { name: "Retry refresh" }),
    );
    await waitFor(() =>
      expect(
        checkboxes().every((el) => !(el as HTMLInputElement).disabled),
      ).toBe(true),
    );
    expect(screen.queryByRole("button", { name: /Resolve 2/ })).toBeNull();
    expect(mutateIssue).toHaveBeenCalledTimes(2);
  });
  it("rechecks the enabled project at confirmation", async () => {
    const { base } = await setupPaginated();
    let enabled = true;
    const listProjects = vi.fn(async (signal: AbortSignal) => {
      const list = await base.listProjects(signal);
      return {
        ...list,
        items: list.items.map((item) => ({ ...item, enabled })),
      };
    });
    const mutateIssue = vi.fn(base.mutateIssue);
    await open({ ...base, listProjects, mutateIssue });
    await userEvent.click(checkboxes()[0]!);
    await userEvent.click(
      screen.getByRole("button", { name: "Delete 1 issue" }),
    );
    enabled = false;
    await userEvent.click(
      screen.getByRole("button", { name: "Delete 1 issue permanently" }),
    );
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
    expect(mutateIssue).not.toHaveBeenCalled();
  });
  it("makes selection explicit, skips resolved rows and never mutates in read-only mode", async () => {
    const base = createFixtureApi();
    const mutateIssue = vi.fn(base.mutateIssue);
    await open({ ...base, mutateIssue });
    const check = screen.getByRole("checkbox", {
      name: /^Select displayed issues/,
    });
    await userEvent.click(checkboxes()[0]!);
    expect((check as HTMLInputElement).indeterminate).toBe(true);
    await userEvent.click(check);
    const resolve = screen.getByRole("button", { name: /^Resolve [1-9]/ });
    await userEvent.click(resolve);
    await screen.findByText(/confirmed/i);
    const resolved = (
      await base.operatorIssues(
        new URLSearchParams("project=intexuraos"),
        new AbortController().signal,
      )
    ).items;
    expect(resolved.every((issue) => issue.status === "resolved")).toBe(true);
    expect(mutateIssue.mock.calls.length).toBeLessThan(resolved.length);
    cleanup();
    await open({ ...base, mutateIssue }, "project=intexuraos&status=all", true);
    expect(
      screen.queryByRole("checkbox", { name: /^Select displayed issues/ }),
    ).toBeNull();
  });

  it("does not select newly loaded rows or a foreign project supplied by a response", async () => {
    const { base, response, first, extra } = await setupPaginated();
    const alien = {
      ...extra,
      id: 999,
      title: "Foreign issue",
      source: { ...extra.source, title: "Foreign issue" },
      project: { ...extra.project, slug: "billing-portal" },
    };
    const operatorIssues = vi.fn(async (filters: URLSearchParams) =>
      filters.has("cursor")
        ? { ...response, items: [extra, alien], nextCursor: null }
        : { ...response, items: [first], nextCursor: "cursor1" },
    );
    const mutateIssue = vi.fn(
      async (): Promise<IssueMutationResult> => "confirmed",
    );
    await open(
      { ...base, operatorIssues, mutateIssue },
      "project=intexuraos&project=billing-portal&status=all",
    );
    expect(operatorIssues.mock.calls[0]?.[0].getAll("project")).toEqual([
      "intexuraos",
    ]);
    expect(
      screen.queryByRole("checkbox", { name: /^Select displayed issues/ }),
    ).toBeNull();
    expect(screen.getByText(/reselect/i)).not.toBeNull();
    expect(mutateIssue).not.toHaveBeenCalled();
    await userEvent.click(
      screen.getByRole("button", { name: /^IntexuraOS\b/ }),
    );
    await screen.findByRole("checkbox", { name: /^Select displayed issues/ });
    await userEvent.click(
      screen.getByRole("checkbox", { name: /^Select displayed issues/ }),
    );
    await userEvent.click(screen.getByRole("button", { name: "Load more" }));
    await screen.findByRole("link", {
      name: /^intexuraos#304 · .+ · Synthetic additional issue$/,
    });
    expect(
      screen.queryByRole("checkbox", { name: /Select issue .*Foreign issue/ }),
    ).toBeNull();
    expect((checkboxes()[1] as HTMLInputElement).checked).toBe(false);
    await userEvent.click(
      screen.getByRole("button", { name: "Delete 1 issue" }),
    );
    const dialog = screen.getByRole("dialog");
    expect(within(dialog).getByRole("button", { name: "Cancel" })).toBe(
      document.activeElement,
    );
    await userEvent.keyboard("{Escape}");
    expect(screen.getByRole("button", { name: "Delete 1 issue" })).toBe(
      document.activeElement,
    );
    expect(mutateIssue).not.toHaveBeenCalled();
    await userEvent.click(
      screen.getByRole("button", { name: "Delete 1 issue" }),
    );
    await userEvent.click(
      within(screen.getByRole("dialog")).getByRole("button", {
        name: "Delete 1 issue permanently",
      }),
    );
    await waitFor(() =>
      expect(mutateIssue.mock.calls).toEqual([
        ["delete", first.id, first.validator],
      ]),
    );
  });

  it("invalidates old pagination after delete and leaves failed reads separate from unconfirmed writes", async () => {
    const { base, response, first, second, extra } = await setupPaginated();
    const oldPage = delayed<typeof response>();
    let refreshed = false;
    let rejectRefresh = true;
    const mutateIssue = vi.fn(
      async (_action: string, id: number): Promise<IssueMutationResult> => {
        refreshed = true;
        if (id === first.id) return "confirmed";
        return "unknown";
      },
    );
    const operatorIssues = vi.fn(async (filters: URLSearchParams) => {
      if (filters.has("cursor")) return oldPage.promise;
      if (!refreshed)
        return { ...response, items: [first, second], nextCursor: "old" };
      if (rejectRefresh) throw new Error("unavailable");
      return {
        ...response,
        items: [{ ...second, generation: second.generation + 1 }],
        nextCursor: null,
      };
    });
    await open({ ...base, operatorIssues, mutateIssue });
    await userEvent.click(
      screen.getByRole("checkbox", { name: /^Select displayed issues/ }),
    );
    await userEvent.click(screen.getByRole("button", { name: "Load more" }));
    await userEvent.click(
      screen.getByRole("button", { name: "Delete 2 issues" }),
    );
    await userEvent.click(
      within(screen.getByRole("dialog")).getByRole("button", {
        name: "Delete 2 issues permanently",
      }),
    );
    await screen.findByText(/1 unconfirmed/i);
    expect(document.activeElement).not.toBe(document.body);
    expect((checkboxes()[0] as HTMLInputElement).disabled).toBe(true);
    rejectRefresh = false;
    await userEvent.click(
      screen.getByRole("button", { name: "Retry refresh" }),
    );
    await waitFor(() =>
      expect((checkboxes()[0] as HTMLInputElement).disabled).toBe(false),
    );
    await act(async () =>
      oldPage.complete({
        ...response,
        items: [first, extra],
        nextCursor: "stale",
      }),
    );
    expect(screen.queryByRole("link", { name: TITLE })).toBeNull();
    expect(
      screen.queryByRole("link", {
        name: /^intexuraos#304 · .+ · Synthetic additional issue$/,
      }),
    ).toBeNull();
    expect((checkboxes()[0] as HTMLInputElement).checked).toBe(false);
    expect(mutateIssue.mock.calls).toEqual([
      ["delete", first.id, first.validator],
      ["delete", second.id, second.validator],
    ]);
  });

  it("does not dispatch abandoned writes and revalidates the new route before making stale rows actionable", async () => {
    const { base, response, first, second } = await setupPaginated();
    const pending = delayed<IssueMutationResult>();
    const extra = (n: number): OperatorRow => ({
      ...first,
      id: 299 + n,
      title: `Extra ${String(n)}`,
    });
    let oldBatchDrained = false;
    let rejectRefresh = true;
    const mutateIssue = vi.fn(async () => pending.promise);
    const operatorIssues = vi.fn(async (filters: URLSearchParams) => {
      if (filters.get("status") === "unresolved") {
        if (oldBatchDrained && rejectRefresh) throw new Error("unavailable");
        return {
          ...response,
          items: oldBatchDrained ? [second] : [first, second],
          nextCursor: null,
        };
      }
      return {
        ...response,
        items: [first, extra(1), extra(2), extra(3)],
        nextCursor: null,
      };
    });
    await open({ ...base, operatorIssues, mutateIssue });
    await userEvent.click(
      screen.getByRole("checkbox", { name: /^Select displayed issues/ }),
    );
    await userEvent.click(
      screen.getByRole("button", { name: "Delete 4 issues" }),
    );
    await userEvent.click(
      screen.getByRole("button", { name: "Delete 4 issues permanently" }),
    );
    expect(mutateIssue).toHaveBeenCalledTimes(3);
    await act(async () => {
      window.history.pushState(
        {},
        "",
        "/?project=intexuraos&status=unresolved",
      );
      window.dispatchEvent(new PopStateEvent("popstate"));
    });
    await screen.findByRole("link", {
      name: /^intexuraos#42 · .+ · TimeoutError:/,
    });
    expect((checkboxes()[0] as HTMLInputElement).disabled).toBe(true);
    oldBatchDrained = true;
    await act(async () => pending.complete("confirmed"));
    await screen.findByRole("button", { name: "Retry refresh" });
    expect((checkboxes()[0] as HTMLInputElement).disabled).toBe(true);
    rejectRefresh = false;
    await userEvent.click(
      screen.getByRole("button", { name: "Retry refresh" }),
    );
    await waitFor(() =>
      expect((checkboxes()[0] as HTMLInputElement).disabled).toBe(false),
    );
    expect(screen.queryByRole("link", { name: TITLE })).toBeNull();
    expect(mutateIssue).toHaveBeenCalledTimes(3);
    expect(screen.queryByText(/Delete:.* confirmed/i)).toBeNull();
  });

  it("refreshes the loaded extent using unique in-project IDs and retains visible rejected selections", async () => {
    const { base, response, first, second, extra } = await setupPaginated();
    const newlyArrived = { ...extra, id: 777, title: "Synthetic arrival" };
    const foreign = {
      ...newlyArrived,
      id: 999,
      project: { ...newlyArrived.project, slug: "billing-portal" },
    };
    let mutated = false;
    const operatorIssues = vi.fn(async (filters: URLSearchParams) => {
      const cursor = filters.get("cursor");
      if (!mutated)
        return cursor === null
          ? { ...response, items: [first, second], nextCursor: "initial-more" }
          : { ...response, items: [extra], nextCursor: null };
      if (cursor === "refresh-final")
        return { ...response, items: [second], nextCursor: null };
      if (cursor === "refresh-more")
        return {
          ...response,
          items: [extra, foreign],
          nextCursor: "refresh-final",
        };
      return {
        ...response,
        items: [extra, newlyArrived],
        nextCursor: "refresh-more",
      };
    });
    const mutateIssue = vi.fn(
      async (_action: string, id: number): Promise<IssueMutationResult> => {
        mutated = true;
        return id === first.id ? "confirmed" : "rejected";
      },
    );
    await open({ ...base, operatorIssues, mutateIssue });
    await userEvent.click(screen.getByRole("button", { name: "Load more" }));
    await screen.findByRole("link", {
      name: /^intexuraos#304 · .+ · Synthetic additional issue$/,
    });
    await userEvent.click(
      screen.getByRole("checkbox", {
        name: new RegExp(`^Select issue ${String(first.id)}:`),
      }),
    );
    await userEvent.click(
      screen.getByRole("checkbox", {
        name: new RegExp(`^Select issue ${String(second.id)}:`),
      }),
    );
    await userEvent.click(
      screen.getByRole("button", { name: "Delete 2 issues" }),
    );
    await userEvent.click(
      screen.getByRole("button", { name: "Delete 2 issues permanently" }),
    );
    await screen.findByText(/1 rejected/);
    const rejected = screen.getByRole("checkbox", {
      name: new RegExp(`^Select issue ${String(second.id)}:`),
    }) as HTMLInputElement;
    expect(rejected.checked).toBe(true);
    expect(document.activeElement).toBe(rejected);
    expect(
      operatorIssues.mock.calls.some(
        ([params]) => params.get("cursor") === "refresh-final",
      ),
    ).toBe(true);
  });

  it("does not leave the replacement scope blocked while the shared catalogue is preserved", async () => {
    const { base, response, first, second } = await setupPaginated();
    const mutation = delayed<IssueMutationResult>();
    const mutateIssue = vi.fn(async () => mutation.promise);
    const listProjects = vi.fn(base.listProjects);
    const operatorIssues = vi.fn(async (filters: URLSearchParams) => ({
      ...response,
      items:
        filters.get("status") === "resolved"
          ? [{ ...second, status: "resolved" as const }]
          : [first],
      nextCursor: null,
    }));
    await open({ ...base, listProjects, operatorIssues, mutateIssue });
    await userEvent.click(
      screen.getByRole("checkbox", { name: /^Select displayed issues/ }),
    );
    await userEvent.click(
      screen.getByRole("button", { name: "Resolve 1 issue" }),
    );
    expect(mutateIssue).toHaveBeenCalledTimes(1);

    await act(async () => {
      window.history.pushState({}, "", "/?project=intexuraos&status=resolved");
      window.dispatchEvent(new PopStateEvent("popstate"));
    });
    expect(screen.queryByText("Loading projects…")).toBeNull();
    expect(listProjects).toHaveBeenCalledTimes(2); // Initial catalogue plus the pre-dispatch check.
    // The persistent catalogue now lets the replacement route load at once.
    await screen.findByRole("link", {
      name: /^intexuraos#42 · .+ · TimeoutError:/,
    });

    await act(async () => {
      mutation.complete("confirmed");
    });
    await screen.findByRole("link", {
      name: /^intexuraos#42 · .+ · TimeoutError:/,
    });
    expect(
      operatorIssues.mock.calls.filter(
        ([filters]) => filters.get("status") === "resolved",
      ),
    ).toHaveLength(2); // Initial read, followed by one abandoned-drain reconciliation.
    await waitFor(() => {
      expect((checkboxes()[0] as HTMLInputElement).disabled).toBe(false);
    });
  });
});
describe("open project counts during issue writes", () => {
  afterEach(cleanup);
  type Case = "Resolve" | "Reopen" | "Delete" | "Detail";
  async function begin(action: Case, read?: OperatorApi["projectCounts"]) {
    const { base, first } = await setupPaginated();
    if (action === "Reopen") {
      expect(await base.mutateIssue("resolve", first.id, first.validator)).toBe(
        "confirmed",
      );
    }
    const barrier = delayed<void>();
    const mutateIssue = vi.fn<OperatorApi["mutateIssue"]>(async (...args) => {
      await barrier.promise;
      return base.mutateIssue(...args);
    });
    const projectCounts = vi.fn(read ?? base.projectCounts);
    const api = { ...base, mutateIssue, projectCounts };
    if (action === "Detail") {
      window.history.replaceState({}, "", "/?project=intexuraos&issue=41");
      render(<App api={api} />);
      await screen.findByLabelText("Selected occurrence metadata");
      await userEvent.click(screen.getByRole("button", { name: "Resolve" }));
    } else {
      await open(api);
      await userEvent.click(
        screen.getByRole("checkbox", { name: /^Select issue 41:/ }),
      );
      if (action === "Reopen")
        await userEvent.click(screen.getByLabelText("More group actions"));
      await userEvent.click(
        screen.getByRole("button", { name: action + " 1 issue" }),
      );
      if (action === "Delete")
        await userEvent.click(
          screen.getByRole("button", { name: "Delete 1 issue permanently" }),
        );
    }
    await waitFor(() => expect(mutateIssue).toHaveBeenCalledTimes(1));
    const finish = async () => {
      await act(async () => {
        barrier.complete();
        expect(await mutateIssue.mock.results[0]!.value).toBe("confirmed");
      });
    };
    const openPicker = async () => {
      await userEvent.click(
        screen.getByRole("button", { name: "Choose projects" }),
      );
      const option = await screen.findByRole("checkbox", {
        name: "IntexuraOS",
      });
      const count = () =>
        option.closest("label")?.querySelector(".project-count")?.textContent;
      return { option, count };
    };
    return { projectCounts, openPicker, finish };
  }
  it.each(["Resolve", "Reopen", "Delete"] as const)(
    "updates an already open picker after %s without losing selection",
    async (action) => {
      const { projectCounts, openPicker, finish } = await begin(action);
      const { option, count } = await openPicker();
      await waitFor(() =>
        expect(count()).toBe(action === "Reopen" ? "3" : "4"),
      );
      expect(projectCounts).toHaveBeenCalledTimes(1);
      await finish();
      await waitFor(() =>
        expect(count()).toBe(action === "Reopen" ? "4" : "3"),
      );
      expect(projectCounts).toHaveBeenCalledTimes(2);
      expect(option.isConnected).toBe(true);
      expect((option as HTMLInputElement).checked).toBe(true);
    },
  );
  it("T08.1 updates the open chooser after a detail write without losing focus", async () => {
    const { projectCounts, openPicker, finish } = await begin("Detail");
    const before = await openPicker();
    await waitFor(() => expect(before.count()).toBe("4"));
    const dialog = screen.getByRole("dialog", { name: "Choose projects" });
    before.option.focus();
    await finish();
    await screen.findByLabelText("Selected occurrence metadata");
    await waitFor(() => expect(before.count()).toBe("3"));
    expect(dialog.isConnected).toBe(true);
    expect(before.option.isConnected).toBe(true);
    expect((before.option as HTMLInputElement).checked).toBe(true);
    expect(document.activeElement).toBe(before.option);
    expect(projectCounts.mock.calls[0]![0].aborted).toBe(true);
    expect(projectCounts).toHaveBeenCalledTimes(2);
  });
  it("discards a delayed count and marks a pending replacement", async () => {
    const old = delayed<Record<string, number>>();
    const fresh = delayed<Record<string, number>>();
    let calls = 0;
    const { projectCounts, openPicker, finish } = await begin("Resolve", () =>
      ++calls === 1 ? old.promise : fresh.promise,
    );
    const { count } = await openPicker();
    expect(projectCounts).toHaveBeenCalledTimes(1);
    await finish();
    await waitFor(() => expect(projectCounts).toHaveBeenCalledTimes(2));
    expect(projectCounts.mock.calls[0]![0].aborted).toBe(true);
    expect(count()).toBe("—");
    await act(async () => fresh.complete({ intexuraos: 3 }));
    expect(count()).toBe("3");
    await act(async () => old.complete({ intexuraos: 4 }));
    expect(count()).toBe("3");
  });
  it("clears the old count when a replacement read fails", async () => {
    let calls = 0;
    const { openPicker, finish } = await begin("Resolve", async () => {
      if (++calls === 1) return { intexuraos: 4 };
      throw Error("Unavailable");
    });
    const { count } = await openPicker();
    await waitFor(() => expect(count()).toBe("4"));
    await finish();
    expect(await screen.findByText(/Counts unavailable/)).not.toBeNull();
    expect(count()).toBe("—");
  });
  it("T08.1 refreshes the rail once per write with the picker closed", async () => {
    const { projectCounts, openPicker, finish } = await begin("Resolve");
    const rail = screen.getByRole("button", { name: /^IntexuraOS\b/ });
    const retained = () => rail.querySelector(".project-count")?.textContent;
    const all = screen.getByRole("button", { name: /^All projects\b/ });
    const total = () => all.querySelector(".project-count")?.textContent;
    expect(projectCounts).toHaveBeenCalledTimes(1);
    expect(retained()).toBe("4");
    expect(total()).toBe("7");
    await finish();
    await waitFor(() => expect(retained()).toBe("3"));
    expect(total()).toBe("6");
    expect(projectCounts).toHaveBeenCalledTimes(2);
    const { count } = await openPicker();
    expect(count()).toBe("3");
    expect(projectCounts).toHaveBeenCalledTimes(2);
  });
});
