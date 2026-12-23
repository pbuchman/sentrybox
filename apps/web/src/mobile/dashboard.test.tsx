// @vitest-environment jsdom
import {
  cleanup,
  act,
  fireEvent,
  render,
  screen,
  within,
} from "@testing-library/react";
import { afterEach, expect, it, vi } from "vitest";
import { parseDashboard, type Dashboard } from "../api/dashboard.js";
import { DashboardScreen } from "./dashboard.js";
afterEach(cleanup);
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
  fireEvent.click(await screen.findByText("Project A"));
  fireEvent.click(
    await screen.findByRole("button", { name: "A prod Reopened 1" }),
  );
  const route = navigate.mock.calls[0]![0];
  expect(route.kind).toBe("issues");
  const params = new URLSearchParams(route.params);
  expect(params.get("project")).toBe("A");
  expect(params.get("environment")).toBe("prod");
  expect(params.get("attention")).toBe("regressed");
  expect(params.get("asOf")).toBe(board.asOf);
  for (const [name, key, value] of [
    ["1 New", "attention", "created"],
    ["1 Reopened", "attention", "regressed"],
    ["2 open issues", "dashboardOpen", "1"],
    ["4 Events", "activity", "received"],
    [/4 events in last 24h Previous 24h unavailable/u, "activity", "received"],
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
it("shows a network error, not zero", async () => {
  render(
    <DashboardScreen
      scope={{ kind: "all" }}
      projects={projects}
      navigate={vi.fn()}
      api={{
        getDashboard: async () => {
          throw new Error("offline");
        },
        getSystemStatus: vi.fn(),
      }}
    />,
  );
  expect(await screen.findByRole("alert")).toBeTruthy();
  expect(screen.queryByText(/no matching errors/iu)).toBeNull();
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

it("shows the top priority, expands the others and opens the exact event or the same ranked window", async () => {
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
    await screen.findByRole("region", { name: "Needs attention" }),
  );
  const card = priority.getByRole("button", {
    name: /Reopened.*prod.*Sign-in failed.*Project A.*#41.*auth-service/u,
  });
  expect(within(card).getByText("fatal")).toBeTruthy();
  expect(card.closest("details")).toBeNull();
  fireEvent.click(card);
  expect(navigate).toHaveBeenCalledWith({
    kind: "detail",
    project: "A",
    issueId: 41,
    eventId: "sample-event",
  });
  const fold = priority.getByText(/Slow request/u).closest("details");
  expect(fold?.open).toBe(false);
  fireEvent.click(priority.getByText(/Show 1 more/u));
  expect(fold?.open).toBe(true);
  const trend = screen.getByRole("region", { name: "Event trend" });
  expect(trend.textContent).toContain("4 events");
  expect(trend.textContent).toContain("0 in previous 24h");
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
  await screen.findByText("Project B");
  await act(async () => finish(ranked));
  expect(screen.queryByText("Project A")).toBeNull();
  expect(screen.queryByText(/Sign-in failed/u)).toBeNull();
  expect(
    screen.getByRole("region", { name: "Event trend" }).textContent,
  ).toContain("1 event in last 24h");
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
