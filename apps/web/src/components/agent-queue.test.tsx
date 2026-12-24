import { act, cleanup, render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, expect, it, vi } from "vitest";
import type {
  AgentApi,
  AgentQueueItem,
  AgentQueuePage,
} from "../api/agent-queue.js";
import { AgentControls, AgentQueueView } from "./agent-queue.js";

afterEach(cleanup);

const task: AgentQueueItem = {
  id: 8,
  revision: 3,
  issueId: 42,
  generation: 2,
  project: "checkout",
  environment: "prod",
  eventId: "older-occurrence",
  status: "queued",
  requestedBy: "Test operator",
  requestedAt: "2026-07-29T11:58:00.000Z",
  updatedAt: "2026-07-29T12:01:00.000Z",
  instructions: "Review logs",
  message: null,
  leaseUntil: null,
  evidenceAvailable: true,
  issueAvailable: true,
  title: "Slow query",
  occurrenceCount: 7,
};
const page: AgentQueuePage = { v: 1, items: [task], nextAfter: null };
const button = (name: string) =>
  screen.getByRole<HTMLButtonElement>("button", { name });
const validator = '"' + "a".repeat(43) + '"';
const props = () => ({
  api: {
    changeAgentTask: vi
      .fn<AgentApi["changeAgentTask"]>()
      .mockResolvedValue(task),
  },
  issueId: task.issueId,
  eventId: task.eventId,
  validator,
  open: true,
  canChange: true,
  task: null,
  refresh: vi.fn(),
  readToken: {},
});

it("sends the selected event once and waits for confirmation before refreshing", async () => {
  const user = userEvent.setup();
  const input = props();
  const mutation = Promise.withResolvers<AgentQueueItem>();
  input.api.changeAgentTask.mockReturnValue(mutation.promise);
  render(<AgentControls {...input} />);
  await user.dblClick(button("Send to agent"));
  expect(input.api.changeAgentTask).toHaveBeenCalledExactlyOnceWith(
    42,
    validator,
    {
      action: "enqueue",
      eventId: task.eventId,
    },
  );
  expect(input.refresh).not.toHaveBeenCalled();
  expect(screen.queryByText(/confirmed/)).toBeNull();
  await act(async () => mutation.resolve(task));
  expect(input.refresh).toHaveBeenCalledTimes(1);
  expect(button("Send to agent").disabled).toBe(true);
});

it("does not retarget a draft when the occurrence changes and never copies a terminal task's notes", async () => {
  const user = userEvent.setup();
  const input = { ...props(), task: { ...task, status: "deployed" as const } };
  const view = render(<AgentControls {...input} />);
  await user.click(button("Add instructions"));
  const editor = screen.getByRole<HTMLTextAreaElement>("textbox", {
    name: "Instructions for the agent",
  });
  expect(editor.value).toBe("");
  expect(editor.maxLength).toBe(2000);
  await user.type(editor, "discard me");
  view.rerender(<AgentControls {...input} eventId="new" />);
  expect(screen.queryByRole("textbox")).toBeNull();
  await user.click(button("Add instructions"));
  await user.type(screen.getByRole("textbox"), "  Check this occurrence  ");
  await user.click(button("Send to agent"));
  expect(input.api.changeAgentTask).toHaveBeenCalledExactlyOnceWith(
    42,
    validator,
    {
      action: "enqueue",
      eventId: "new",
      previousTaskId: 8,
      instructions: "Check this occurrence",
    },
  );
});

it("keeps an uncertain result locked until another read and never repeats the submission", async () => {
  const user = userEvent.setup();
  const input = props();
  const pending = Promise.withResolvers<AgentQueueItem>();
  input.api.changeAgentTask.mockReturnValue(pending.promise);
  const view = render(<AgentControls {...input} />);
  await user.click(button("Send to agent"));
  view.rerender(<AgentControls {...input} readToken={{}} />);
  await act(async () => pending.reject(new Error("private diagnostic")));
  expect(screen.getByRole("alert").textContent).toContain("unconfirmed");
  expect(screen.queryByText(/private diagnostic/)).toBeNull();
  expect(input.refresh).toHaveBeenCalledOnce();
  expect(button("Send to agent").disabled).toBe(true);
  view.rerender(<AgentControls {...input} readToken={{}} />);
  expect(button("Send to agent").disabled).toBe(false);
  expect(input.api.changeAgentTask).toHaveBeenCalledOnce();
});

it("drops a stale edit and confirmation when another worker changes a task", async () => {
  const user = userEvent.setup();
  const input = props();
  const view = render(<AgentControls {...input} task={task} eventId="new" />);
  expect(screen.getByText(/Viewing a different event/)).toBeTruthy();
  await user.click(button("Edit instructions"));
  await user.type(screen.getByRole("textbox"), " discard me");
  view.rerender(
    <AgentControls
      {...input}
      task={{ ...task, revision: 4, status: "in_progress" }}
      eventId="new"
    />,
  );
  expect(screen.queryByRole("textbox")).toBeNull();
  await user.click(button("Remove from queue"));
  expect(button("Confirm removal")).toBeTruthy();
  view.rerender(
    <AgentControls
      {...input}
      task={{ ...task, revision: 5, status: "blocked" }}
      eventId="new"
    />,
  );
  expect(screen.queryByText("Confirm removal")).toBeNull();
  expect(input.api.changeAgentTask).not.toHaveBeenCalled();
  await user.click(button("Remove from queue"));
  expect(input.api.changeAgentTask).toHaveBeenCalledExactlyOnceWith(
    42,
    validator,
    {
      action: "cancel",
      taskId: 8,
      revision: 5,
    },
  );
});

it("edits and retries a blocked task by revision even after the original event expired", async () => {
  const user = userEvent.setup();
  const input = props();
  const blocked = {
    ...task,
    status: "blocked" as const,
    message: "Missing context",
    evidenceAvailable: false,
  };
  const view = render(
    <AgentControls {...input} task={blocked} eventId={null} />,
  );
  expect(screen.getByText("Missing context")).toBeTruthy();
  expect(screen.getByText(/Occurrence no longer retained/)).toBeTruthy();
  await user.click(button("Edit instructions"));
  await user.clear(screen.getByRole("textbox"));
  await user.click(button("Save instructions"));
  expect(input.api.changeAgentTask).toHaveBeenCalledExactlyOnceWith(
    42,
    validator,
    {
      action: "edit",
      taskId: 8,
      revision: 3,
      instructions: "",
    },
  );
  view.rerender(
    <AgentControls
      {...input}
      task={{ ...blocked, revision: 4, instructions: null }}
      eventId={null}
    />,
  );
  await user.click(button("Retry"));
  expect(input.api.changeAgentTask).toHaveBeenLastCalledWith(42, validator, {
    action: "retry",
    taskId: 8,
    revision: 4,
  });
});

it("requires explicit confirmation to remove a claimed task", async () => {
  const user = userEvent.setup();
  const input = props();
  render(
    <AgentControls
      {...input}
      task={{
        ...task,
        status: "in_progress",
        leaseUntil: "2026-07-29T12:31:00.000Z",
      }}
    />,
  );
  expect(screen.queryByText("Edit instructions")).toBeNull();
  await user.dblClick(button("Remove from queue"));
  expect(screen.getByRole("alert").textContent).toContain("may continue");
  expect(input.api.changeAgentTask).not.toHaveBeenCalled();
  await user.click(button("Confirm removal"));
  expect(input.api.changeAgentTask).toHaveBeenCalledExactlyOnceWith(
    42,
    validator,
    {
      action: "cancel",
      taskId: 8,
      revision: 3,
    },
  );
});

it("requires an open issue, a valid validator, write access and a retained event to enqueue", () => {
  const input = props();
  const view = render(<AgentControls {...input} open={false} />);
  expect(screen.queryByRole("button")).toBeNull();
  for (const change of [
    { eventId: null },
    { validator: "" },
    { canChange: false },
  ]) {
    view.rerender(<AgentControls {...input} {...change} />);
    expect(button("Send to agent").disabled).toBe(true);
  }
});

it("pages within scope, drops issue filters and resets the cursor on status change", async () => {
  const user = userEvent.setup();
  const agentQueue = vi
    .fn<AgentApi["agentQueue"]>()
    .mockResolvedValueOnce({ ...page, nextAfter: 8 })
    .mockResolvedValue({ ...page, items: [] });
  const onLoaded = vi.fn(),
    onOpen = vi.fn(),
    onPageChange = vi.fn();
  const scope = new URLSearchParams(
    "scope=set&project=checkout&project=cart&environment=prod&environment=test&status=resolved&after=99&query=text",
  );
  render(
    <AgentQueueView
      api={{ agentQueue }}
      scope={scope}
      onLoaded={onLoaded}
      onOpen={onOpen}
      onPageChange={onPageChange}
    />,
  );
  await screen.findByText("Slow query");
  expect(onLoaded).toHaveBeenCalledOnce();
  const query =
    "project=checkout&project=cart&scope=set&environment=prod&environment=test";
  expect(agentQueue.mock.calls[0]?.[0].toString()).toBe(query);
  await user.click(button("Open occurrence for issue #42"));
  expect(onOpen).toHaveBeenCalledWith(task);
  await user.click(button("Next page"));
  expect(agentQueue.mock.calls[1]?.[0].toString()).toBe(query + "&after=8");
  expect(onPageChange).toHaveBeenCalledWith("", 8);
  await user.selectOptions(screen.getByRole("combobox"), "blocked");
  expect(agentQueue.mock.calls[2]?.[0].toString()).toBe(
    query + "&status=blocked",
  );
  expect(onPageChange).toHaveBeenCalledWith("blocked", 0);
  expect(screen.getByText(/No agent tasks/)).toBeTruthy();
});

it("aborts discarded reads, ignores late responses, and keeps missing evidence distinct from expired issues", async () => {
  const user = userEvent.setup();
  const pending = Promise.withResolvers<AgentQueuePage>();
  const missing = { ...task, evidenceAvailable: false };
  const expired = {
    ...missing,
    id: 9,
    issueId: 43,
    title: null,
    issueAvailable: false,
  };
  const agentQueue = vi
    .fn<AgentApi["agentQueue"]>()
    .mockReturnValueOnce(pending.promise)
    .mockResolvedValue({ ...page, items: [missing, expired] });
  const onOpen = vi.fn(),
    api = { agentQueue };
  const view = render(
    <AgentQueueView
      api={api}
      scope={new URLSearchParams("project=cart")}
      onOpen={onOpen}
    />,
  );
  view.rerender(
    <AgentQueueView
      api={api}
      scope={new URLSearchParams("scope=all")}
      onOpen={onOpen}
    />,
  );
  expect(agentQueue.mock.calls[0]?.[1].aborted).toBe(true);
  await screen.findByText("Issue no longer retained");
  await act(async () => pending.resolve(page));
  expect(button("Open issue #43").disabled).toBe(true);
  await user.click(button("Open issue #42"));
  expect(onOpen).toHaveBeenCalledExactlyOnceWith(missing);
});

it("restores a pinned page on reconnect, with manual refresh after a read failure", async () => {
  const user = userEvent.setup();
  const agentQueue = vi
    .fn<AgentApi["agentQueue"]>()
    .mockRejectedValueOnce(new Error())
    .mockResolvedValue(page);
  const input = {
    api: { agentQueue },
    scope: new URLSearchParams("scope=all"),
    initialStatus: "queued" as const,
    initialAfter: 3,
    onOpen: vi.fn(),
  };
  const view = render(<AgentQueueView {...input} online={false} />);
  expect(agentQueue).not.toHaveBeenCalled();
  view.rerender(<AgentQueueView {...input} />);
  await screen.findByRole("alert");
  await user.click(button("Refresh"));
  await waitFor(() => expect(screen.getByText("Slow query")).toBeTruthy());
  expect(agentQueue.mock.calls[1]?.[0].toString()).toBe(
    "scope=all&status=queued&after=3",
  );
});
