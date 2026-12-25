import {
  act,
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
  within,
} from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, expect, it, vi } from "vitest";
import { DotmailError } from "../api/dotmail.js";
import { createApiClient } from "../api/client.js";
import { createFixtureApi } from "../api/fixture-api.js";
import { App } from "../app.js";
import { facetToken } from "../issue-query.js";

afterEach(() => {
  cleanup();
  localStorage.clear();
  vi.restoreAllMocks();
  history.replaceState(null, "", "/");
});
const owner = {
  sender: "alex@example.com",
  recipient: "receiver@dotmail.com",
  connected: true,
  enabled: true,
  bindingVersion: 7,
  lastSentAt: null,
};
const button = (name: string) =>
  screen.getByRole<HTMLButtonElement>("button", { name });
function open(query = "scope=all", readOnly = false) {
  const fixture = createFixtureApi();
  const state = { ...owner };
  const calls: {
    url: string;
    validator: string | null;
    body: Record<string, unknown>;
  }[] = [];
  let assigned = false;
  let outcome: "accepted" | "rejected" | "unknown" = "accepted";
  const fail = vi.fn<() => Promise<void>>().mockResolvedValue(undefined);
  const api = createApiClient(async (path, init) => {
    if (!init?.body) return Response.json(state);
    const body = JSON.parse(String(init.body)) as Record<string, unknown>;
    calls.push({
      url: String(path),
      validator: new Headers(init.headers).get("If-Match"),
      body,
    });
    await fail();
    if (body.bindingVersion !== state.bindingVersion)
      return Response.json({ error: { code: "conflict" } }, { status: 409 });
    assigned = outcome === "accepted";
    return Response.json({
      id: body.id,
      outcome,
      sentAt: assigned ? "2026-12-24T11:00:00.000Z" : null,
    });
  }, "google");
  const dot = {
    id: "cc94baa0-c6b6-45c5-8069-09153802b517",
    status: "assigned" as const,
  };
  const operator = {
    ...fixture,
    dotmail: api.dotmail!,
    operatorIssues: async (
      ...args: Parameters<typeof fixture.operatorIssues>
    ) => {
      const page = await fixture.operatorIssues(...args);
      return {
        ...page,
        items: page.items.map((row) =>
          assigned && row.id === 41 ? { ...row, dot } : row,
        ),
      };
    },
    getOperatorIssue: async (
      ...args: Parameters<typeof fixture.getOperatorIssue>
    ) => ({
      ...(await fixture.getOperatorIssue(...args)),
      ...(assigned && {
        dot: {
          ...dot,
          instructions: calls[0]?.body.instructions as string | null,
        },
      }),
    }),
  };
  history.replaceState(null, "", "/?" + query);
  render(
    <App
      api={operator}
      readOnly={readOnly}
      viewer={{ email: owner.sender, name: null, picture: null }}
      logout={async () => {}}
    />,
  );
  return {
    state,
    calls,
    fail,
    operator,
    setOutcome: (next: typeof outcome) => {
      outcome = next;
    },
  };
}
const rowButton = async () =>
  within(
    (
      await screen.findByRole("link", { name: /^intexuraos#41 ·/ })
    ).closest<HTMLElement>('[role="row"]')!,
  ).findByRole("button", { name: "Assign to Dot" });

it("assigns the clicked occurrence in All projects once and preserves filters", async () => {
  const user = userEvent.setup();
  const query = new URLSearchParams({
    scope: "all",
    service: facetToken("worker-service"),
    environment: "production",
    status: "all",
  });
  const { calls, fail, operator } = open(query.toString());
  const pending = Promise.withResolvers<void>();
  fail.mockReturnValue(pending.promise);
  const { groupValidator } = await operator.getOperatorIssue(41);
  await user.click(await rowButton());
  const dialog = await screen.findByRole("dialog", {
    name: "Assign IntexuraOS #41 to Dot by email?",
  });
  expect(
    within(dialog)
      .getAllByRole("button")
      .map((b) => b.textContent),
  ).toEqual(["No", "Yes"]);
  expect(screen.queryByRole("checkbox", { name: /Select issue/ })).toBeNull();
  await user.type(
    screen.getByLabelText("Instructions (optional)"),
    " Check service ",
  );
  const yes = button("Yes");
  await user.click(yes);
  await user.click(yes);
  await waitFor(() => expect(calls).toHaveLength(1));
  expect(calls[0]).toEqual({
    url: "/api/issues/41/dot",
    validator: groupValidator,
    body: {
      id: expect.stringMatching(/^[0-9a-f-]{36}$/u),
      bindingVersion: 7,
      projectId: 1,
      environment: "production",
      eventId: "fixture-41-1",
      instructions: "Check service",
    },
  });
  await act(async () => pending.resolve());
  await screen.findByText("Dot · Assigned");
  expect(location.search).toBe("?" + query.toString());
  expect(document.activeElement).toBe(
    screen.getByRole("link", { name: /^intexuraos#41 ·/ }),
  );
});

it("closes on No and Escape, clears the draft and restores focus", async () => {
  const user = userEvent.setup();
  const { calls } = open();
  const trigger = await rowButton();
  await user.click(trigger);
  await user.type(screen.getByLabelText("Instructions (optional)"), "private");
  await user.click(button("No"));
  expect(document.activeElement).toBe(trigger);
  await user.click(trigger);
  expect(
    screen.getByLabelText<HTMLTextAreaElement>("Instructions (optional)").value,
  ).toBe("");
  await user.keyboard("{Escape}");
  expect(screen.queryByRole("dialog")).toBeNull();
  expect(calls).toHaveLength(0);
});

it.each(["off", "new recipient", "disconnected", "unavailable"])(
  "invalidates the confirmation on return with %s",
  async (change) => {
    const { state, calls } = open();
    await userEvent.click(await rowButton());
    expect(screen.getByRole("dialog")).toBeTruthy();
    if (change === "new recipient") {
      state.recipient = "changed@dotmail.com";
      state.bindingVersion++;
    } else if (change === "unavailable") state.recipient = "invalid";
    else {
      state.enabled = false;
      state.connected = change !== "disconnected";
    }
    fireEvent.focus(window);
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
    if (change !== "new recipient")
      expect(screen.queryByRole("columnheader", { name: "Dot" })).toBeNull();
    expect(calls).toHaveLength(0);
  },
);

it.each(["Inspect this", ""])(
  "assigns the selected detail occurrence with instructions %s",
  async (instructions) => {
    const { calls } = open("scope=all&issue=41");
    const user = userEvent.setup();
    await screen.findByLabelText("Selected occurrence metadata");
    await user.click(button("Older"));
    await screen.findByLabelText("Selected occurrence metadata");
    await user.click(
      await screen.findByRole("button", { name: "Assign to Dot" }),
    );
    if (instructions)
      await user.type(
        screen.getByLabelText("Instructions (optional)"),
        instructions,
      );
    await user.click(button("Yes"));
    await screen.findByText("Dot · Assigned");
    expect(document.activeElement).toBe(
      screen.getByRole("heading", { level: 1 }),
    );
    expect(calls[0]?.body).toMatchObject({
      eventId: "fixture-41-1",
      instructions: instructions || null,
    });
    expect(!!screen.queryByText("Instructions for Dot")).toBe(!!instructions);
    if (instructions) expect(screen.getByText(instructions)).toBeTruthy();
    expect(screen.queryByRole("button", { name: "Assign to Dot" })).toBeNull();
  },
);

it("does not automatically repeat an unconfirmed send", async () => {
  const { calls, fail } = open();
  fail.mockRejectedValue(new Error("lost response"));
  await userEvent.click(await rowButton());
  await userEvent.click(button("Yes"));
  await screen.findByText("Email status unknown. Check Sent in Gmail.");
  expect(calls).toHaveLength(1);
});

it("hides assignments in the read-only preview", async () => {
  open("scope=all", true);
  await screen.findByRole("link", { name: /^intexuraos#41 ·/ });
  expect(screen.queryByRole("button", { name: "Assign to Dot" })).toBeNull();
});

it("dismisses a document Escape even if a platform has moved focus", async () => {
  const { calls } = open();
  const trigger = await rowButton();
  await userEvent.click(trigger);
  expect(document.activeElement).toBe(button("No"));
  fireEvent.keyDown(document, { key: "Escape" });
  expect(screen.queryByRole("dialog")).toBeNull();
  expect(document.activeElement).toBe(trigger);
  expect(calls).toHaveLength(0);
});

it("discards the open draft if the underlying occurrence changes", async () => {
  const { calls } = open("scope=all&issue=41");
  const user = userEvent.setup();
  await user.click(
    await screen.findByRole("button", { name: "Assign to Dot" }),
  );
  await user.type(
    screen.getByLabelText("Instructions (optional)"),
    "Original request",
  );
  fireEvent.click(button("Older"));
  await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
  await user.click(
    await screen.findByRole("button", { name: "Assign to Dot" }),
  );
  expect(
    screen.getByLabelText<HTMLTextAreaElement>("Instructions (optional)").value,
  ).toBe("");
  expect(calls).toHaveLength(0);
});

it("rechecks the row owner before submission in All projects", async () => {
  const { operator, calls } = open();
  await userEvent.click(await rowButton());
  const list = operator.listProjects;
  vi.spyOn(operator, "listProjects").mockImplementation(async (signal) => {
    const projects = await list(signal);
    return {
      ...projects,
      items: projects.items.map((p) =>
        p.id === "1" ? { ...p, enabled: false } : p,
      ),
    };
  });
  await userEvent.click(button("Yes"));
  await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
  expect(calls).toHaveLength(0);
  const link = await screen.findByRole("link", { name: /^intexuraos#41 ·/ });
  await waitFor(() =>
    expect(
      within(link.closest<HTMLElement>('[role="row"]')!).queryByRole("button", {
        name: "Assign to Dot",
      }),
    ).toBeNull(),
  );
});

it("honors an unknown result if the following snapshot has not caught up", async () => {
  const { calls, setOutcome } = open();
  setOutcome("unknown");
  await userEvent.click(await rowButton());
  await userEvent.click(button("Yes"));
  const warning = await screen.findByText(
    "Email status unknown. Check Sent in Gmail.",
  );
  const row = within(warning.closest<HTMLElement>('[role="row"]')!);
  expect(row.queryByRole("button", { name: "Assign to Dot" })).toBeNull();
  expect(calls).toHaveLength(1);
});

it("allows only a fresh confirmation with a new decision ID after rejection", async () => {
  const { calls, setOutcome } = open();
  setOutcome("rejected");
  await userEvent.click(await rowButton());
  await userEvent.click(button("Yes"));
  await screen.findByText(/Email not sent/);
  expect(calls).toHaveLength(1);
  setOutcome("accepted");
  await userEvent.click(await rowButton());
  await userEvent.click(button("Yes"));
  await screen.findByText("Dot · Assigned");
  expect(calls).toHaveLength(2);
  expect(calls[0]?.body.id).not.toEqual(calls[1]?.body.id);
});

it("reloads the owner's settings on entering detail from the list", async () => {
  const { state } = open();
  await rowButton();
  state.enabled = false;
  await userEvent.click(
    await screen.findByRole("link", { name: /^intexuraos#41 ·/ }),
  );
  await screen.findByLabelText("Selected occurrence metadata");
  expect(screen.queryByRole("button", { name: "Assign to Dot" })).toBeNull();
});

it("never retargets a stale Yes after an external address change", async () => {
  const user = userEvent.setup();
  const { state, calls } = open();
  await user.click(await rowButton());
  await user.type(
    screen.getByLabelText("Instructions (optional)"),
    "Original request",
  );
  state.recipient = "changed@dotmail.com";
  state.bindingVersion++;
  await user.click(button("Yes"));
  await screen.findByText(/Issue or Dot settings changed/);
  expect(calls.map((c) => c.body.bindingVersion)).toEqual([7]);
  expect(screen.queryByText("Dot · Assigned")).toBeNull();
  await user.click(await rowButton());
  expect(
    screen.getByLabelText<HTMLTextAreaElement>("Instructions (optional)").value,
  ).toBe("");
  await user.click(button("Yes"));
  await screen.findByText("Dot · Assigned");
  expect(calls.map((c) => c.body.bindingVersion)).toEqual([7, 8]);
});

it("keeps a draft across unchanged automatic refreshes and removes the Dot column on Off without focus", async () => {
  const { state, calls } = open();
  const trigger = await rowButton();
  const interval = screen.getByRole("combobox", { name: "Automatic refresh" });
  fireEvent.change(interval, { target: { value: "0" } });
  vi.useFakeTimers({ toFake: ["setInterval", "clearInterval"] });
  try {
    fireEvent.change(interval, { target: { value: "15" } });
    fireEvent.click(trigger);
    const field = screen.getByLabelText<HTMLTextAreaElement>(
      "Instructions (optional)",
    );
    fireEvent.change(field, { target: { value: "Retain the draft" } });
    await act(async () => vi.advanceTimersByTimeAsync(15_000));
    expect(screen.getByLabelText("Instructions (optional)")).toBe(field);
    expect(field.value).toBe("Retain the draft");
    state.enabled = false;
    await act(async () => vi.advanceTimersByTimeAsync(15_000));
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
    expect(screen.queryByRole("columnheader", { name: "Dot" })).toBeNull();
    expect(calls).toHaveLength(0);
  } finally {
    vi.useRealTimers();
  }
});

it("reauthorizes a manual list refresh without focus", async () => {
  const { state } = open();
  await rowButton();
  state.enabled = false;
  fireEvent.click(button("Refresh issues"));
  await waitFor(() =>
    expect(screen.queryByRole("columnheader", { name: "Dot" })).toBeNull(),
  );
});
it("reauthorizes the chosen detail occurrence without focus", async () => {
  const { state } = open("scope=all&issue=41");
  await screen.findByRole("button", { name: "Assign to Dot" });
  state.enabled = false;
  fireEvent.click(button("Older"));
  await screen.findByLabelText("Selected occurrence metadata");
  expect(screen.queryByRole("button", { name: "Assign to Dot" })).toBeNull();
});

it("releases a normal Issues refresh and withholds Dot if the grant check hangs", async () => {
  const { operator } = open();
  await rowButton();
  const started = Promise.withResolvers<AbortSignal>();
  const delayed = Promise.withResolvers<typeof owner>();
  vi.spyOn(operator.dotmail, "status").mockImplementationOnce((signal) => {
    started.resolve(signal);
    return delayed.promise;
  });
  vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
  try {
    fireEvent.click(button("Refresh issues"));
    const signal = await started.promise;
    await act(async () => vi.advanceTimersByTimeAsync(4000));
    expect(button("Refresh issues").disabled).toBe(false);
    expect(screen.getByRole("link", { name: /^intexuraos#41 ·/ })).toBeTruthy();
    expect(signal.aborted).toBe(true);
    expect(screen.queryByRole("columnheader", { name: "Dot" })).toBeNull();
    await act(async () => delayed.resolve(owner));
    expect(screen.queryByRole("columnheader", { name: "Dot" })).toBeNull();
  } finally {
    vi.useRealTimers();
  }
});

it("keeps the user's new focus during a delayed list refresh after confirmation", async () => {
  const { operator } = open();
  await userEvent.click(await rowButton());
  const read = Promise.withResolvers<void>();
  const issues = operator.operatorIssues;
  vi.spyOn(operator, "operatorIssues").mockImplementationOnce(
    async (...args) => {
      await read.promise;
      return issues(...args);
    },
  );
  await userEvent.click(button("Yes"));
  await waitFor(() => expect(operator.operatorIssues).toHaveBeenCalled());
  const menu = screen.getByRole<HTMLButtonElement>("button", {
    name: /^Account menu\b/,
  });
  menu.focus();
  await act(async () => read.resolve());
  await screen.findByText("Dot · Assigned");
  expect(document.activeElement).toBe(menu);
});

it("does not blame instructions when evidence validation fails", async () => {
  const { operator } = open();
  await userEvent.click(await rowButton());
  vi.spyOn(operator.dotmail, "assignDot").mockRejectedValueOnce(
    new DotmailError(400, "bad_request"),
  );
  await userEvent.click(button("Yes"));
  await screen.findByText(/Review the selected occurrence and instructions/);
});

it("shows a restored block in the list and detail without offering assignment", async () => {
  const { operator, state } = open();
  await rowButton();
  const dot = { status: "unavailable" as const };
  const list = operator.operatorIssues;
  const detail = operator.getOperatorIssue;
  vi.spyOn(operator, "operatorIssues").mockImplementation(async (...args) => {
    const page = await list(...args);
    return {
      ...page,
      items: page.items.map((row) => (row.id === 41 ? { ...row, dot } : row)),
    };
  });
  vi.spyOn(operator, "getOperatorIssue").mockImplementation(
    async (...args) => ({
      ...(await detail(...args)),
      dot,
    }),
  );
  fireEvent.click(button("Refresh issues"));
  const status = await screen.findByText("Dot · Unavailable");
  const row = within(status.closest<HTMLElement>('[role="row"]')!);
  expect(row.queryByRole("button", { name: "Assign to Dot" })).toBeNull();
  await userEvent.click(row.getByRole("link", { name: /^intexuraos#41 ·/ }));
  await screen.findByLabelText("Selected occurrence metadata");
  await screen.findByText("Dot · Unavailable");
  expect(screen.queryByRole("button", { name: "Assign to Dot" })).toBeNull();
  expect(screen.queryByText("Instructions for Dot")).toBeNull();
  state.enabled = false;
  fireEvent.focus(window);
  await waitFor(() =>
    expect(screen.queryByText("Dot · Unavailable")).toBeNull(),
  );
});
