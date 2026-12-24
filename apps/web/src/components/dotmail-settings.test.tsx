import {
  act,
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
} from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, expect, it, vi } from "vitest";
import { createApiClient } from "../api/client.js";
import { createFixtureApi } from "../api/fixture-api.js";
import { App } from "../app.js";

afterEach(() => {
  cleanup();
  localStorage.clear();
  vi.restoreAllMocks();
  history.replaceState(null, "", "/");
});
const path = "/api/operator/dotmail";
const setupUrl = "https://sentrybox.intexuraos.cloud/?settings=django";
const owner = {
  v: 1,
  available: true,
  sender: "operator@test.invalid",
  recipient: "receiver@dotmail.com",
  connected: true,
  canConnect: false,
  setupUrl,
  bindingVersion: 3,
  mode: "active",
  notifyByDefault: false,
  reason: null,
  lastTest: null,
};
const button = (name: string) =>
  screen.getByRole<HTMLButtonElement>("button", { name });
function consoleApp(fetcher: typeof fetch, email = owner.sender) {
  const client = createApiClient(fetcher, "google");
  const api = {
    ...createFixtureApi(),
    dotmail: client.dotmail!,
    changeAgentTask: client.changeAgentTask!,
  };
  return (
    <App
      api={api}
      viewer={{ email, name: "Same name", picture: null }}
      logout={async () => {}}
    />
  );
}
const previewId = "x".repeat(43);
const at = "2026-12-24T11:00:00.000Z";
const delivery = {
  deliveryId: "12345678-1234-4234-8123-123456789012",
  taskId: 8,
  revision: 1,
  bindingVersion: 3,
  status: "unknown",
  attempt: 2,
  reason: "interrupted",
  gmailId: null,
  sentAt: null,
  nextAttemptAt: null,
};
function preview(n: object, id = previewId) {
  return Response.json({
    v: 1,
    previewId: id,
    expiresAt: new Date(Date.parse(at) + 300000).toISOString(),
    notice: {
      project: "intexuraos",
      projectName: "IntexuraOS",
      environment: "prod",
      occurredAt: at,
      occurrenceCount: 4,
      previewedAt: at,
      release: null,
      exceptionType: "Failure",
      description: "Żółć <b>diagnostic</b>",
      instructions: null,
      generation: 1,
      ...n,
    },
  });
}
function settings(fetcher: typeof fetch) {
  history.replaceState(null, "", "/?settings=django");
  return render(consoleApp(fetcher));
}

it("reopens Django settings on return, sends one synthetic test and requires a separate mode change", async () => {
  const requests: { url: string; body: object }[] = [];
  const fetcher: typeof fetch = async (input, init) => {
    if (!init?.body) return Response.json({ ...owner, mode: "test" });
    const url = String(input);
    requests.push({ url, body: JSON.parse(String(init.body)) as object });
    if (url === path + "/test")
      return Response.json({
        ...owner,
        mode: "test",
        lastTest: {
          code: "SB-TEST-1A2B3C4D",
          at,
          status: "accepted",
          gmailId: "example",
        },
      });
    if (url === path + "/mode")
      return Response.json({
        ...owner,
        bindingVersion: 4,
        notifyByDefault: true,
      });
    return Response.json({
      ...owner,
      connected: false,
      canConnect: true,
      mode: "off",
      bindingVersion: 5,
    });
  };
  settings(fetcher);
  const user = userEvent.setup();
  await screen.findByText(owner.recipient);
  expect(screen.getByText(/one fictional email/i)).toBeTruthy();
  expect(requests).toEqual([]);
  await user.dblClick(button("Send test"));
  await screen.findByText("SB-TEST-1A2B3C4D");
  expect(screen.getByText("Gmail accepted")).toBeTruthy();
  await user.click(screen.getByLabelText("Real issues"));
  await user.click(screen.getByLabelText("Notify Django by default"));
  expect(requests).toEqual([
    { url: path + "/test", body: { bindingVersion: 3 } },
  ]);
  await user.click(button("Save settings"));
  await waitFor(() => expect(button("Save settings").disabled).toBe(true));
  await user.click(button("Disconnect Gmail"));
  expect(screen.getByText(/local grant/i)).toBeTruthy();
  await user.click(button("Confirm disconnect"));
  await screen.findByRole("button", { name: "Connect Gmail" });
  expect(requests.slice(1)).toEqual([
    {
      url: path + "/mode",
      body: { bindingVersion: 3, mode: "active", notifyByDefault: true },
    },
    { url: path + "/disconnect", body: { bindingVersion: 4 } },
  ]);
});

it("switching account clears notice details even if an old request finishes late", async () => {
  const late = Promise.withResolvers<Response>();
  const fetcher = vi
    .fn<typeof fetch>()
    .mockResolvedValueOnce(Response.json(owner))
    .mockReturnValueOnce(late.promise);
  const view = settings(fetcher);
  await screen.findByText(owner.recipient);
  fireEvent.click(button("Refresh connection"));
  await waitFor(() => expect(fetcher).toHaveBeenCalledTimes(2));
  view.rerender(
    consoleApp(
      async () => Response.json({ v: 1, available: false }),
      "other@test.invalid",
    ),
  );
  expect(screen.queryByText(owner.recipient)).toBeNull();
  await act(async () => late.resolve(Response.json(owner)));
  expect(screen.queryByText(owner.recipient)).toBeNull();
  expect(screen.queryByText(owner.sender)).toBeNull();
  expect(screen.queryByRole("button", { name: "Django" })).toBeNull();
});

it("uses the fixed public settings link on the private console and rejects arbitrary setup and consent URLs", async () => {
  const status = { ...owner, mode: "off", connected: false };
  const view = settings(async () => Response.json(status));
  const link = await screen.findByRole("link", { name: "Connect Gmail" });
  expect(link.getAttribute("href")).toBe(setupUrl);
  view.unmount();
  settings(async () =>
    Response.json({
      ...status,
      setupUrl: "https://other.invalid/?settings=django",
    }),
  );
  await screen.findByRole("alert");
  expect(screen.queryByRole("link", { name: "Connect Gmail" })).toBeNull();
  const client = createApiClient(
    async () =>
      Response.json({
        url: "https://accounts.google.com.evil.invalid/o/oauth2/v2/auth",
      }),
    "google",
  );
  await expect(client.dotmail!.connect(3)).rejects.toThrow();
});

it("older clients only enqueue while notifications are unavailable", async () => {
  history.replaceState(null, "", "/?project=intexuraos&issue=41");
  const writes: object[] = [];
  render(
    consoleApp(async (_url, init) => {
      if (!init?.body) return Response.json({ v: 1, available: false });
      writes.push(JSON.parse(String(init.body)) as object);
      return Response.json({}, { status: 409 });
    }),
  );
  await waitFor(() => expect(button("Send to agent").disabled).toBe(false));
  await userEvent.click(button("Send to agent"));
  await waitFor(() => expect(writes).toHaveLength(1));
  expect(writes[0]).not.toHaveProperty("notifyDjango");
});

it("requires a fresh preview after editing and never repeats a lost enqueue response", async () => {
  const user = userEvent.setup();
  history.replaceState(null, "", "/?project=intexuraos&issue=41");
  const calls: {
    url: string;
    validator: string | null;
    body: Record<string, unknown>;
  }[] = [];
  render(
    consoleApp(async (input, init) => {
      if (!init?.body) return Response.json(owner);
      const url = String(input),
        body = JSON.parse(String(init.body)) as Record<string, unknown>;
      calls.push({
        url,
        body,
        validator: new Headers(init.headers).get("If-Match"),
      });
      if (url === path + "/preview")
        return preview({
          issueId: 41,
          eventId: body.eventId,
          instructions: body.instructions ?? null,
        });
      throw new TypeError("sensitive network error");
    }),
  );
  await user.click(await screen.findByLabelText("Notify Django"));
  await user.click(button("Add instructions"));
  const text = screen.getByRole("textbox", {
    name: "Instructions for the agent",
  });
  await user.type(text, "First draft");
  await user.click(button("Preview email"));
  await screen.findByText("Żółć <b>diagnostic</b>");
  expect(calls).toHaveLength(1);
  await user.type(text, " edited");
  expect(screen.queryByText("Żółć <b>diagnostic</b>")).toBeNull();
  await user.click(button("Preview email"));
  await screen.findByText("First draft edited", { selector: "bdi" });
  await user.dblClick(button("Send to agent and notify"));
  await screen.findByText(/Queue change unconfirmed/);
  expect(calls).toHaveLength(3);
  expect(calls[1]!.validator).toMatch(/^".{43}"$/);
  expect(calls[1]!.body).toMatchObject({
    bindingVersion: 3,
    issueId: 41,
    instructions: "First draft edited",
  });
  expect(calls[2]).toEqual({
    url: "/api/issues/41/agent",
    validator: calls[1]!.validator,
    body: {
      action: "enqueue",
      eventId: calls[1]!.body.eventId,
      instructions: "First draft edited",
      notifyDjango: { bindingVersion: 3, previewId },
    },
  });
  expect(screen.queryByText(/sensitive network/)).toBeNull();
});

it("previews each eligible issue, omits unsafe and resolved rows and never silently falls back", async () => {
  history.replaceState(null, "", "/?project=intexuraos&status=all");
  const user = userEvent.setup();
  let statusReads = 0;
  const reviewed: number[] = [];
  const writes: object[] = [];
  const base = createFixtureApi();
  const client = createApiClient(async (input, init) => {
    if (!init?.body) {
      statusReads++;
      return Response.json({ ...owner, notifyByDefault: true });
    }
    const body = JSON.parse(String(init.body)) as {
      issueId: number;
      eventId: string;
      notifyDjango?: { bindingVersion: number; previewId: string };
      action: "enqueue";
    };
    const id = body.issueId;
    if (input === path + "/preview") {
      reviewed.push(id);
      if (id === 42)
        return Response.json(
          { error: { code: "unsafe_content" } },
          { status: 409 },
        );
      return preview(
        { issueId: id, eventId: body.eventId },
        String(id).padStart(43, "X"),
      );
    }
    const issue = Number(String(input).split("/")[3]);
    writes.push({ issue, decision: body.notifyDjango });
    if (issue === 43) return Response.json({}, { status: 412 });
    const task = await base.changeAgentTask!(
      issue,
      new Headers(init.headers).get("if-match")!,
      body,
    );
    return Response.json({ v: 1, task });
  }, "google");
  render(
    <App
      api={{
        ...base,
        dotmail: client.dotmail!,
        changeAgentTask: client.changeAgentTask!,
      }}
      logout={async () => {}}
    />,
  );
  await user.click(
    await screen.findByRole("checkbox", { name: /Select displayed issues/ }),
  );
  await user.click(button("Send 4 issues to agent"));
  expect(screen.getByText(/5 selected.*4 possible emails/i)).toBeTruthy();
  await user.click(button("Preview emails"));
  await screen.findByText(/3 emails.*2 skipped/);
  expect(reviewed.sort()).toEqual([41, 42, 43, 45]);
  expect(screen.getAllByText("No additional instructions")).toHaveLength(3);
  expect(writes).toHaveLength(0);
  await user.click(button("Send to agent and notify"));
  await screen.findByText(/2 confirmed, 2 skipped, 1 stale/);
  expect(screen.getByText(/Gmail connection.*new preview/i)).toBeTruthy();
  expect(statusReads).toBe(2);
  expect(writes).toHaveLength(3);
  for (const issue of [41, 43, 45])
    expect(writes).toContainEqual({
      issue,
      decision: {
        bindingVersion: 3,
        previewId: String(issue).padStart(43, "X"),
      },
    });
});

it("distinguishes edited instructions from an earlier acceptance in detail and the queue without sending", async () => {
  history.replaceState(null, "", "/?project=intexuraos&issue=41");
  const base = createFixtureApi();
  const { groupValidator } = await base.getOperatorIssue(41);
  const task = await base.changeAgentTask!(41, groupValidator, {
    action: "enqueue",
    eventId: "fixture-41-1",
    instructions: "Review logs",
  });
  const writes: string[] = [];
  const client = createApiClient(async (input, init) => {
    if (init?.method !== "GET") writes.push(String(input));
    if (input === path) return Response.json(owner);
    return Response.json({
      v: 1,
      delivery: {
        ...delivery,
        taskId: task.id,
        status: "accepted",
        reason: null,
        gmailId: "example",
        sentAt: at,
      },
    });
  }, "google");
  const user = userEvent.setup();
  render(
    <App api={{ ...base, dotmail: client.dotmail! }} logout={async () => {}} />,
  );
  await screen.findByText("Gmail accepted");
  expect(screen.queryByText(/different task revision/i)).toBeNull();
  expect(screen.queryByRole("button", { name: "Preview email" })).toBeNull();
  await user.click(button("Edit instructions"));
  await user.type(
    screen.getByLabelText(/Instructions for the agent/),
    " again",
  );
  await user.click(button("Save instructions"));
  async function checkEditedTask() {
    await waitFor(() => {
      expect(screen.getByText("Review logs again")).toBeTruthy();
      expect(screen.getByText(/Current revision 2/)).toBeTruthy();
      const status = screen
        .getByText("Gmail accepted")
        .closest('[role="status"]');
      expect(status?.textContent).toContain("Revision 1 · Attempt 2");
      expect(status?.textContent).toMatch(/different task revision/i);
    });
    expect(writes).toEqual([]);
  }
  await checkEditedTask();
  await waitFor(() => expect(button("Preview email").disabled).toBe(false));
  await user.click(button("Issues"));
  await user.click(await screen.findByRole("button", { name: "Agent queue" }));
  await screen.findByRole("list", { name: "Agent tasks" });
  await checkEditedTask();
});

it.each(["unknown", "accepted"] as const)(
  "checks and explicitly acknowledges an earlier %s attempt before sending again",
  async (status) => {
    history.replaceState(null, "", "/?project=intexuraos&issue=41");
    const base = createFixtureApi();
    const { groupValidator } = await base.getOperatorIssue(41);
    const task = await base.changeAgentTask!(41, groupValidator, {
      action: "enqueue",
      eventId: "fixture-41-1",
    });
    const current = {
      ...delivery,
      taskId: task.id,
      revision: task.revision,
      status,
      ...(status === "accepted"
        ? { bindingVersion: 1, sentAt: at, gmailId: "example", reason: null }
        : {}),
    };
    const calls: object[] = [];
    let last: object = current;
    const client = createApiClient(async (input, init) => {
      if (input === path) return Response.json(owner);
      if (!init?.body) return Response.json({ v: 1, delivery: last });
      calls.push({
        input,
        body: JSON.parse(String(init.body)) as object,
        validator: new Headers(init.headers).get("if-match"),
      });
      if (input === path + "/preview")
        return preview({
          issueId: 41,
          taskId: task.id,
          revision: task.revision,
          eventId: task.eventId,
        });
      const pending = {
        ...current,
        deliveryId:
          status === "unknown"
            ? current.deliveryId
            : "7077909f-f8af-4996-ab91-d132c9708dd3",
        attempt: status === "unknown" ? 3 : 1,
        bindingVersion: 3,
        status: "pending",
        sentAt: null,
        gmailId: null,
        reason: null,
      };
      last = { ...pending, status: "rejected", reason: "refused" };
      return Response.json({ v: 1, delivery: pending });
    }, "google");
    render(
      <App
        api={{ ...base, dotmail: client.dotmail! }}
        logout={async () => {}}
      />,
    );
    const user = userEvent.setup();
    if (status === "accepted")
      await screen.findByText(/Earlier Gmail settings/);
    await screen.findByText(
      status === "unknown" ? "Delivery unknown" : "Gmail accepted",
    );
    await user.click(
      await screen.findByRole("button", { name: "Preview email" }),
    );
    const acknowledge = await screen.findByLabelText(/I checked.*duplicate/);
    expect(button("Confirm notification").disabled).toBe(true);
    await user.click(acknowledge);
    await user.dblClick(button("Confirm notification"));
    await screen.findByText("Pending");
    expect(calls).toEqual([
      {
        input: path + "/preview",
        body: { bindingVersion: 3, taskId: task.id, revision: task.revision },
        validator: groupValidator,
      },
      {
        input: path + "/tasks/" + task.id + "/send",
        body: {
          bindingVersion: 3,
          previewId,
          revision: task.revision,
          ...(status === "unknown"
            ? { deliveryId: delivery.deliveryId, expectedAttempt: 2 }
            : {}),
        },
        validator: groupValidator,
      },
    ]);
    // The latest record now hides either an unknown attempt on this delivery
    // or an accepted email under the previous binding.
    await user.click(button("Check delivery"));
    await screen.findByText("Action required");
    await user.click(button("Preview email"));
    await screen.findByRole("button", { name: "Confirm notification" });
    expect(button("Confirm notification").disabled).toBe(true);
    expect(
      screen.getByLabelText<HTMLInputElement>(/I checked.*duplicate/).checked,
    ).toBe(false);
    expect(calls).toHaveLength(3);
  },
);

it("requires a fresh acknowledgement if a test result is uncertain", async () => {
  let sends = 0;
  settings(async (_url, init) => {
    if (init?.body) sends++;
    return Response.json({
      ...owner,
      mode: "test",
      lastTest: {
        at,
        code: sends ? "SB-TEST-22222222" : "SB-TEST-11111111",
        status: "unknown",
      },
    });
  });
  const user = userEvent.setup();
  await screen.findByText("SB-TEST-11111111");
  expect(button("Send test").disabled).toBe(true);
  await user.click(screen.getByLabelText(/I checked Gmail and Dotmail/));
  await user.click(button("Send test"));
  await screen.findByText("SB-TEST-22222222");
  expect(button("Send test").disabled).toBe(true);
  expect(sends).toBe(1);
});

it("limits consent to send-only access and the fixed callback even on a Google URL", async () => {
  const url = new URL("https://accounts.google.com/o/oauth2/v2/auth");
  const callback = "https://sentrybox.intexuraos.cloud/auth/google/callback";
  const send = "openid email https://www.googleapis.com/auth/gmail.send";
  const client = createApiClient(
    async () => Response.json({ url: url.href }),
    "google",
  ).dotmail!;
  url.searchParams.set("redirect_uri", callback);
  url.searchParams.set("scope", send);
  await expect(client.connect(3)).resolves.toBe(url.href);
  url.searchParams.append("redirect_uri", "https://other.invalid/");
  await expect(client.connect(3)).rejects.toThrow();
  url.searchParams.set("redirect_uri", callback);
  url.searchParams.set(
    "scope",
    send + " https://www.googleapis.com/auth/gmail.readonly",
  );
  await expect(client.connect(3)).rejects.toThrow();
});

it("rejects an expired preview without enqueueing and keeps an explicit queue-only choice", async () => {
  const writes: object[] = [];
  history.replaceState(null, "", "/?project=intexuraos&issue=41");
  render(
    consoleApp(async (input, init) => {
      if (!init?.body)
        return Response.json({ ...owner, notifyByDefault: true });
      const body = JSON.parse(String(init.body)) as { eventId: string };
      if (input === path + "/preview") {
        const original = (await preview({
          issueId: 41,
          eventId: body.eventId,
        }).json()) as object;
        return Response.json({ ...original, expiresAt: at });
      }
      writes.push(body);
      return Response.json({}, { status: 412 });
    }),
  );
  const user = userEvent.setup();
  await waitFor(() => expect(button("Preview email").disabled).toBe(false));
  await user.click(button("Preview email"));
  await screen.findByText(/preview expired/i);
  expect(
    screen.queryByRole("button", { name: "Send to agent and notify" }),
  ).toBeNull();
  expect(button("New preview").disabled).toBe(false);
  expect(writes).toEqual([]);
  await user.click(button("Queue only"));
  await waitFor(() => expect(writes).toHaveLength(1));
  expect(writes[0]).not.toHaveProperty("notifyDjango");
});

it("hides old owner data during verification of a new session with the same displayed address", async () => {
  const next = Promise.withResolvers<Response>();
  const view = settings(async () => Response.json(owner));
  await screen.findByText(owner.recipient);
  view.rerender(consoleApp(async () => next.promise));
  expect(screen.queryByText(owner.recipient)).toBeNull();
  expect(screen.queryByRole("button", { name: "Send test" })).toBeNull();
  await act(async () =>
    next.resolve(Response.json({ v: 1, available: false })),
  );
  expect(screen.queryByText(owner.recipient)).toBeNull();
});

it.each([409, 412])(
  "refreshes the binding after a stale enqueue approval (%i) and waits for a new preview",
  async (status) => {
    history.replaceState(null, "", "/?project=intexuraos&issue=41");
    const user = userEvent.setup();
    const versions: number[] = [];
    let reads = 0;
    let submissions = 0;
    render(
      consoleApp(async (input, init) => {
        if (input === path)
          return Response.json({
            ...owner,
            notifyByDefault: true,
            bindingVersion: 3 + reads++,
          });
        if (input === path + "/preview") {
          const body = JSON.parse(String(init?.body)) as {
            bindingVersion: number;
            eventId: string;
          };
          versions.push(body.bindingVersion);
          return preview({ issueId: 41, eventId: body.eventId });
        }
        submissions++;
        return Response.json(
          { error: { code: status === 409 ? "conflict" : "stale_issue" } },
          { status },
        );
      }),
    );
    await waitFor(() => expect(button("Preview email").disabled).toBe(false));
    await user.click(button("Preview email"));
    await user.click(
      await screen.findByRole("button", { name: "Send to agent and notify" }),
    );
    await screen.findByText(/Gmail connection.*new preview/i);
    expect(screen.queryByText(/Queue change unconfirmed/)).toBeNull();
    expect(reads).toBe(2);
    expect(versions).toEqual([3]);
    await waitFor(() => expect(button("Preview email").disabled).toBe(false));
    await user.click(button("Preview email"));
    await screen.findByRole("button", { name: "Send to agent and notify" });
    expect(versions).toEqual([3, 4]);
    expect(submissions).toBe(1);
  },
);

it("refreshes the binding after a stale approval for an existing task without resubmitting", async () => {
  history.replaceState(null, "", "/?project=intexuraos&issue=41");
  const user = userEvent.setup();
  const base = createFixtureApi();
  const { groupValidator } = await base.getOperatorIssue(41);
  const task = await base.changeAgentTask!(41, groupValidator, {
    action: "enqueue",
    eventId: "fixture-41-1",
  });
  let reads = 0;
  let submissions = 0;
  const versions: number[] = [];
  const client = createApiClient(async (input, init) => {
    if (input === path)
      return Response.json({ ...owner, bindingVersion: 3 + reads++ });
    if (!init?.body) return Response.json({ v: 1, delivery: null });
    if (input === path + "/preview") {
      versions.push(
        (JSON.parse(String(init.body)) as { bindingVersion: number })
          .bindingVersion,
      );
      return preview({
        issueId: 41,
        eventId: task.eventId,
        taskId: task.id,
        revision: task.revision,
      });
    }
    submissions++;
    return Response.json({ error: { code: "conflict" } }, { status: 409 });
  }, "google");
  render(
    <App api={{ ...base, dotmail: client.dotmail! }} logout={async () => {}} />,
  );
  await waitFor(() => expect(button("Preview email").disabled).toBe(false));
  await user.click(button("Preview email"));
  await user.click(
    await screen.findByRole("button", { name: "Confirm notification" }),
  );
  await screen.findByText(/Gmail connection.*new preview/i);
  expect(reads).toBe(2);
  expect(versions).toEqual([3]);
  await user.click(button("Check delivery"));
  await user.click(
    await screen.findByRole("button", { name: "Preview email" }),
  );
  await screen.findByRole("button", { name: "Confirm notification" });
  expect(versions).toEqual([3, 4]);
  expect(submissions).toBe(1);
});

it("offers a connection refresh when the binding changed before the first preview", async () => {
  history.replaceState(null, "", "/?project=intexuraos&issue=41");
  const user = userEvent.setup();
  let reads = 0;
  const versions: number[] = [];
  render(
    consoleApp(async (input, init) => {
      if (input === path)
        return Response.json({
          ...owner,
          notifyByDefault: true,
          bindingVersion: 3 + reads++,
        });
      if (input !== path + "/preview") throw new Error("Unexpected submission");
      const body = JSON.parse(String(init?.body)) as {
        bindingVersion: number;
        eventId: string;
      };
      versions.push(body.bindingVersion);
      if (body.bindingVersion === 3)
        return Response.json({ error: { code: "conflict" } }, { status: 409 });
      return preview({ issueId: 41, eventId: body.eventId });
    }),
  );
  await waitFor(() => expect(button("Preview email").disabled).toBe(false));
  await user.click(button("Preview email"));
  await user.click(
    await screen.findByRole("button", { name: "Refresh connection" }),
  );
  expect(versions).toEqual([3]);
  await user.click(
    await screen.findByRole("button", { name: "Preview email" }),
  );
  await screen.findByRole("button", { name: "Send to agent and notify" });
  expect(versions).toEqual([3, 4]);
});
