// @vitest-environment jsdom
import {
  cleanup,
  act,
  fireEvent,
  render,
  screen,
  waitFor,
  within,
} from "@testing-library/react";
import { afterEach, expect, it, vi } from "vitest";
import { parseDashboard, type Dashboard } from "../api/dashboard.js";
import { MobileShell } from "./shell.js";
import { createScenario } from "../../test/mobile-ux/scenarios.js";
import { DashboardScreen } from "./dashboard.js";
import { DetailScreen } from "./detail.js";
afterEach(cleanup);
async function unavailableStatus(): Promise<never> {
  throw new Error("offline");
}
const board: Dashboard = {
  v: 1,
  asOf: "2026-12-22T12:00:00.000Z",
  from: "2026-12-21T12:00:00.000Z",
  rows: [
    {
      project: "A",
      environment: "prod",
      open: 1,
      created: 0,
      regressed: 1,
      events: 2,
    },
    {
      project: "A",
      environment: "dev",
      open: 1,
      created: 1,
      regressed: 0,
      events: 1,
    },
    {
      project: "B",
      environment: "prod",
      open: 0,
      created: 0,
      regressed: 0,
      events: 1,
    },
    {
      project: "C",
      environment: "prod",
      open: 0,
      created: 0,
      regressed: 0,
      events: 0,
    },
  ],
  bins: [4, ...Array(23).fill(0)],
  recent: [],
};
const projects = ["A", "B", "C"].map((slug, index) => ({
  id: String(index + 1),
  slug,
  name: "Project " + slug,
  enabled: true,
}));
it("keeps all three daily actions and exact counts when one needs a longer row", async () => {
  render(
    <DashboardScreen
      scope={{ kind: "all" }}
      projects={projects}
      navigate={vi.fn()}
      api={{
        getDashboard: async () => ({
          ...board,
          rows: board.rows.map((row) => ({ ...row, events: 2222 })),
          bins: [8888, ...Array(23).fill(0)],
        }),
        getSystemStatus: unavailableStatus,
        ingestState: async () => "received",
      }}
    />,
  );
  const group = await screen.findByRole("group", { name: "Last 24 hours" });
  expect(group.dataset.largeCount).toBe("true");
  expect(within(group).getAllByRole("button")).toHaveLength(3);
  expect(
    within(group).getByRole("button", { name: "8888 Events" }),
  ).toBeTruthy();
});

it("home_opens_exact_scope", async () => {
  const navigate = vi.fn();
  render(
    <DashboardScreen
      scope={{ kind: "all" }}
      projects={projects}
      navigate={navigate}
      api={{
        getDashboard: async () => board,
        getSystemStatus: async () => ({
          status: "ok",
          storage: { budgetBytes: 100, physicalBytes: 1 },
          ingest: { accepting: true },
          outbox: { deadLetter: 0 },
        }),
        ingestState: async (id) => (id === "3" ? "waiting" : "received"),
      }}
    />,
  );
  const summary = await screen.findByRole("region", { name: "Projects" });
  fireEvent.click(within(summary).getByText("Project A"));
  const projectParams = new URLSearchParams(navigate.mock.calls[0]![0].params);
  expect(projectParams.getAll("project")).toEqual(["A"]);
  expect(projectParams.get("dashboardOpen")).toBe("1");
  expect(projectParams.get("asOf")).toBe(board.asOf);
  const environments = within(
    screen.getByRole("region", { name: "Environments" }),
  );
  fireEvent.click(environments.getByText("Environments"));
  fireEvent.click(environments.getByText("Project A"));
  fireEvent.click(
    await screen.findByRole("button", { name: "A prod Reopened 1" }),
  );
  const route = navigate.mock.calls.at(-1)![0];
  expect(route.kind).toBe("issues");
  const params = new URLSearchParams(route.params);
  expect(params.get("project")).toBe("A");
  expect(params.get("environment")).toBe("prod");
  expect(params.get("attention")).toBe("regressed");
  expect(params.get("asOf")).toBe(board.asOf);
  for (const [name, key, value] of [
    ["1 New", "attention", "created"],
    ["1 Reopened", "attention", "regressed"],
    ["2 open issues All time", "dashboardOpen", "1"],
    ["4 Events", "activity", "received"],
    [
      /Event trend \(24h\) 4 events Previous 24h unavailable/u,
      "activity",
      "received",
    ],
    ["All issues by frequency", "sort", "events-desc"],
  ] as const) {
    fireEvent.click(screen.getByRole("button", { name }));
    const drill = new URLSearchParams(navigate.mock.calls.at(-1)![0].params);
    expect(drill.get(key)).toBe(value);
    expect(drill.get("status")).toBe(
      key === "activity" || key === "sort" ? "all" : "unresolved",
    );
    expect(drill.get("attention")).toBe(key === "attention" ? value : null);
    expect(drill.get("activity")).toBe(
      key === "activity" || key === "sort" ? "received" : null,
    );
    expect(drill.get("asOf")).toBe(board.asOf);
    expect(drill.get("scope")).toBe("all");
    expect(drill.get("window")).toBe(key === "dashboardOpen" ? "all" : "24h");
  }
  expect(screen.getByText("Waiting for the first event")).toBeTruthy();
});
it("single_keeps_environment_drilldowns", async () => {
  const { navigate } = await renderRanking("S1");
  const trend = await screen.findByRole("region", { name: "Event trend" });
  expect(screen.queryByRole("region", { name: "Projects" })).toBeNull();
  const environments = screen.getByRole("region", { name: "Environments" });
  expect(trend.nextElementSibling).toBe(environments);
  fireEvent.click(within(environments).getByText("Environments"));
  const metric = within(environments).getByRole("button", {
    name: /^A prod Reopened /u,
  });
  expect(metric.querySelector('svg[aria-hidden="true"]')).toBeTruthy();
  fireEvent.click(metric);
  const params = new URLSearchParams(navigate.mock.calls.at(-1)![0].params);
  expect(params.get("environment")).toBe("prod");
  expect(params.get("attention")).toBe("regressed");
});

it("all_with_one_project_still_has_scope_summary", async () => {
  render(
    <DashboardScreen
      scope={{ kind: "all" }}
      projects={projects.slice(0, 1)}
      navigate={vi.fn()}
      api={{
        getDashboard: async () => ({
          ...board,
          rows: board.rows.filter((row) => row.project === "A"),
        }),
        getSystemStatus: unavailableStatus,
      }}
    />,
  );
  expect(await screen.findByRole("region", { name: "Projects" })).toBeTruthy();
});

it("keeps all four staging metrics and the fourth project accessible", async () => {
  const navigate = vi.fn();
  const staging = { ...board.rows[1]!, environment: "staging" };
  render(
    <DashboardScreen
      scope={{ kind: "all" }}
      projects={[
        ...projects,
        { id: "4", slug: "D", name: "Project D", enabled: true },
      ]}
      navigate={navigate}
      api={{
        getDashboard: async () => ({
          ...board,
          rows: [...board.rows, staging],
        }),
        getSystemStatus: unavailableStatus,
      }}
    />,
  );
  const summary = await screen.findByRole("region", { name: "Projects" });
  expect(
    screen.getByRole("region", { name: "Event trend" }).nextElementSibling,
  ).toBe(summary);
  const overflow = within(summary).getByText("Show 3 quiet projects (0 open)");
  const fold = overflow.closest("details");
  expect(fold?.open).toBe(false);
  fireEvent.click(overflow);
  expect(fold?.open).toBe(true);
  expect(within(fold!).getByText("Project D")).toBeTruthy();

  const environments = within(
    screen.getByRole("region", { name: "Environments" }),
  );
  fireEvent.click(environments.getByText("Environments"));
  fireEvent.click(environments.getByText("Project A"));
  for (const [label, filter, value] of [
    ["Open issues 1", "dashboardOpen", "1"],
    ["New 1", "attention", "created"],
    ["Reopened 0", "attention", "regressed"],
    ["Events 1", "activity", "received"],
  ] as const) {
    fireEvent.click(
      environments.getByRole("button", { name: "A staging " + label }),
    );
    const params = new URLSearchParams(navigate.mock.calls.at(-1)![0].params);
    expect(params.get("project")).toBe("A");
    expect(params.get("environment")).toBe("staging");
    expect(params.get("asOf")).toBe(board.asOf);
    expect(params.get(filter)).toBe(value);
  }
});

it("shows ingest alerts and first-event status outside the empty environments fold", async () => {
  render(
    <DashboardScreen
      scope={{ kind: "single", slug: "A" }}
      projects={projects}
      navigate={vi.fn()}
      api={{
        getDashboard: async () => ({
          ...board,
          rows: [],
          bins: Array(24).fill(0),
        }),
        getSystemStatus: async () => ({
          status: "ok",
          storage: { budgetBytes: 100, physicalBytes: 1 },
          ingest: { accepting: false },
          outbox: { deadLetter: 0 },
        }),
        ingestState: async () => "waiting",
      }}
    />,
  );
  expect((await screen.findByRole("alert")).textContent).toBe(
    "SentryBox is not accepting new events.",
  );
  expect(
    screen.getByText("Waiting for the first event").closest("details"),
  ).toBeNull();
  const environments = within(
    screen.getByRole("region", { name: "Environments" }),
  );
  fireEvent.click(environments.getByText("Environments"));
  expect(environments.getByText("No environments available.")).toBeTruthy();
  expect(environments.queryByRole("button")).toBeNull();
});

it("shows the stable loading layout before reporting verified totals on a quiet day", async () => {
  const report = vi.fn();
  render(
    <DashboardScreen
      scope={{ kind: "all" }}
      projects={projects}
      navigate={vi.fn()}
      onOpenCount={report}
      api={{
        getDashboard: async () => ({
          ...board,
          rows: [
            {
              ...board.rows[0]!,
              open: 3,
              events: 0,
              regressed: 0,
              previousEvents: 21,
            },
          ],
          bins: Array(24).fill(0),
          priority: [],
          frequent: [],
        }),
        getSystemStatus: unavailableStatus,
      }}
    />,
  );
  expect(
    screen
      .getByRole("region", { name: "Loading dashboard" })
      .getAttribute("aria-busy"),
  ).toBe("true");
  expect(
    screen.getByRole("button", { name: "Refresh" }).hasAttribute("disabled"),
  ).toBe(true);
  expect(report).not.toHaveBeenCalled();
  expect(
    await screen.findByText("No new or reopened issues still open (24h)"),
  ).toBeTruthy();
  expect(
    screen.queryByRole("region", { name: /^New and reopened/u }),
  ).toBeNull();
  expect(screen.getByText("↓ 21 vs prev 24h")).toBeTruthy();
  expect(
    screen.getByRole("button", { name: "3 open issues All time" }),
  ).toBeTruthy();
  const daily = within(screen.getByRole("group", { name: "Last 24 hours" }));
  expect(daily.getAllByRole("button")).toEqual([
    daily.getByRole("button", { name: "0 New" }),
    daily.getByRole("button", { name: "0 Reopened" }),
    daily.getByRole("button", { name: "0 Events" }),
  ]);
  await waitFor(() => expect(report).toHaveBeenCalledWith(3));
});

it("shows a network error before loading any totals and retries", async () => {
  const getDashboard = vi
    .fn<() => Promise<Dashboard>>()
    .mockRejectedValueOnce(new Error("offline"))
    .mockResolvedValue(board);
  render(
    <DashboardScreen
      scope={{ kind: "all" }}
      projects={projects}
      navigate={vi.fn()}
      api={{
        getDashboard,
        getSystemStatus: unavailableStatus,
      }}
    />,
  );
  expect(await screen.findByRole("alert")).toBeTruthy();
  expect(
    screen
      .getByRole("heading", { level: 1, name: "Dashboard" })
      .classList.contains("sb-visually-hidden"),
  ).toBe(false);
  expect(screen.queryByText(/no matching errors/iu)).toBeNull();
  fireEvent.click(screen.getByRole("button", { name: "Retry" }));
  expect(
    await screen.findByRole("button", { name: "2 open issues All time" }),
  ).toBeTruthy();
  expect(getDashboard).toHaveBeenCalledTimes(2);
});

const sample = {
  id: 41,
  project: "A",
  status: "unresolved",
  generation: 2,
  createdAt: board.from,
  environment: "prod",
  service: "auth-service",
  title: "Sign-in failed",
  matchingCount: 2,
  matchingLevel: "fatal",
  matchingEventId: "sample-event",
  lastMatchingAt: "2026-12-22T11:57:00.000Z",
} as const;
const ranked: Dashboard = {
  ...board,
  rows: board.rows.map((row) => ({ ...row, previousEvents: 0 })),
  priority: [
    { ...sample, cause: "regressed" },
    {
      ...sample,
      id: 42,
      matchingCount: 1,
      title: "Slow request",
      cause: "created",
      environment: "dev",
    },
  ],
  frequent: [sample],
};

it("shows both priorities immediately and opens the exact event or the same ranked window", async () => {
  const navigate = vi.fn();
  render(
    <DashboardScreen
      scope={{ kind: "set", slugs: ["A", "B"] }}
      projects={projects}
      navigate={navigate}
      api={{
        getDashboard: async () => ranked,
        getSystemStatus: vi.fn(async () => {
          throw new Error("offline");
        }),
      }}
    />,
  );
  const priority = within(
    await screen.findByRole("region", { name: "New and reopened · last 24h" }),
  );
  const card = priority.getByRole("button", { name: /#41/u });
  for (const text of [
    "fatal",
    "prod",
    "Reopened",
    "Sign-in failed",
    "Project A",
    "auth-service",
  ]) {
    expect(within(card).getByText(text)).toBeTruthy();
  }
  expect(card.closest("details")).toBeNull();
  fireEvent.click(card);
  expect(navigate).toHaveBeenCalledWith({
    kind: "detail",
    project: "A",
    issueId: 41,
    eventId: "sample-event",
  });
  expect(priority.getByText(/Slow request/u).closest("details")).toBeNull();
  expect(priority.queryByText(/Show .+ more/u)).toBeNull();
  expect(within(card).queryByText("11:57 UTC")).toBeNull();
  expect(card.querySelector("time")?.dateTime).toBe(sample.lastMatchingAt);
  fireEvent.click(screen.getByText("Exact times (UTC)"));
  const receipts = within(
    screen.getByText("Exact times (UTC)").closest("details")!,
  );
  expect(receipts.getByText("12-21 12:00–13:00 UTC")).toBeTruthy();
  const receipt = receipts.getByRole("button", { name: /#41/u });
  expect(within(receipt).getByText("Project A")).toBeTruthy();
  fireEvent.click(receipt);
  expect(navigate.mock.calls.at(-1)).toEqual(navigate.mock.calls[0]);
  const trend = screen.getByRole("region", { name: "Event trend" });
  expect(trend.textContent).toContain("4 events");
  expect(trend.textContent).toContain("↑ 4 vs prev 24h");
  expect(receipts.getByText(/0 in previous 24h/u)).toBeTruthy();
  expect(trend.textContent).not.toContain("%");
  fireEvent.click(
    screen.getByRole("button", { name: "All issues by frequency" }),
  );
  const query = new URLSearchParams(navigate.mock.calls.at(-1)![0].params);
  expect(query.getAll("project")).toEqual(["A", "B"]);
  expect(query.get("asOf")).toEqual(board.asOf);
  expect(query.get("sort")).toEqual("events-desc");
  expect(query.get("window")).toEqual("24h");
  expect(query.get("activity")).toEqual("received");
});

async function renderRanking(id: string, multiple = id === "S3") {
  const { api, native } = createScenario(id, Date.UTC(2026, 11, 23, 12));
  const { items } = await api.listProjects(new AbortController().signal);
  const navigate = vi.fn();
  render(
    <DashboardScreen
      scope={
        multiple
          ? { kind: "set", slugs: ["A", "B"] }
          : { kind: "single", slug: "A" }
      }
      projects={items}
      navigate={navigate}
      api={api}
    />,
  );
  return { api, native, navigate };
}

it("dashboard_accessible_heading_and_refresh", async () => {
  await renderRanking("S1");
  await screen.findByRole("region", { name: "Event trend" });
  const refresh = screen.getByRole("button", { name: "Refresh" });
  expect(screen.getAllByRole("button", { name: "Refresh" })).toHaveLength(1);
  expect(screen.getAllByRole("heading", { level: 1 })).toHaveLength(1);
  expect(
    screen
      .getByRole("heading", { level: 1, name: "Dashboard" })
      .classList.contains("sb-visually-hidden"),
  ).toBe(false);
  expect(refresh.parentElement?.textContent).toContain("Updated");
  expect(refresh.closest("header")?.textContent).toMatch(/Dashboard/u);
  expect(screen.queryAllByRole("button", { name: "" })).toHaveLength(0);
  const daily = screen.getByRole("group", { name: "Last 24 hours" });
  const metrics = within(daily).getAllByRole("button");
  expect(metrics).toHaveLength(3);
  for (const metric of metrics) {
    expect(metric.querySelector('svg[aria-hidden="true"]')).toBeTruthy();
  }
  fireEvent.click(screen.getByText("About these numbers"));
  expect(
    screen.getByText(/cover issues that opened/u).closest("details")?.open,
  ).toBe(true);
});

it("cause_does_not_replace_state", async () => {
  await renderRanking("S3");
  const priority = within(
    await screen.findByRole("region", { name: "New and reopened · last 24h" }),
  );
  const reopened = await priority.findByRole("button", { name: /#41/u });
  expect(within(reopened).getByText("Open")).toBeTruthy();
  expect(within(reopened).getByText("Reopened")).toBeTruthy();

  const frequent = within(
    screen.getByRole("region", { name: "Most frequent · other issues" }),
  );
  const resolved = frequent.getByRole("button", { name: /#44/u });
  expect(within(resolved).getByText("Resolved")).toBeTruthy();
  for (const label of ["Open", "New", "Reopened"]) {
    expect(within(resolved).queryByText(label)).toBeNull();
  }
});

it("shows Open and New in the same card", async () => {
  await renderRanking("S1");
  const priority = within(
    await screen.findByRole("region", { name: "New and reopened · last 24h" }),
  );
  const card = await priority.findByRole("button", { name: /#309/u });
  expect(within(card).getByText("Open")).toBeTruthy();
  expect(within(card).getByText("New")).toBeTruthy();
  expect(within(card).getByText("1 event · 24h")).toBeTruthy();
});

it("keeps the project's name and the event's environment distinct", async () => {
  const { navigate } = await renderRanking("S6-staging", true);
  const priority = within(
    await screen.findByRole("region", { name: "New and reopened · last 24h" }),
  );
  const card = await priority.findByRole("button", { name: /#309/u });
  expect(within(card).getByText("PROD")).toBeTruthy();
  expect(within(card).getByText("staging").parentElement?.textContent).toBe(
    "Env: staging",
  );
  fireEvent.click(card);
  expect(navigate).toHaveBeenCalledWith({
    kind: "detail",
    project: "A",
    issueId: 309,
    eventId: "e309",
  });
});

it("exact_occurrence_and_raw_detail", async () => {
  const { api, native, navigate } = await renderRanking("S6");
  const priority = within(
    await screen.findByRole("region", { name: "New and reopened · last 24h" }),
  );
  const card = await priority.findByRole("button", { name: /#309/u });
  fireEvent.click(card);
  expect(navigate).toHaveBeenCalledWith({
    kind: "detail",
    project: "A",
    issueId: 309,
    eventId: "e309",
  });
  expect(
    within(card).getByText("Librus discovery connection failed"),
  ).toBeTruthy();

  const detail = render(
    <DetailScreen
      api={api}
      target={navigate.mock.calls[0]![0]}
      filters=""
      native={native}
    />,
  );
  expect(
    await detail.findByText(
      "Librus discovery connection failed — connection failure",
    ),
  ).toBeTruthy();
  expect(await detail.findByText("e309", { selector: "code" })).toBeTruthy();
  expect(
    await api.getIssueEvent(309, "e310", new AbortController().signal),
  ).toBeTruthy();
});

it("ignores an earlier project's late dashboard after changing selection", async () => {
  let finish: (value: Dashboard) => void = () => {};
  const api = {
    getDashboard: vi
      .fn<() => Promise<Dashboard>>()
      .mockImplementationOnce(
        () =>
          new Promise((resolve) => {
            finish = resolve;
          }),
      )
      .mockResolvedValue({
        ...ranked,
        rows: ranked.rows.filter((r) => r.project === "B"),
        priority: [],
        frequent: [],
      }),
    getSystemStatus: vi.fn(async () => {
      throw new Error("offline");
    }),
  };
  const display = (slug: string) => (
    <DashboardScreen
      scope={{ kind: "single", slug }}
      projects={projects}
      navigate={vi.fn()}
      api={api}
    />
  );
  const { rerender } = render(display("A"));
  rerender(display("B"));
  await screen.findByRole("region", { name: "Event trend" });
  await act(async () => finish(ranked));
  const environments = screen.getByRole("region", { name: "Environments" });
  fireEvent.click(within(environments).getByText("Environments"));
  expect(
    within(environments).getByRole("button", { name: "B prod Events 1" }),
  ).toBeTruthy();
  expect(
    within(environments).queryByRole("button", { name: /^A /u }),
  ).toBeNull();
  expect(screen.queryByText(/Sign-in failed/u)).toBeNull();
  expect(
    screen.getByRole("button", { name: /^Event trend \(24h\) 1 event /u }),
  ).toBeTruthy();
});

it("accepts legacy responses but rejects incomplete or cross-scope rankings", () => {
  const scope = new URLSearchParams("scope=set&project=A&project=B&project=C");
  expect(parseDashboard(board, scope)).toEqual(board);
  expect(parseDashboard(ranked, scope)).toEqual(ranked);
  for (const change of [
    { frequent: [{ ...sample, project: "outside" }] },
    { frequent: [{ ...sample, lastMatchingAt: board.asOf }] },
    { frequent: [sample, sample] },
    { priority: [{ ...sample, cause: "created", status: "resolved" }] },
    { priority: [sample] },
    { priority: undefined },
    { rows: board.rows },
  ])
    expect(() => parseDashboard({ ...ranked, ...change }, scope)).toThrow(
      /incompatible dashboard/iu,
    );
});

it("failed_refresh_keeps_as_of", async () => {
  const getDashboard = vi
    .fn<() => Promise<Dashboard>>()
    .mockResolvedValueOnce(ranked)
    .mockRejectedValueOnce(new Error("offline"))
    .mockResolvedValue({ ...ranked, asOf: "2026-12-22T12:01:00.000Z" });
  render(
    <DashboardScreen
      scope={{ kind: "all" }}
      projects={projects}
      navigate={vi.fn()}
      api={{
        getDashboard,
        getSystemStatus: vi
          .fn()
          .mockResolvedValueOnce({ ingest: { accepting: false } })
          .mockResolvedValue({ ingest: { accepting: true } }),
      }}
    />,
  );
  const priority = within(
    await screen.findByRole("region", { name: "New and reopened · last 24h" }),
  );
  expect(screen.getByRole("alert").textContent).toContain(
    "SentryBox is not accepting new events.",
  );
  const refresh = screen.getByRole("button", { name: "Refresh" });
  fireEvent.click(refresh);
  expect(screen.getByText("Updating…")).toBeTruthy();
  const alert = await screen.findByText(/Showing data from/u);
  expect(screen.getByRole("alert")).toBe(alert);
  expect(alert.textContent).toContain("Showing data from 2026-12-22 12:00 UTC");
  const trend = within(screen.getByRole("region", { name: "Event trend" }));
  expect(trend.queryByText("Now")).toBeNull();
  expect(trend.getByText("End").getAttribute("datetime")).toBe(ranked.asOf);
  expect(
    priority.getByRole("button", { name: /Sign-in failed/u }),
  ).toBeTruthy();

  const dashboard = refresh.closest("section")!;
  fireEvent.touchStart(dashboard, { touches: [{ clientY: 10 }] });
  fireEvent.touchEnd(dashboard, { changedTouches: [{ clientY: 120 }] });
  await screen.findByText(/^Updated /u);
  const exact = screen.getByText("Exact times (UTC)").closest("details")!;
  fireEvent.click(within(exact).getByText("Exact times (UTC)"));
  const timestamp = within(exact).getByText("2026-12-22 12:01 UTC");
  expect(timestamp.closest("time")?.dateTime).toBe("2026-12-22T12:01:00.000Z");
  expect(screen.queryByRole("alert")).toBeNull();
});

it("updates the shared age clock and clears dashboard timers on unmount", async () => {
  vi.useFakeTimers();
  vi.setSystemTime(new Date("2026-12-22T13:56:30Z"));
  const setInterval = vi.spyOn(window, "setInterval");
  const clearInterval = vi.spyOn(window, "clearInterval");
  try {
    const getDashboard = vi.fn(async () => ranked);
    const { unmount } = render(
      <DashboardScreen
        scope={{ kind: "all" }}
        projects={projects}
        navigate={vi.fn()}
        api={{ getDashboard, getSystemStatus: unavailableStatus }}
      />,
    );
    await act(async () => {});
    expect(screen.getAllByText("1h 59m ago")).toHaveLength(2);
    expect(
      screen.getAllByRole("button", {
        name: /Last received 1 hour 59 minutes ago/,
      }),
    ).toHaveLength(2);
    expect(screen.getByLabelText("Updated 1 hour 56 minutes ago")).toBeTruthy();
    expect(screen.getByText("Updated 1h 56m ago")).toBeTruthy();

    await act(async () => vi.advanceTimersByTimeAsync(30_000));
    expect(screen.getAllByText("2h 0m ago")).toHaveLength(2);
    expect(screen.getByText("Updated 1h 57m ago")).toBeTruthy();
    expect(getDashboard).toHaveBeenCalledTimes(2);

    const refreshedAsOf = "2026-12-22T13:57:10.000Z";
    vi.setSystemTime(new Date(refreshedAsOf));
    getDashboard.mockResolvedValueOnce({ ...ranked, asOf: refreshedAsOf });
    await act(async () =>
      fireEvent.click(screen.getByRole("button", { name: "Refresh" })),
    );
    expect(screen.getByText("Updated just now")).toBeTruthy();

    vi.setSystemTime(new Date("2026-12-22T14:01:00Z"));
    await act(async () => fireEvent(document, new Event("visibilitychange")));
    expect(screen.getAllByText("2h 4m ago")).toHaveLength(2);
    const exact = screen.getByText("Exact times (UTC)").closest("details")!;
    fireEvent.click(within(exact).getByText("Exact times (UTC)"));
    expect(exact.open).toBe(true);
    expect(within(exact).getByRole("button", { name: /#41/u })).toBeTruthy();
    expect(within(exact).getAllByText("2026-12-22 11:57 UTC")).toHaveLength(2);

    getDashboard.mockRejectedValueOnce(new Error("offline"));
    vi.setSystemTime(new Date("2026-12-22T11:56:00Z"));
    await act(async () => fireEvent(document, new Event("visibilitychange")));
    expect(
      within(
        screen.getByRole("region", { name: "New and reopened · last 24h" }),
      ).getAllByText("2026-12-22 11:57 UTC"),
    ).toHaveLength(2);
    expect(screen.getByRole("alert").textContent).toContain(
      "Showing data from",
    );

    unmount();
    expect(setInterval).toHaveBeenCalledTimes(2);
    for (const { value } of setInterval.mock.results) {
      expect(clearInterval).toHaveBeenCalledWith(value);
    }
  } finally {
    setInterval.mockRestore();
    clearInterval.mockRestore();
    vi.useRealTimers();
  }
});

it.each([
  ["waiting", "Waiting for the first event", true],
  ["received", "No matching errors received in this period", true],
  ["unknown", "First-event status unknown", false],
] as const)(
  "shows %s ingest state alongside a verified zero",
  async (state, label, accepting) => {
    render(
      <DashboardScreen
        scope={{ kind: "single", slug: "C" }}
        projects={projects}
        navigate={vi.fn()}
        api={{
          getDashboard: async () => ({
            ...board,
            rows: board.rows.filter((row) => row.project === "C"),
            bins: Array(24).fill(0),
          }),
          getSystemStatus: async () => ({
            status: "ok",
            storage: { budgetBytes: 100, physicalBytes: 1 },
            ingest: { accepting },
            outbox: { deadLetter: 0 },
          }),
          ingestState: async () => state,
        }}
      />,
    );
    expect(await screen.findByText(label)).toBeTruthy();
    expect(screen.getByRole("button", { name: "0 Events" })).toBeTruthy();
    expect(screen.queryByText(/service (healthy|operational)/iu)).toBeNull();
    expect(
      Boolean(screen.queryByText("SentryBox is not accepting new events.")),
    ).toBe(!accepting);
  },
);

it("all_actions_survive_suppression", async () => {
  const { api, navigate } = await renderRanking("S4");
  const priority = within(
    await screen.findByRole("region", { name: "New and reopened · last 24h" }),
  );
  expect(
    priority.getByText("Up to 5 open issues · production first"),
  ).toBeTruthy();
  fireEvent.click(priority.getByText("Show 3 more"));
  expect(priority.getAllByRole("button", { name: /#\d+/u })).toHaveLength(5);
  const fold = priority.getByText("Show less").closest("details");
  expect(fold?.open).toBe(true);
  fireEvent.click(priority.getByText("Show less"));
  expect(fold?.open).toBe(false);
  const actions = [
    ["6 New", "attention", "created"],
    ["All issues by frequency", "sort", "events-desc"],
    ["Activity", "activity", "received"],
  ] as const;
  expect(screen.queryByRole("region", { name: /^Most frequent/u })).toBeNull();
  for (const [label, key, value] of actions) {
    fireEvent.click(screen.getByRole("button", { name: label }));
    const route = navigate.mock.calls.at(-1)![0];
    const params = new URLSearchParams(route.params);
    expect(params.get(key)).toBe(value);
    expect(params.get("window")).toBe("24h");
    if (key === "attention") {
      const result = await api.operatorIssues(
        params,
        new AbortController().signal,
      );
      expect(result.items).toHaveLength(6);
    }
  }
});

it.each([
  ["S1", [309]],
  ["S3", [41, 42, 44, 45, 46]],
] as const)("shows each ranked group once in %s", async (id, ids) => {
  await renderRanking(id);
  await screen.findByRole("button", { name: "Activity" });
  screen.queryAllByText(/Show \d+ more/u).forEach((label) => {
    const fold = label.closest("details");
    if (fold && !fold.open) fireEvent.click(label);
  });
  const cards = screen
    .getAllByRole("button", { name: /#\d+/u })
    .filter((button) => button.classList.contains("sb-issue-card"));
  expect(cards).toHaveLength(ids.length);
  for (const id of ids) {
    expect(
      cards.filter((card) => within(card).queryByText("#" + id)),
    ).toHaveLength(1);
    expect(
      within(
        screen.getByText("Exact times (UTC)").closest("details")!,
      ).getAllByText(new RegExp("#" + id + "$", "u")),
    ).toHaveLength(1);
  }
});

it("shows one legacy notice while retaining recent activity", async () => {
  await renderRanking("S4-legacy");
  expect(
    await screen.findAllByText("Ranking unavailable on this server."),
  ).toHaveLength(1);
  expect(
    screen.queryByText("No new or reopened issues still open (24h)"),
  ).toBeNull();
  const recent = within(
    screen.getByRole("region", { name: "Recent activity" }),
  );
  expect(
    recent.getAllByRole("button", { name: /#\d+/u }).length,
  ).toBeGreaterThan(0);
});

it("shows Dot on the verified dashboard card and hides it when Off", async () => {
  const context = createScenario("S7", Date.UTC(2026, 11, 23));
  const mail = context.api.dotmail!;
  render(<MobileShell {...context} />);
  const recent = within(
    await screen.findByRole("region", { name: "Recent activity" }),
  );
  const first = within(
    recent.getByRole("button", { name: /#41.*TypeError/u }).closest("li")!,
  );
  fireEvent.click(await first.findByRole("button", { name: "Assign to Dot" }));
  fireEvent.click(screen.getByRole("button", { name: "Yes" }));
  await first.findByText("Assigned to Dot");
  expect(first.queryByRole("button", { name: "Assign to Dot" })).toBeNull();
  await mail.update(3, { recipient: "qa@dotmail.com", enabled: false });
  await act(async () => window.dispatchEvent(new Event("focus")));
  expect(screen.queryByText("Assigned to Dot")).toBeNull();
  expect(screen.queryByRole("button", { name: "Assign to Dot" })).toBeNull();
});
