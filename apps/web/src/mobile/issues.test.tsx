// @vitest-environment jsdom
import {
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
} from "@testing-library/react";
import { afterEach, expect, it, vi } from "vitest";
import { useState } from "react";
import type { IssuePage, OperatorRow } from "../api/operator-contract.js";
import { createLibraryPort, type Library } from "../api/library.js";
import { operatorParams, viewParams } from "../issue-query.js";
import { IssuesScreen } from "./issues.js";
import type { MobileRoute } from "./navigation.js";

afterEach(cleanup);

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
  expect(screen.getByText("Reopened")).toBeTruthy();
  expect(screen.getByText("Last 24h")).toBeTruthy();
  expect(screen.getByText(/Through snapshot/u)).toBeTruthy();
  expect(screen.getByText("Open")).toBeTruthy();
  expect(screen.getByText("prod", { selector: ".sb-production" })).toBeTruthy();
  expect(screen.queryByText("Unrelated open group")).toBeNull();
  fireEvent.click(screen.getByRole("button", { name: "Save this view" }));
  fireEvent.change(screen.getByLabelText("View name"), {
    target: { value: "A prod regressions" },
  });
  fireEvent.click(screen.getByRole("button", { name: "Save view" }));
  await waitFor(() => expect(writes).toHaveBeenCalledTimes(1));
  const onWeb = await web.loadLibrary();
  const applied = operatorParams(new URLSearchParams(onWeb.views[0]!.params));
  expect(applied.get("attention")).toBe("regressed");
  const secondRows = (await list(applied)).items.map((item) => item.id);
  expect(screen.queryByLabelText("Search")).toBeNull();
  fireEvent.click(screen.getByRole("button", { name: "Filters (2)" }));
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
  expect(screen.getByText("environment: prod · Search: matching")).toBeTruthy();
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

it("labels pinned open and frequency lists with their windows", async () => {
  const resolved = {
    ...row(43, "Resolved in this window"),
    status: "resolved",
  } as const;
  const operatorIssues = vi.fn(async (query: URLSearchParams) => {
    const page = await list(query);
    return {
      ...page,
      items:
        query.get("activity") === "received"
          ? [resolved, ...page.items]
          : page.items,
    };
  });
  const replace = vi.fn<(route: MobileRoute) => void>();
  const display = (query: string, pin = true) => (
    <IssuesScreen
      api={{ operatorIssues }}
      params={
        new URLSearchParams(
          pin ? query + "&asOf=" + encodeURIComponent(asOf) : query,
        )
      }
      online={true}
      navigate={vi.fn()}
      replace={replace}
      activateViews={vi.fn()}
      views={[]}
    />
  );
  const { rerender } = render(
    display("project=A&window=all&status=unresolved&dashboardOpen=1"),
  );
  expect(await screen.findByText("Matching regression")).toBeTruthy();
  expect(screen.getByRole("heading", { name: "Open issues (2)" })).toBeTruthy();
  expect(screen.getByText("All time")).toBeTruthy();
  expect(screen.getByText("Updated 2026-12-22 12:00 UTC")).toBeTruthy();
  expect(screen.queryByText(/^Through /u)).toBeNull();
  rerender(
    display(
      "project=A&window=24h&status=all&activity=received&sort=events-desc",
    ),
  );
  expect(await screen.findByText("Resolved in this window")).toBeTruthy();
  expect(
    screen.getByRole("heading", { name: "All issues by frequency (3)" }),
  ).toBeTruthy();
  expect(screen.getByText("Last 24h")).toBeTruthy();
  expect(operatorIssues.mock.calls.at(-1)?.[0].get("sort")).toBe("events-desc");
  expect(operatorIssues.mock.calls.at(-1)?.[0].get("asOf")).toBe(asOf);
  fireEvent.click(
    screen.getByRole("button", {
      name: "Remove filter · Open issues, all time",
    }),
  );
  const cleared = replace.mock.calls.at(-1)?.[0];
  expect(cleared?.kind).toBe("issues");
  if (cleared?.kind !== "issues") throw new Error("Missing issues route");
  const params = new URLSearchParams(cleared.params);
  expect(params.get("status")).toBe("unresolved");
  expect(params.get("sort")).toBe("events-desc");
  rerender(display(params.toString(), false));
  expect(
    await screen.findByRole("heading", { name: "Open issues (2)" }),
  ).toBeTruthy();
  expect(screen.getByText("All time")).toBeTruthy();
  expect(screen.queryByText(/All issues by frequency/u)).toBeNull();
});

it("distinguishes the transition window from retained events through the snapshot", async () => {
  const title = "Discovery connection failed — connection failure";
  const issue = {
    ...row(43, title),
    matchingEventId: "exact-match",
    occurrenceCount: 2,
    matchingLevel: "error",
  } as const;
  const navigate = vi.fn();
  const replace = vi.fn();
  const display = (scope: string) => (
    <IssuesScreen
      api={{
        operatorIssues: async (query) => ({
          ...(await list(query)),
          items: [issue],
          nextCursor: "another-page",
        }),
      }}
      params={
        new URLSearchParams(
          scope +
            "&status=unresolved&attention=created&window=24h&asOf=" +
            encodeURIComponent(asOf),
        )
      }
      online={true}
      navigate={navigate}
      replace={replace}
      activateViews={vi.fn()}
      views={[]}
      archive={["A#43@" + asOf + "/1"]}
    />
  );
  const { rerender } = render(display("project=A"));
  await screen.findByRole("heading", { name: "New issues (1 shown)" });
  expect(screen.getByText("Filters (1)")).toBeTruthy();
  expect(screen.getByText("Through 2026-12-22 12:00 UTC")).toBeTruthy();
  expect(screen.queryByText("A")).toBeNull();
  const card = screen
    .getByText("Discovery connection failed")
    .closest("button")!;
  expect(card.textContent).toContain(
    "1 of 2 events · Through snapshot · Hidden here",
  );
  fireEvent.click(card);
  expect(navigate).toHaveBeenCalledWith(
    expect.objectContaining({ eventId: "exact-match", issueId: 43 }),
    expect.objectContaining({
      depth: 1,
      params: expect.stringContaining(encodeURIComponent(asOf)),
    }),
  );
  fireEvent.click(
    screen.getByRole("button", {
      name: "Remove filter · Open issues, all time",
    }),
  );
  expect(replace).toHaveBeenCalledWith({
    kind: "issues",
    params: "project=A&status=unresolved",
  });
  rerender(display("scope=all"));
  expect(await screen.findByText("A")).toBeTruthy();
});
