import {
  cleanup,
  render,
  screen,
  waitFor,
  within,
} from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type {
  EventDetail,
  EventSummary,
  Facets,
  IssueDetail,
  IssueMutation,
  OperatorApi,
} from "../api/client.js";
import { ApiRequestError } from "../api/client.js";
import type { HistoryPage } from "../api/operator-contract.js";
import { App } from "../app.js";

const occurredAt = "2026-07-29T11:58:00.000Z";
const project = { id: "1", slug: "intexuraos", name: "IntexuraOS" };
const issue: IssueDetail = {
  id: 41,
  project,
  title: "TypeError: Cannot read properties of undefined",
  status: "unresolved",
  generation: 1,
  count: 2,
  occurrenceCount: 2,
  firstSeen: "2026-07-29T08:00:00.000Z",
  lastSeen: occurredAt,
  lastReceivedAt: "2026-07-29T11:58:01.000Z",
  highestLevel: "error",
  resolvedAt: null,
  createdAt: "2026-07-29T08:00:01.000Z",
  updatedAt: "2026-07-29T11:58:01.000Z",
  facets: {
    environment: [issueFacet("prod")],
    release: [issueFacet("2026.07.29-a")],
    service: [issueFacet("gateway")],
    level: [issueFacet("error")],
  },
  deliveries: [
    {
      id: 77,
      deliveryId: "delivery-77",
      generation: 1,
      cause: "created",
      state: "dead_letter",
      attempts: 3,
      nextAttempt: null,
      lastError: "Destination returned 503",
      createdAt: "2026-07-29T08:00:01.000Z",
      deliveredAt: null,
      redrives: [],
    },
  ],
};

const latest = summary(501, "event-latest", occurredAt);
const older = summary(500, "event-older", "2026-07-29T11:30:00.000Z");
const latestEvent = detail(latest);
const olderEvent = detail(older);

const facets: Facets = {
  project: [
    {
      value: project.slug,
      queryValue: project.slug,
      label: project.name,
      count: 2,
    },
  ],
  release: [
    {
      value: "2026.07.29-a",
      queryValue: "2026.07.29-a",
      label: "2026.07.29-a",
      count: 2,
    },
  ],
  environment: [{ value: "prod", queryValue: "prod", label: "prod", count: 2 }],
  service: [
    { value: "gateway", queryValue: "gateway", label: "gateway", count: 2 },
  ],
  level: [{ value: "error", queryValue: "error", label: "error", count: 2 }],
  status: [
    {
      value: "unresolved",
      queryValue: "unresolved",
      label: "unresolved",
      count: 2,
    },
  ],
};

function historyFor(
  query: URLSearchParams,
  items: EventSummary[] = [latest, older],
): HistoryPage {
  const id = query.get("anchor") ?? items[0]?.id;
  const index = items.findIndex((e) => e.id === id);
  const found = items[index];
  return {
    v: 1,
    asOf: query.get("asOf") ?? occurredAt,
    validator: '"' + "A".repeat(43) + '"',
    retainedCount: items.length,
    matchingCount: items.length,
    selectedId: found?.id ?? null,
    mode: query.get("mode") === "all" || !found ? "all" : "matching",
    membership: found ? "matching" : items.length ? "missing" : "empty",
    latestId: items[0]?.id ?? null,
    firstId: items.at(-1)?.id ?? null,
    olderId: found ? (items[index + 1]?.id ?? null) : null,
    newerId: items[index - 1]?.id ?? null,
    newerCursor: null,
    olderCursor: null,
    items: found ? items : [],
  };
}

function makeApi(overrides: Partial<OperatorApi> = {}): OperatorApi {
  let current = issue;
  const getIssue = overrides.getIssue ?? vi.fn(async () => current);
  return {
    listProjects: async () => ({
      items: [{ ...issue.project, enabled: true }],
      canCreate: false,
    }),
    createProject: async () => ({ kind: "denied" }),
    getDashboard: vi.fn(),

    operatorIssues: vi.fn(),
    operatorHistory: vi.fn(async (_id: number, query: URLSearchParams) =>
      historyFor(query),
    ),
    projectCounts: vi.fn(async () => ({
      [project.slug]: current.status === "unresolved" ? 1 : 0,
    })),
    listIssues: vi.fn(),
    getFacets: vi.fn(async () => facets),
    getSystemStatus: vi.fn(async () => ({
      status: "ok" as const,
      storage: { physicalBytes: 10, budgetBytes: 100 },
      ingest: { accepting: true },
      outbox: { deadLetter: 0 },
    })),
    getIssue,
    async getOperatorIssue(id, signal) {
      return {
        issue: await getIssue(id, signal),
        groupValidator: historyFor(new URLSearchParams()).validator,
      };
    },
    listIssueEvents: vi.fn(async () => ({
      items: [latest, older],
      nextCursor: null,
    })),
    getEvent: vi.fn(async (rowId) =>
      rowId === older.rowId ? olderEvent : latestEvent,
    ),
    getIssueEvent: vi.fn(
      async (_issueId, eventId) =>
        [latestEvent, olderEvent].find(
          (candidate) => candidate.eventId === eventId,
        ) ?? null,
    ),
    mutateIssue: vi.fn(async (action: IssueMutation) => {
      if (action !== "delete")
        current = {
          ...current,
          status: action === "resolve" ? "resolved" : "unresolved",
          resolvedAt: action === "resolve" ? occurredAt : null,
        };
      return "confirmed" as const;
    }),
    retryDelivery: vi.fn(async () => ({
      id: 88,
      deliveryId: "retry-88",
      originalOutboxId: 77,
      state: "pending" as const,
      attempts: 0,
      requestedAt: occurredAt,
      attemptedAt: null,
      lastError: null,
    })),
    eventDownload: (rowId) => ({
      href: `/api/events/${String(rowId)}/download`,
    }),
    issueDownload: (id) => ({ href: `/api/issues/${String(id)}/download` }),
    ...overrides,
  };
}

describe("project-scoped issue detail", () => {
  beforeEach(() => {
    window.history.replaceState({}, "", "/?issue=41");
  });

  afterEach(() => {
    cleanup();
    vi.restoreAllMocks();
  });

  it.each([
    "issueId=45",
    "issueId=41&issueId=45",
    "issueId=41&issueId=41",
    "issueId=",
    "issue=45",
    "status=all&status=resolved",
  ])(
    "rejects a contradictory detail link (%s) before exposing evidence or actions",
    async (predicate) => {
      const api = makeApi();
      window.history.replaceState(
        {},
        "",
        "/?project=intexuraos&issue=41&" + predicate,
      );
      render(<App api={api} />);
      const alert = await screen.findByRole("alert");
      expect(
        within(alert).getByRole("heading", { name: "Check the issue link" }),
      ).toBeTruthy();
      expect(
        within(alert).getByRole("button", { name: "Back to issues" }),
      ).toBeTruthy();
      expect(api.getIssue).not.toHaveBeenCalled();
      expect(api.operatorHistory).not.toHaveBeenCalled();
      expect(screen.queryByText(/retained events match/)).toBeNull();
      expect(screen.queryByRole("button", { name: "Resolve" })).toBeNull();
      expect(api.mutateIssue).not.toHaveBeenCalled();
    },
  );

  it.each(["", "&issueId=41"])(
    "preserves a matching issue predicate (%s) independent of queue status",
    async (predicate) => {
      const api = makeApi();
      window.history.replaceState(
        {},
        "",
        "/?project=intexuraos&status=resolved&issue=41" + predicate,
      );
      render(<App api={api} />);
      await screen.findByLabelText("Selected occurrence metadata");
      const [id, params] = vi.mocked(api.operatorHistory).mock.calls[0]!;
      expect(id).toBe(41);
      expect(params.getAll("issueId")).toEqual(predicate ? ["41"] : []);
      expect(params.has("status")).toBe(false);
      expect(
        screen.getByRole<HTMLButtonElement>("button", { name: "Resolve" })
          .disabled,
      ).toBe(false);
    },
  );

  it("puts occurrences beside the selected evidence and keeps technical data secondary", async () => {
    const api = makeApi();
    render(<App api={api} />);

    expect(
      await screen.findByRole("heading", { name: issue.title }),
    ).not.toBeNull();
    expect(
      screen.getByRole("complementary", { name: "Occurrences" }),
    ).not.toBeNull();
    expect(
      await screen.findByRole("heading", { name: "TypeError" }),
    ).not.toBeNull();
    expect(
      screen.getByRole("heading", { name: "Matching logs" }),
    ).not.toBeNull();
    expect(screen.getByRole("heading", { name: "Breadcrumbs" })).not.toBeNull();
    expect(screen.getByText("processRequest")).not.toBeNull();
    expect(screen.getByRole("link", { name: /Open logs/ })).not.toBeNull();
    expect(
      screen
        .getByText("Raw event data")
        .closest("details")
        ?.hasAttribute("open"),
    ).toBe(false);
    expect(api.getIssueEvent).toHaveBeenCalledWith(
      41,
      latest.id,
      expect.any(AbortSignal),
    );
    expect(api.getEvent).not.toHaveBeenCalled();
  });

  it("cancels the mounted issue evidence reads when leaving the route", async () => {
    const api = makeApi();
    const { unmount } = render(<App api={api} />);
    await screen.findByRole("heading", { name: issue.title });

    await waitFor(() => expect(api.getIssueEvent).toHaveBeenCalledOnce());
    const signal = vi.mocked(api.getIssueEvent).mock.calls[0]?.[2];
    expect(signal?.aborted).toBe(false);
    unmount();
    expect(signal?.aborted).toBe(true);
  });

  it("selects another occurrence without reloading the issue and updates its permalink", async () => {
    const api = makeApi();
    const user = userEvent.setup();
    render(<App api={api} />);
    await screen.findByRole("heading", { name: issue.title });
    const rail = screen.getByRole("complementary", { name: "Occurrences" });
    await user.click(
      await within(rail).findByRole("button", { name: "Older" }),
    );

    await waitFor(() =>
      expect(window.location.search).toBe("?issue=41&event=event-older"),
    );
    expect(api.getIssue).toHaveBeenCalledTimes(1);
    await waitFor(() =>
      expect(api.getIssueEvent).toHaveBeenLastCalledWith(
        41,
        older.id,
        expect.any(AbortSignal),
      ),
    );
  });

  it("resolves, reopens, downloads, and confirms permanent deletion from a compact action menu", async () => {
    window.history.replaceState({}, "", "/?project=intexuraos&issue=41");
    const api = makeApi();
    const user = userEvent.setup();
    render(<App api={api} />);
    await screen.findByRole("heading", { name: issue.title });

    await screen.findByLabelText("Selected occurrence metadata");
    await user.click(screen.getByRole("button", { name: "Resolve" }));
    expect(await screen.findByText("Issue resolved.")).not.toBeNull();
    await screen.findByLabelText("Selected occurrence metadata");
    expect(api.mutateIssue).toHaveBeenCalledExactlyOnceWith(
      "resolve",
      41,
      historyFor(new URLSearchParams()).validator,
    );
    expect(screen.queryByRole("button", { name: "Resolve" })).toBeNull();
    await user.click(screen.getByLabelText("More issue actions"));
    await user.click(screen.getByRole("button", { name: "Reopen" }));
    expect(await screen.findByText("Issue reopened.")).not.toBeNull();
    await screen.findByLabelText("Selected occurrence metadata");
    await user.click(screen.getByLabelText("More issue actions"));
    expect(
      screen.getByRole("link", { name: "Download issue" }).getAttribute("href"),
    ).toBe("/api/issues/41/download");
    await user.click(
      screen.getByRole("button", { name: "Delete permanently" }),
    );
    const dialog = screen.getByRole("dialog", {
      name: "Delete issue permanently?",
    });
    expect(within(dialog).getByText(/no undo/i)).not.toBeNull();
    await user.click(
      within(dialog).getByRole("button", {
        name: "Delete 2 events permanently",
      }),
    );
    await waitFor(() =>
      expect(new URLSearchParams(window.location.search).has("issue")).toBe(
        false,
      ),
    );
    expect(vi.mocked(api.mutateIssue).mock.calls.map((c) => c[0])).toEqual([
      "resolve",
      "reopen",
      "delete",
    ]);
    expect(new URLSearchParams(window.location.search).get("project")).toBe(
      "intexuraos",
    );
  });

  it("makes live local data explicitly read-only", async () => {
    const api = makeApi();
    const user = userEvent.setup();
    render(<App api={api} readOnly />);
    await screen.findByRole("heading", { name: issue.title });

    expect(
      screen.getByText(/destructive actions are disabled locally/i),
    ).not.toBeNull();
    expect(
      (screen.getByRole("button", { name: "Resolve" }) as HTMLButtonElement)
        .disabled,
    ).toBe(true);
    await user.click(screen.getByLabelText("More issue actions"));
    expect(
      (
        screen.getByRole("button", {
          name: "Delete permanently",
        }) as HTMLButtonElement
      ).disabled,
    ).toBe(true);
    expect(api.mutateIssue).not.toHaveBeenCalled();
  });

  it("reveals extra breadcrumbs and raw data only when requested", async () => {
    const user = userEvent.setup();
    render(<App api={makeApi()} />);
    await screen.findByRole("heading", { name: issue.title });

    await screen.findByLabelText("Selected occurrence metadata");
    expect(screen.getAllByRole("listitem").length).toBeGreaterThan(5);
    await user.click(screen.getByRole("button", { name: /Show 2 more/ }));
    expect(screen.getByText("step-8")).not.toBeNull();
    const raw = screen.getByText("Raw event data").closest("details")!;
    await user.click(screen.getByText("Raw event data"));
    expect(raw.hasAttribute("open")).toBe(true);
    expect(
      within(raw).getByText(/Cannot read properties of undefined/),
    ).not.toBeNull();
  });

  const retryReceipt = {
    id: 88,
    deliveryId: "retry-88",
    originalOutboxId: 77,
    state: "pending" as const,
    attempts: 0,
    requestedAt: occurredAt,
    attemptedAt: null,
    lastError: null,
  };
  const originalDelivery = issue.deliveries[0]!;
  const reviewRetry = async (api: OperatorApi) => {
    window.history.replaceState({}, "", "/?project=intexuraos&issue=41");
    const user = userEvent.setup();
    render(<App api={api} />);
    await screen.findByLabelText("Selected occurrence metadata");
    await user.click(screen.getByText("Delivery"));
    const trigger = screen.getByRole("button", { name: "Retry delivery" });
    await user.click(trigger);
    return { user, trigger };
  };
  it("focuses Cancel after an owning issue reread and never submits a cancelled redrive", async () => {
    const api = makeApi();
    const { user, trigger } = await reviewRetry(api);
    expect(api.getIssue).toHaveBeenCalledTimes(2);
    expect(api.retryDelivery).not.toHaveBeenCalled();
    const dialog = await screen.findByRole("dialog", {
      name: "Retry delivery?",
    });
    for (const text of [
      "intexuraos",
      "#41",
      "#77",
      "delivery-77",
      "external automation",
    ])
      expect(dialog.textContent).toContain(text);
    const cancel = within(dialog).getByRole("button", { name: "Cancel" });
    expect(document.activeElement).toBe(cancel);
    await user.click(cancel);
    expect(document.activeElement).toBe(trigger);
    await user.click(trigger);
    await user.keyboard("{Escape}");
    expect(screen.queryByRole("dialog")).toBeNull();
    expect(document.activeElement).toBe(trigger);
    expect(api.retryDelivery).not.toHaveBeenCalled();
  });
  it.each([
    "pending",
    "retry",
    "delivered",
    "suppressed",
    "pending redrive",
  ] as const)("does not offer recovery for %s", async (state) => {
    const delivery =
      state === "pending redrive"
        ? { ...originalDelivery, redrives: [retryReceipt] }
        : { ...originalDelivery, state };
    const api = makeApi({
      getIssue: async () => ({ ...issue, deliveries: [delivery] }),
    });
    window.history.replaceState({}, "", "/?project=intexuraos&issue=41");
    render(<App api={api} />);
    await screen.findByLabelText("Selected occurrence metadata");
    await userEvent.click(screen.getByText("Delivery"));
    expect(screen.queryByRole("button", { name: "Retry delivery" })).toBeNull();
    expect(api.retryDelivery).not.toHaveBeenCalled();
  });
  it.each([
    "owner",
    "identity",
    "state",
    "history",
    "pending",
    "gone",
  ] as const)("rechecks a changed %s at confirmation", async (change) => {
    let current = issue;
    const api = makeApi({ getIssue: vi.fn(async () => current) });
    const { user } = await reviewRetry(api);
    const confirm = await screen.findByRole("button", { name: "Queue retry" });
    current = {
      ...issue,
      project: change === "owner" ? { ...project, slug: "other" } : project,
      deliveries:
        change === "gone"
          ? []
          : [
              {
                ...originalDelivery,
                deliveryId:
                  change === "identity"
                    ? "another"
                    : originalDelivery.deliveryId,
                state: change === "state" ? "suppressed" : "dead_letter",
                redrives:
                  change === "pending"
                    ? [retryReceipt]
                    : change === "history"
                      ? [
                          {
                            ...retryReceipt,
                            state: "dead_letter",
                            attempts: 1,
                            attemptedAt: occurredAt,
                          },
                        ]
                      : [],
              },
            ],
    };
    await user.click(confirm);
    await waitFor(() => expect(api.getIssue).toHaveBeenCalledTimes(4));
    expect(api.retryDelivery).not.toHaveBeenCalled();
    expect(screen.queryByRole("dialog")).toBeNull();
    if (change !== "owner")
      expect(await screen.findByText(/Delivery changed/)).not.toBeNull();
  });
  it("does not open confirmation if another retry started before the prompt", async () => {
    let reads = 0;
    const api = makeApi({
      getIssue: async () =>
        ++reads === 1
          ? issue
          : {
              ...issue,
              deliveries: [{ ...originalDelivery, redrives: [retryReceipt] }],
            },
    });
    await reviewRetry(api);
    expect(await screen.findByText(/Delivery changed/)).not.toBeNull();
    expect(screen.queryByRole("dialog")).toBeNull();
    expect(api.retryDelivery).not.toHaveBeenCalled();
  });
  it.each([404, 409, 0])(
    "reconciles %i without replay and requires another deliberate confirmation",
    async (status) => {
      const retryDelivery = vi
        .fn()
        .mockRejectedValueOnce(
          status
            ? new ApiRequestError(status, "Not eligible")
            : new TypeError("Lost reply"),
        )
        .mockResolvedValue(retryReceipt);
      const api = makeApi({ retryDelivery });
      const { user } = await reviewRetry(api);
      await user.click(
        await screen.findByRole("button", { name: "Queue retry" }),
      );
      expect(
        await screen.findByText(
          status === 404
            ? /Delivery no longer available/
            : status === 409
              ? /Delivery retry rejected/
              : /Retry outcome unknown/,
        ),
      ).not.toBeNull();
      await screen.findByLabelText("Selected occurrence metadata");
      expect(api.getIssue).toHaveBeenCalledTimes(4);
      expect(retryDelivery).toHaveBeenCalledTimes(1);
      expect(retryDelivery).toHaveBeenCalledWith(77);
      expect(screen.queryByText("Delivery retry queued.")).toBeNull();
      await user.click(screen.getByText("Delivery"));
      await user.click(screen.getByRole("button", { name: "Retry delivery" }));
      expect(retryDelivery).toHaveBeenCalledTimes(1);
      await user.click(
        await screen.findByRole("button", { name: "Queue retry" }),
      );
      await screen.findByText("Delivery retry queued.");
      expect(retryDelivery).toHaveBeenCalledTimes(2);
    },
  );
  it("abandons a pending preflight when leaving its project", async () => {
    const delayed = Promise.withResolvers<IssueDetail>();
    const reads = vi
      .fn()
      .mockResolvedValueOnce(issue)
      .mockResolvedValueOnce(issue)
      .mockReturnValueOnce(delayed.promise)
      .mockResolvedValue(issue);
    const api = makeApi({ getIssue: reads });
    const { user } = await reviewRetry(api);
    await user.click(
      await screen.findByRole("button", { name: "Queue retry" }),
    );
    await waitFor(() => expect(reads).toHaveBeenCalledTimes(3));
    window.history.pushState({}, "", "/?project=another");
    window.dispatchEvent(new PopStateEvent("popstate"));
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
    delayed.resolve(issue);
    await delayed.promise;
    expect(api.retryDelivery).not.toHaveBeenCalled();
    expect(screen.queryByText("Delivery retry queued.")).toBeNull();
  });
  it("keeps dead-letter delivery recovery visible but secondary", async () => {
    window.history.replaceState({}, "", "/?project=intexuraos&issue=41");
    const api = makeApi();
    const user = userEvent.setup();
    render(<App api={api} />);
    await screen.findByRole("heading", { name: issue.title });

    await screen.findByLabelText("Selected occurrence metadata");
    await user.click(screen.getByText("Delivery"));
    expect(screen.getByText("Destination returned 503")).not.toBeNull();
    await user.click(screen.getByRole("button", { name: "Retry delivery" }));
    expect(api.retryDelivery).not.toHaveBeenCalled();
    await user.click(
      await screen.findByRole("button", { name: "Queue retry" }),
    );
    expect(await screen.findByText("Delivery retry queued.")).not.toBeNull();
    expect(api.retryDelivery).toHaveBeenCalledExactlyOnceWith(77);
    expect(api.getIssue).toHaveBeenCalledTimes(4);
  });

  it("keeps issue delivery independent of an expired event link", async () => {
    window.history.replaceState(
      {},
      "",
      "/?project=intexuraos&issue=41&event=missing",
    );
    const api = makeApi();
    render(<App api={api} />);
    await screen.findByText("Occurrence no longer retained");
    await userEvent.click(screen.getByText("Delivery"));
    await userEvent.click(
      screen.getByRole("button", { name: "Retry delivery" }),
    );
    await screen.findByRole("dialog", { name: "Retry delivery?" });
    expect(api.retryDelivery).not.toHaveBeenCalled();
  });
  it("explains missing retained evidence and missing permalinks", async () => {
    const { unmount } = render(
      <App
        api={makeApi({
          getIssue: async () => ({ ...issue, occurrenceCount: 0 }),
          operatorHistory: async (_id, query) => historyFor(query, []),
        })}
      />,
    );
    expect(await screen.findByText("No retained evidence")).not.toBeNull();
    unmount();

    window.history.replaceState({}, "", "/?issue=41&event=missing");
    const api = makeApi();
    render(<App api={api} />);
    expect(
      await screen.findByText("Occurrence no longer retained"),
    ).not.toBeNull();
    expect(api.listIssueEvents).not.toHaveBeenCalled();
    expect(api.getIssueEvent).not.toHaveBeenCalled();
    expect(
      vi.mocked(api.operatorHistory).mock.calls[0]?.[1].get("anchor"),
    ).toEqual("missing");
    expect(api.getEvent).not.toHaveBeenCalled();
    expect(
      screen.getByRole("complementary", { name: "Occurrences" }),
    ).not.toBeNull();
    await userEvent.click(
      screen.getByRole("button", { name: "Open latest retained occurrence" }),
    );
    expect(
      await screen.findByRole("heading", { name: "TypeError" }),
    ).not.toBeNull();
    expect(new URLSearchParams(window.location.search).get("event")).toBe(
      "event-latest",
    );
  });

  it("keeps an in-flight selection scoped and never promotes the late body or a stale download", async () => {
    window.history.replaceState(
      { asOf: occurredAt },
      "",
      "/?scope=all&issue=41&environment=prod&query=value&status=resolved&sort=last-asc",
    );
    const waiting = Promise.withResolvers<EventDetail>();
    const api = makeApi({
      getIssueEvent: vi.fn(async (_id: number, key: string) =>
        key === latest.id ? waiting.promise : olderEvent,
      ),
    });
    const user = userEvent.setup();
    render(<App api={api} />);
    await user.click(await screen.findByRole("button", { name: "Older" }));
    const download = await screen.findByRole("link", {
      name: /Download occurrence/,
    });
    expect(download.getAttribute("href")).toBe("/api/events/500/download");
    expect(
      screen.getByLabelText("Selected occurrence metadata").textContent,
    ).toContain(older.id);
    expect(
      screen.getByRole<HTMLButtonElement>("button", { name: "Resolve" })
        .disabled,
    ).toBe(true);
    const params = vi.mocked(api.operatorHistory).mock.calls.at(-1)![1];
    expect(Object.fromEntries(params)).toMatchObject({
      project: project.slug,
      mode: "matching",
      anchor: older.id,
      asOf: occurredAt,
      environment: "prod",
      query: "value",
    });
    for (const name of ["scope", "status", "sort"])
      expect(params.has(name)).toBe(false);
    expect(vi.mocked(api.getIssueEvent).mock.calls[0]?.[2]?.aborted).toBe(true);
    waiting.resolve(latestEvent);
    await user.click(screen.getByRole("button", { name: "Copy event link" }));
    expect(await navigator.clipboard.readText()).toBe(
      window.location.origin +
        "/?project=intexuraos&issue=41&event=event-older",
    );
    expect(window.location.search).toContain("scope=all");
    expect(
      screen
        .getByRole("link", { name: /Download occurrence/ })
        .getAttribute("href"),
    ).toBe("/api/events/500/download");
  });

  it.each([
    { id: 500 },
    { eventId: older.id },
    { projectId: 2 },
    { issueId: 17 },
    { occurredAt: older.occurredAt },
  ])("rejects conflicting evidence %o", async (patch) => {
    const api = makeApi({
      getIssueEvent: async () => ({ ...latestEvent, ...patch }),
    });
    render(<App api={api} />);
    await screen.findByText(/could not verify this occurrence/i);
    expect(screen.queryByText("Raw event data")).toBeNull();
    expect(
      screen.queryByRole("link", { name: /Download occurrence/ }),
    ).toBeNull();
    expect(
      screen.getByRole<HTMLButtonElement>("button", { name: "Resolve" })
        .disabled,
    ).toBe(true);
  });
  it("suspends inconsistent group facts and rereads before accepting the history", async () => {
    window.history.replaceState({}, "", "/?project=intexuraos&issue=41");
    const waiting = Promise.withResolvers<IssueDetail>();
    const getIssue = vi
      .fn()
      .mockResolvedValueOnce({ ...issue, occurrenceCount: 3 })
      .mockReturnValue(waiting.promise);
    const api = makeApi({ getIssue });
    render(<App api={api} />);
    await waitFor(() => expect(getIssue).toHaveBeenCalledTimes(2));
    expect(
      screen
        .queryByRole("button", { name: "Resolve" })
        ?.hasAttribute("disabled") ?? true,
    ).toBe(true);
    expect(api.getIssueEvent).not.toHaveBeenCalled();
    waiting.resolve(issue);
    expect(await screen.findByText("processRequest")).not.toBeNull();
    expect(api.operatorHistory).toHaveBeenCalledTimes(2);
  });
  it("does not request an occurrence for the wrong owner or a missing issue", async () => {
    window.history.replaceState({}, "", "/?project=another&issue=41");
    const api = makeApi();
    const view = render(<App api={api} />);
    await screen.findByText("Issue outside this project selection");
    expect(api.operatorHistory).not.toHaveBeenCalled();
    expect(api.getIssueEvent).not.toHaveBeenCalled();
    view.unmount();
    const absent = makeApi({
      getIssue: vi.fn().mockRejectedValue(new ApiRequestError(404, "Gone")),
    });
    render(<App api={absent} />);
    await screen.findByRole("heading", { name: "Issue no longer available" });
    expect(document.activeElement?.textContent).toContain(
      "Issue no longer available",
    );
    expect(
      screen.getByRole("button", { name: "Back to issues" }),
    ).not.toBeNull();
    expect(absent.operatorHistory).not.toHaveBeenCalled();
  });
  it("clears the previous payload and download before the next read returns", async () => {
    const response = Promise.withResolvers<EventDetail>();
    const api = makeApi({
      getIssueEvent: vi.fn(async (_id: number, event: string) =>
        event === older.id ? response.promise : latestEvent,
      ),
    });
    const user = userEvent.setup();
    render(<App api={api} />);
    await screen.findByText("Raw event data");
    await user.click(screen.getByRole("button", { name: "Older" }));
    await screen.findByText("Loading selected occurrence…");
    expect(screen.queryByLabelText("Selected occurrence metadata")).toBeNull();
    expect(screen.queryByText("Raw event data")).toBeNull();
    expect(
      screen.queryByRole("link", { name: /Download occurrence/ }),
    ).toBeNull();
    response.resolve(olderEvent);
    expect(
      (await screen.findByLabelText("Selected occurrence metadata"))
        .textContent,
    ).toContain(older.id);
    expect(
      screen
        .getByRole("link", { name: /Download occurrence/ })
        .getAttribute("href"),
    ).toBe("/api/events/500/download");
  });
  it("stops after one automatic reread when group facts remain inconsistent", async () => {
    window.history.replaceState({}, "", "/?project=intexuraos&issue=41");
    const api = makeApi({
      operatorHistory: async (_id, query) => ({
        ...historyFor(query),
        retainedCount: 3,
      }),
    });
    render(<App api={api} />);
    await screen.findByText(/group changed while loading/);
    expect(api.getIssue).toHaveBeenCalledTimes(2);
    expect(api.getIssueEvent).not.toHaveBeenCalled();
    expect(
      screen.getByRole<HTMLButtonElement>("button", { name: "Resolve" })
        .disabled,
    ).toBe(true);
  });
  it("preserves supplied frame order, source context and missing times without inventing evidence", async () => {
    const frames = [
      {
        in_app: false,
        function: "firstLibrary",
        filename: "router.ts",
        lineno: 13,
        context_line: "[REDACTED]",
      },
      {
        in_app: false,
        function: "secondLibrary",
        filename: "runner.ts",
        lineno: 14,
      },
    ];
    const api = makeApi({
      getIssueEvent: async () => ({
        ...latestEvent,
        normalized: {
          ...latestEvent.normalized,
          exception: { type: "TypeError", value: "Separate detail", frames },
          breadcrumbs: [
            { timestamp: 1e19, message: "unknown" },
            { timestamp: 1700000000, message: "numeric" },
          ],
        },
      }),
    });
    const user = userEvent.setup();
    render(<App api={api} />);
    await screen.findByText(/SDK did not mark an application frame/);
    expect(screen.getByText("Separate detail")).not.toBeNull();
    await user.click(screen.getByText(/Library frames/));
    const list = screen.getByRole("list", { name: "Library stack frames" });
    expect(
      [...list.querySelectorAll(".frame-function")].map((e) => e.textContent),
    ).toEqual(["firstLibrary", "secondLibrary"]);
    const context = within(list).getByText("Code context");
    await user.click(context);
    expect(within(list).getByText("[REDACTED]")).not.toBeNull();
    expect(screen.getByText("No timestamp")).not.toBeNull();
    expect(screen.getByText("2023-11-14T22:13:20.000Z")).not.toBeNull();
    expect(
      screen.getByRole("link", { name: /Open logs/ }).getAttribute("href"),
    ).toBe("https://grafana.example/explore");
    expect(screen.getByText(/grafana.example/)).not.toBeNull();
  });
  it.each(["stale", "unknown", "rejected"] as const)(
    "keeps %s outcome visible through a failed reread without replay",
    async (outcome) => {
      window.history.replaceState({}, "", "/?project=intexuraos&issue=41");
      const getIssue = vi
        .fn()
        .mockResolvedValueOnce(issue)
        .mockResolvedValueOnce(issue)
        .mockRejectedValueOnce(new Error("lost"))
        .mockResolvedValue(issue);
      const api = makeApi({
        getIssue,
        mutateIssue: vi.fn().mockResolvedValue(outcome),
      });
      const user = userEvent.setup();
      render(<App api={api} />);
      await screen.findByLabelText("Selected occurrence metadata");
      await user.dblClick(screen.getByRole("button", { name: "Resolve" }));
      await screen.findByRole("heading", {
        name: "Issue details could not be loaded",
      });
      const description =
        outcome === "stale"
          ? /issue changed/i
          : outcome === "unknown"
            ? /outcome not confirmed/i
            : /action rejected/i;
      expect(screen.getByText(description)).not.toBeNull();
      await user.click(screen.getByRole("button", { name: "Try again" }));
      await screen.findByLabelText("Selected occurrence metadata");
      expect(screen.getByText(description)).not.toBeNull();
      expect(api.mutateIssue).toHaveBeenCalledTimes(1);
      expect(api.operatorHistory).toHaveBeenCalledTimes(2);
    },
  );
  it("cancels a stale delete before dispatch even when the retained count is unchanged", async () => {
    window.history.replaceState({}, "", "/?project=intexuraos&issue=41");
    const getIssue = vi
      .fn()
      .mockResolvedValueOnce(issue)
      .mockResolvedValue({ ...issue, generation: 2 });
    const api = makeApi({ getIssue });
    const user = userEvent.setup();
    render(<App api={api} />);
    await screen.findByLabelText("Selected occurrence metadata");
    await user.click(screen.getByLabelText("More issue actions"));
    await user.click(
      screen.getByRole("button", { name: "Delete permanently" }),
    );
    await user.click(
      screen.getByRole("button", { name: "Delete 2 events permanently" }),
    );
    await screen.findByText(/issue changed/i);
    expect(api.mutateIssue).not.toHaveBeenCalled();
    expect(screen.queryByRole("dialog")).toBeNull();
  });
  it("names a core loading failure and recovers", async () => {
    const getIssue = vi
      .fn()
      .mockRejectedValueOnce(new Error("offline"))
      .mockResolvedValue(issue);
    const user = userEvent.setup();
    render(<App api={makeApi({ getIssue })} />);
    expect(
      await screen.findByRole("heading", {
        name: "Issue details could not be loaded",
      }),
    ).not.toBeNull();
    await user.click(screen.getByRole("button", { name: "Try again" }));
    expect(
      await screen.findByRole("heading", { name: issue.title }),
    ).not.toBeNull();
  });
});

function issueFacet(value: string) {
  return {
    value,
    queryValue: value,
    label: value,
    count: 2,
    lastSeen: occurredAt,
  };
}

function summary(rowId: number, id: string, at: string): EventSummary {
  return {
    id,
    rowId,
    issueId: 41,
    projectId: 1,
    projectSlug: project.slug,
    issueGeneration: 1,
    environment: "prod",
    release: "2026.07.29-a",
    service: "gateway",
    level: "error",
    platform: "node",
    title: issue.title,
    message: "Cannot read value",
    exceptionType: "TypeError",
    culprit: "processRequest",
    occurredAt: at,
    receivedAt: at,
    requestId: `request-${String(rowId)}`,
    traceId: null,
    taskId: null,
    truncated: false,
  };
}

function detail(item: EventSummary): EventDetail {
  return {
    ...item,
    id: item.rowId,
    eventId: item.id,
    logLocator: {
      confidence: "exact_identifier",
      query: `{service="gateway"} |= "${item.requestId ?? ""}"`,
      grafanaUrl: "https://grafana.example/explore",
      from: "2026-07-29T11:56:00.000Z",
      to: "2026-07-29T12:00:00.000Z",
      criteria: {
        environment: "prod",
        service: "gateway",
        identifier: { kind: "requestId", value: item.requestId ?? "" },
        message: null,
      },
      explanation: "Matches the request identifier within the event window.",
    },
    normalized: {
      exception: {
        type: "TypeError",
        value: "Cannot read properties of undefined",
        frames: [
          {
            filename: "node_modules/router.js",
            function: "dispatch",
            lineno: 88,
            in_app: false,
          },
          {
            filename: "src/process-request.ts",
            function: "processRequest",
            lineno: 42,
            in_app: true,
          },
        ],
      },
      breadcrumbs: Array.from({ length: 8 }, (_, index) => ({
        timestamp: new Date(
          Date.parse(item.occurredAt) - (8 - index) * 1_000,
        ).toISOString(),
        category: "request",
        message: `step-${String(index + 1)}`,
      })),
      payload: {
        contexts: { runtime: { name: "node" } },
        extras: { authorization: "[REDACTED]" },
      },
    },
  };
}
it.each([
  "/?issue=41",
  "/organizations/example/issues/41/",
  "/?scope=all&issue=41",
  "/?project=intexuraos&project=intexuraos&issue=41",
])("requires an explicit owner before writes from %s", async (path) => {
  window.history.replaceState({}, "", path);
  const api = makeApi();
  const view = render(<App api={api} />);
  try {
    await screen.findByRole("heading", { name: issue.title });
    expect(
      screen.getByRole<HTMLButtonElement>("button", { name: "Resolve" })
        .disabled,
    ).toBe(true);
    await userEvent.click(
      screen.getByRole("button", { name: "Work in this project" }),
    );
    await waitFor(() =>
      expect(
        screen.getByRole<HTMLButtonElement>("button", { name: "Resolve" })
          .disabled,
      ).toBe(false),
    );
    expect(
      new URLSearchParams(window.location.search).getAll("project"),
    ).toEqual(["intexuraos"]);
    expect(api.mutateIssue).not.toHaveBeenCalled();
  } finally {
    view.unmount();
  }
});
