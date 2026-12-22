// @vitest-environment jsdom
import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { expect, it, vi } from "vitest";
import { useState } from "react";
import type { IssuePage, OperatorRow } from "../api/operator-contract.js";
import { createLibraryPort, type Library } from "../api/library.js";
import { operatorParams, viewParams } from "../issue-query.js";
import { IssuesScreen } from "./issues.js";
import type { MobileRoute } from "./navigation.js";

const asOf = "2026-12-22T12:00:00.000Z";
const flags =
  "project=A&environment=prod&window=24h&status=unresolved&attention=regressed&asOf=" +
  encodeURIComponent(asOf);
const row = (id: number, title: string) =>
  ({
    id,
    title,
    project: { id: "1", name: "A", slug: "A" },
    createdAt: asOf,
    generation: 1,
    status: "unresolved",
    source: { title, environment: "prod", service: "api" },
    matchingCount: 1,
    occurrenceCount: 1,
    lastMatchingAt: asOf,
  }) as OperatorRow;
const matching = row(41, "Matching regression");
const unrelated = row(42, "Unrelated open group");
const list = vi.fn(async (query: URLSearchParams): Promise<IssuePage> => ({
  v: 1,
  items:
    query.get("attention") === "regressed" ? [matching] : [matching, unrelated],
  asOf,
  nextCursor: null,
  facets: null,
  serverTime: asOf,
  chartFrom: asOf,
  chartTo: asOf,
  from: null,
  to: null,
  revision: "synthetic",
}));

it("SB-R01 preserves the exact regression selection across Apply, save and a second client", async () => {
  let data: Library = { revision: 0, views: [], favourites: [] };
  const writes = vi.fn(
    async (_input: RequestInfo | URL, init?: RequestInit) => {
      if (init?.method === "PUT")
        data = { ...(JSON.parse(String(init.body)) as Library), revision: 1 };
      return Response.json(data);
    },
  );
  const second = vi.fn(async () => Response.json(data));
  const device = createLibraryPort(writes),
    web = createLibraryPort(second);
  function Harness() {
    const [params, change] = useState(flags);
    function replace(route: MobileRoute) {
      if (route.kind === "issues" && route.params) change(route.params);
    }
    return (
      <IssuesScreen
        api={{ operatorIssues: list }}
        params={new URLSearchParams(params)}
        online={true}
        navigate={vi.fn()}
        replace={replace}
        views={[]}
        activateViews={(patch) => {
          void device.saveLibrary({ ...data, ...patch });
          return true;
        }}
      />
    );
  }
  render(<Harness />);
  expect(await screen.findByText("Matching regression")).toBeTruthy();
  expect(screen.getByText("Returned")).toBeTruthy();
  expect(screen.getByText("prod", { selector: ".sb-production" })).toBeTruthy();
  expect(screen.queryByText("Unrelated open group")).toBeNull();
  fireEvent.click(screen.getByText("Save this view"));
  fireEvent.change(screen.getByLabelText("View name"), {
    target: { value: "A prod regressions" },
  });
  fireEvent.click(screen.getByRole("button", { name: "Save view" }));
  await waitFor(() => expect(writes).toHaveBeenCalledTimes(1));
  const onWeb = await web.loadLibrary();
  const applied = operatorParams(new URLSearchParams(onWeb.views[0]!.params));
  const secondRows = (await list(applied)).items.map((item) => item.id);
  expect(screen.queryByLabelText("Search")).toBeNull();
  fireEvent.click(screen.getByRole("button", { name: "Filters" }));
  fireEvent.change(screen.getByLabelText("Search"), {
    target: { value: "matching" },
  });
  fireEvent.click(screen.getByRole("button", { name: "Apply filters" }));
  await waitFor(() =>
    expect(
      list.mock.calls.some(([query]) => query.get("query") === "matching"),
    ).toBe(true),
  );
  await waitFor(() =>
    expect(screen.queryByText("Matching regression")).toBeTruthy(),
  );
  expect(screen.queryByLabelText("Search")).toBeNull();
  expect(
    screen.getByText("Regressions · Last 24h · prod · matching"),
  ).toBeTruthy();
  expect({
    secondRows,
    secondAsOf: applied.get("asOf"),
    mobileUnexpected: !!screen.queryByText("Unrelated open group"),
  }).toEqual({ secondRows: [41], secondAsOf: asOf, mobileUnexpected: false });
});

it("round-trips received activity and open counter without adding rollout-only flags to the ordinary browser query", () => {
  const received = new URLSearchParams({
    scope: "all",
    window: "24h",
    status: "all",
    activity: "received",
    asOf,
  });
  const open = new URLSearchParams({
    project: "A",
    window: "all",
    status: "unresolved",
    dashboardOpen: "1",
    asOf,
  });
  expect(operatorParams(viewParams(received, false)).get("activity")).toBe(
    "received",
  );
  expect(operatorParams(viewParams(received, false)).has("status")).toBe(false);
  expect(viewParams(open, false).get("dashboardOpen")).toBe("1");
  expect(operatorParams(viewParams(open, false)).get("status")).toBe(
    "unresolved",
  );
});
