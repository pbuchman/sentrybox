// @vitest-environment jsdom
import { fireEvent, render, screen } from "@testing-library/react";
import { expect, it, vi } from "vitest";
import type { Dashboard } from "../api/dashboard.js";
import { DashboardScreen } from "./dashboard.js";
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
  fireEvent.click(
    await screen.findByRole("button", { name: "A prod Regressions 1" }),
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
    ["1 Returned", "attention", "regressed"],
    ["2 Open now", "dashboardOpen", "1"],
    ["Activity", "activity", "received"],
  ] as const) {
    fireEvent.click(screen.getByRole("button", { name }));
    const drill = new URLSearchParams(navigate.mock.calls.at(-1)![0].params);
    expect(drill.get(key)).toBe(value);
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
