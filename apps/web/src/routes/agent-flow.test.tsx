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
import { ApiRequestError, type OperatorApi } from "../api/client.js";
import { createFixtureApi } from "../api/fixture-api.js";
import { App } from "../app.js";
import { facetToken } from "../issue-query.js";

const project = "project=intexuraos";
const send41 = /^Send to agent intexuraos#41$/;
const resolutionWarning =
  /Resolving cancels active agent tasks.*outside SentryBox may continue/;
function open(api: OperatorApi, filters = project, readOnly = false) {
  history.replaceState({}, "", "/?" + filters);
  render(<App api={api} readOnly={readOnly} />);
}

describe("agent queue in the web console", () => {
  afterEach(() => {
    cleanup();
    localStorage.clear();
    vi.restoreAllMocks();
  });

  it("sends the matching row, opens its exact evidence and restores both sets of filters", async () => {
    const base = createFixtureApi();
    const agentQueue = vi.fn(base.agentQueue!);
    const changeAgentTask = vi.fn(base.changeAgentTask!);
    const operatorHistory = vi.fn(base.operatorHistory);
    const getIssueEvent = vi.fn(base.getIssueEvent);
    const filters = new URLSearchParams({
      project: "intexuraos",
      environment: "production",
      service: facetToken("worker-service"),
      status: "all",
    });
    open(
      { ...base, agentQueue, changeAgentTask, operatorHistory, getIssueEvent },
      filters.toString(),
    );
    const user = userEvent.setup();
    const send = await screen.findByRole("button", { name: send41 });
    const { groupValidator } = await base.getOperatorIssue(
      41,
      new AbortController().signal,
    );
    await user.click(send);
    await screen.findByText("Agent · Queued");
    expect(changeAgentTask).toHaveBeenCalledExactlyOnceWith(
      41,
      groupValidator,
      { action: "enqueue", eventId: "fixture-41-1" },
    );
    expect(screen.queryByRole("button", { name: send41 })).toBeNull();

    await user.click(screen.getByRole("button", { name: "Agent queue" }));
    await screen.findByRole("list", { name: "Agent tasks" });
    expect(document.activeElement).toBe(
      screen.getByRole("heading", { name: "Agent queue" }),
    );
    expect(agentQueue.mock.calls[0]![0].toString()).toBe(
      project + "&environment=production",
    );
    await user.selectOptions(
      screen.getByRole("combobox", { name: "Status" }),
      "queued",
    );
    await user.click(
      await screen.findByRole("button", { name: /^Open occurrence.*#41$/ }),
    );
    await screen.findByLabelText("Selected occurrence metadata");
    expect(operatorHistory.mock.calls[0]![1].get("anchor")).toBe(
      "fixture-41-1",
    );
    expect(operatorHistory.mock.calls[0]![1].has("service")).toBe(false);
    expect(getIssueEvent).toHaveBeenLastCalledWith(
      41,
      "fixture-41-1",
      expect.any(AbortSignal),
      1,
    );
    await user.click(screen.getByRole("button", { name: "Older" }));
    await screen.findByLabelText("Selected occurrence metadata");
    expect(getIssueEvent).toHaveBeenLastCalledWith(
      41,
      "fixture-41-2",
      expect.any(AbortSignal),
    );
    await user.click(screen.getByRole("button", { name: "Agent queue" }));
    await screen.findByRole("list", { name: "Agent tasks" });
    expect(
      screen.getByRole<HTMLSelectElement>("combobox", { name: "Status" }).value,
    ).toBe("queued");
    await user.click(screen.getByRole("button", { name: "Back" }));
    await screen.findByRole("heading", { name: "Issues" });
    expect(location.search).toBe("?" + filters.toString());
    await screen.findByText("Agent · Queued");
  });

  it.each(["fixture-41-1", "fixture-41-0"])(
    "does not display reused event ID %s when task evidence expired after the queue read",
    async (eventId) => {
      const base = createFixtureApi();
      const { groupValidator } = await base.getOperatorIssue(
        41,
        new AbortController().signal,
      );
      const task = await base.changeAgentTask!(41, groupValidator, {
        action: "enqueue",
        eventId,
      });
      // History and ordinary lookups still match a retained event with this ID.
      // Only the task-aware read knows the original occurrence has expired.
      const getIssueEvent = vi.fn<OperatorApi["getIssueEvent"]>(
        async (id, eventId, signal, taskId) =>
          taskId === task.id ? null : base.getIssueEvent(id, eventId, signal),
      );
      open({ ...base, getIssueEvent });
      const user = userEvent.setup();
      await user.click(
        await screen.findByRole("button", { name: "Agent queue" }),
      );
      await user.click(
        await screen.findByRole("button", { name: /^Open occurrence.*#41$/ }),
      );
      await screen.findByRole("heading", {
        name: "Occurrence no longer retained",
      });
      expect(getIssueEvent).toHaveBeenCalledExactlyOnceWith(
        41,
        task.eventId,
        expect.any(AbortSignal),
        task.id,
      );
      expect(
        screen.queryByLabelText("Selected occurrence metadata"),
      ).toBeNull();
      expect(
        screen.queryByRole("link", { name: /Download occurrence/ }),
      ).toBeNull();
      await user.click(
        screen.getByRole("button", { name: "Open latest retained occurrence" }),
      );
      await screen.findByLabelText("Selected occurrence metadata");
      expect(getIssueEvent).toHaveBeenLastCalledWith(
        41,
        "fixture-41-0",
        expect.any(AbortSignal),
      );
    },
  );

  it("refreshes the queue when cancellation finishes after leaving issue details", async () => {
    const base = createFixtureApi();
    const { groupValidator } = await base.getOperatorIssue(
      41,
      new AbortController().signal,
    );
    await base.changeAgentTask!(41, groupValidator, {
      action: "enqueue",
      eventId: "fixture-41-1",
    });
    const pending = Promise.withResolvers<void>();
    const changeAgentTask = vi.fn<NonNullable<OperatorApi["changeAgentTask"]>>(
      async (...args) => {
        await pending.promise;
        return base.changeAgentTask!(...args);
      },
    );
    open({ ...base, changeAgentTask });
    const user = userEvent.setup();
    await user.click(
      await screen.findByRole("button", { name: "Agent queue" }),
    );
    await user.click(
      await screen.findByRole("button", { name: /^Open occurrence.*#41$/ }),
    );
    await screen.findByLabelText("Selected occurrence metadata");
    await user.click(screen.getByRole("button", { name: "Remove from queue" }));
    await waitFor(() => expect(changeAgentTask).toHaveBeenCalledOnce());
    await user.click(screen.getByRole("button", { name: "Agent queue" }));
    await screen.findByRole("list", { name: "Agent tasks" });
    expect(screen.getByText("Agent · Queued")).toBeTruthy();
    await act(async () => pending.resolve());
    await screen.findByText("Agent · Cancelled");
    expect(screen.queryByText("Agent · Queued")).toBeNull();
  });

  it.each(["direct send", "rejected resolve", "changed matching event"])(
    "never carries selection over to new evidence after %s",
    async (scenario) => {
      const base = createFixtureApi();
      const changeAgentTask = vi.fn(base.changeAgentTask!);
      const mutateIssue = vi
        .fn<OperatorApi["mutateIssue"]>()
        .mockResolvedValue("rejected");
      const direct = scenario === "direct send";
      const operatorIssues: OperatorApi["operatorIssues"] = async (...args) => {
        const page = await base.operatorIssues(...args);
        if (
          !changeAgentTask.mock.calls.length &&
          !mutateIssue.mock.calls.length
        )
          return page;
        return {
          ...page,
          items: page.items.map((row) =>
            row.id !== 42
              ? row
              : {
                  ...row,
                  matchingEventId: "regressed",
                  ...(scenario !== "changed matching event" && {
                    generation: row.generation + 1,
                    validator: '"' + "R".repeat(43) + '"',
                  }),
                  source: { ...row.source, title: "New generation" },
                },
          ),
        };
      };
      open({ ...base, changeAgentTask, operatorIssues, mutateIssue });
      const user = userEvent.setup();
      await user.click(
        await screen.findByRole("checkbox", { name: /^Select issue 42:/ }),
      );
      await user.click(
        screen.getByRole("button", {
          name: direct ? send41 : "Resolve 1 issue",
        }),
      );
      const refreshed = await screen.findByRole<HTMLInputElement>("checkbox", {
        name: /^Select issue 42:.*New generation/,
      });
      expect(refreshed.checked).toBe(false);
      expect(
        screen.queryByRole("button", { name: /^Send 1 issue to agent/ }),
      ).toBeNull();
      expect(
        screen.queryByRole("button", { name: /^Resolve 1 issue/ }),
      ).toBeNull();
      expect(changeAgentTask).toHaveBeenCalledTimes(direct ? 1 : 0);
      expect(mutateIssue).toHaveBeenCalledTimes(direct ? 0 : 1);
    },
  );

  it("uses the current occurrence, reloads the task after each write and requires a deliberate resend", async () => {
    const base = createFixtureApi();
    const changeAgentTask = vi.fn(base.changeAgentTask!);
    open({ ...base, changeAgentTask }, project + "&issue=41");
    const user = userEvent.setup();
    await screen.findByLabelText("Selected occurrence metadata");
    await user.click(screen.getByRole("button", { name: "Older" }));
    await screen.findByLabelText("Selected occurrence metadata");
    await user.click(screen.getByRole("button", { name: "Add instructions" }));
    await user.type(
      screen.getByRole("textbox", { name: /Instructions for the agent/ }),
      "Inspect the worker",
    );
    await user.click(screen.getByRole("button", { name: "Send to agent" }));
    await screen.findByText("Agent · Queued");
    expect(
      screen.getByRole("button", {
        name: "Resolve",
        description: resolutionWarning,
      }),
    ).toBeTruthy();
    expect(changeAgentTask.mock.calls[0]![2]).toEqual({
      action: "enqueue",
      eventId: "fixture-41-1",
      instructions: "Inspect the worker",
    });
    // The operator snapshot arrives before the event payload. Controls
    // remain disabled until that second read has been verified.
    await screen.findByLabelText("Selected occurrence metadata");
    await user.click(screen.getByRole("button", { name: "Remove from queue" }));
    await screen.findByText("Agent · Cancelled");
    expect(screen.queryByText(resolutionWarning)).toBeNull();
    await waitFor(() =>
      expect(
        screen.getByRole<HTMLButtonElement>("button", { name: "Send to agent" })
          .disabled,
      ).toBe(false),
    );
    await user.click(screen.getByRole("button", { name: "Send to agent" }));
    await screen.findByText("Agent · Queued");
    expect(changeAgentTask.mock.calls[2]![2]).toEqual({
      action: "enqueue",
      eventId: "fixture-41-1",
      previousTaskId: 1,
    });
  });

  it("reports selected rows independently and skips resolved and previously queued groups", async () => {
    const base = createFixtureApi();
    const changeAgentTask = vi.fn<NonNullable<OperatorApi["changeAgentTask"]>>(
      async (id, tag, action) => {
        if (id === 42) throw new ApiRequestError(412, "stale");
        if (id === 43) throw new Error("transport failed");
        return base.changeAgentTask!(id, tag, action);
      },
    );
    const mutateIssue = vi.fn(base.mutateIssue);
    open({ ...base, changeAgentTask, mutateIssue }, project + "&status=all");
    const user = userEvent.setup();
    await user.click(await screen.findByRole("button", { name: send41 }));
    await screen.findByText("Agent · Queued");
    await user.click(
      screen.getByRole("checkbox", { name: /Select displayed issues/ }),
    );
    expect(
      screen.getByRole("button", {
        name: "Resolve 4 issues",
        description: resolutionWarning,
      }),
    ).toBeTruthy();
    await user.click(
      screen.getByRole("button", { name: "Send 3 issues to agent" }),
    );
    await screen.findByText(
      /Send to agent: 1 confirmed, 2 skipped, 1 stale, 1 unconfirmed/,
    );
    const details = screen.getByText("Agent queue results (5)");
    await user.click(details);
    const outcomes = within(details.closest("details")!);
    expect(outcomes.getByText(/#41: Review the existing task/)).toBeTruthy();
    expect(outcomes.getByText(/#42: Issue changed/)).toBeTruthy();
    expect(outcomes.getByText(/#43: Outcome not confirmed/)).toBeTruthy();
    expect(outcomes.getByText(/#44: Already resolved/)).toBeTruthy();
    expect(outcomes.getByText(/#45: Queued/)).toBeTruthy();
    expect(changeAgentTask.mock.calls.map(([id]) => id).sort()).toEqual([
      41, 42, 43, 45,
    ]);
    expect(mutateIssue).not.toHaveBeenCalled();
    await waitFor(() =>
      expect(screen.getAllByText("Agent · Queued")).toHaveLength(2),
    );
    expect(
      screen.getAllByRole("checkbox", { name: /^Select issue / }),
    ).toHaveLength(5);
  });

  it.each([true, false])(
    "describes erased task history even with no visible task (bulk %s)",
    async (bulk) => {
      open(createFixtureApi(), bulk ? project : project + "&issue=41");
      const user = userEvent.setup();
      if (bulk) {
        await user.click(
          await screen.findByRole("checkbox", { name: /^Select issue 41:/ }),
        );
        await user.click(
          screen.getByRole("button", { name: "Delete 1 issue" }),
        );
      } else {
        await screen.findByLabelText("Selected occurrence metadata");
        await user.click(screen.getByLabelText("More issue actions"));
        await user.click(
          screen.getByRole("button", { name: "Delete permanently" }),
        );
      }
      expect(
        screen.getByRole("dialog", {
          description: /erases agent task history/,
        }),
      ).toBeTruthy();
    },
  );

  it.each([
    ["scope=all", false],
    [project, true],
    ["scope=set&project=intexuraos&project=billing-portal", false],
  ] as const)(
    "offers no direct or detail writes for %s (preview %s)",
    async (filters, preview) => {
      open(createFixtureApi(), filters, preview);
      const link = await screen.findByRole("link", {
        name: /^intexuraos#41 ·/,
      });
      expect(screen.queryByRole("button", { name: send41 })).toBeNull();
      await userEvent.click(link);
      await screen.findByLabelText("Selected occurrence metadata");
      expect(
        screen.queryByRole("button", { name: "Send to agent" }),
      ).toBeNull();
    },
  );

  it("rechecks an enabled project before sending", async () => {
    const base = createFixtureApi();
    const changeAgentTask = vi.fn(base.changeAgentTask!);
    let enabled = true;
    const listProjects = async (signal: AbortSignal) => {
      const catalogue = await base.listProjects(signal);
      return {
        ...catalogue,
        items: catalogue.items.map((row) => ({ ...row, enabled })),
      };
    };
    open({ ...base, listProjects, changeAgentTask });
    const send = await screen.findByRole("button", { name: send41 });
    enabled = false;
    await userEvent.click(send);
    await screen.findByText(/is disabled · Read only/);
    expect(changeAgentTask).not.toHaveBeenCalled();
    expect(screen.queryByRole("button", { name: send41 })).toBeNull();
  });
});
