import { expect, it, vi } from "vitest";
import type { EventDetail, EventSummary, OperatorApi } from "../api/client.js";
import type { HistoryPage, OperatorIssue } from "../api/operator-contract.js";
import { openOccurrence, webLink } from "./targets.js";
const id = 41;
const origin = new URL("https://operator.example.ts.net:8443");
const target = { project: "A", issueId: id, eventId: "e1" };
const time = "2026-12-22T11:00:00.000Z";
const summary = {
  id: "e1",
  rowId: 5,
  issueId: id,
  projectId: 1,
  projectSlug: "A",
  issueGeneration: 1,
  environment: "prod",
  release: "v1",
  service: "api",
  occurredAt: time,
  receivedAt: time,
} as EventSummary;
const latest = { ...summary, id: "e2", rowId: 6, release: "v2" };
const group = {
  issue: { id, project: { id: "1", slug: "A", name: "A" }, occurrenceCount: 2 },
  groupValidator: "validator",
} as OperatorIssue;
const history: HistoryPage = {
  v: 1,
  olderCursor: null,
  newerCursor: null,
  olderId: null,
  newerId: null,
  firstId: "e1",
  asOf: time,
  mode: "all",
  items: [latest, summary],
  validator: "validator",
  retainedCount: 2,
  matchingCount: 1,
  membership: "outside",
  selectedId: "e1",
  latestId: "e2",
};
const event: EventDetail = {
  ...summary,
  logLocator: {
    confidence: "not_applicable",
    query: null,
    grafanaUrl: null,
    from: time,
    to: time,
    criteria: {
      environment: "prod",
      service: "api",
      identifier: null,
      message: null,
    },
    explanation: "synthetic",
  },
  id: 5,
  eventId: "e1",
  normalized: { exception: { frames: [] } },
};
const signal = new AbortController().signal;

it("exact_event_survives_newer_event", async () => {
  const api = {
    getOperatorIssue: vi
      .fn<OperatorApi["getOperatorIssue"]>()
      .mockResolvedValue(group),
    operatorHistory: vi
      .fn<OperatorApi["operatorHistory"]>()
      .mockResolvedValue(history),
    getIssueEvent: vi
      .fn<OperatorApi["getIssueEvent"]>()
      .mockResolvedValue(event),
  };
  const selected = await openOccurrence(
    api,
    target,
    "project=B&release=v2",
    signal,
  );
  expect(selected.event?.eventId).toBe("e1");
  expect(selected.event?.release).toBe("v1");
  expect(selected.history.membership).toBe("outside");
  expect(api.getIssueEvent).toHaveBeenCalledWith(id, "e1", signal);
  expect(api.operatorHistory.mock.calls[0]![1].getAll("project")).toEqual([
    "A",
  ]);
  api.operatorHistory.mockResolvedValue({
    ...history,
    membership: "missing",
    selectedId: null,
    items: [latest],
  });
  const expired = await openOccurrence(api, target, "", signal);
  expect(expired.event).toBeNull();
  expect(expired.history.latestId).toBe("e2");
  expect(api.getIssueEvent).toHaveBeenCalledTimes(1);
});

it("checks the group and rejects mismatched payloads after a bounded re-read", async () => {
  const api = {
    getOperatorIssue: vi
      .fn<OperatorApi["getOperatorIssue"]>()
      .mockResolvedValue(group),
    operatorHistory: vi
      .fn<OperatorApi["operatorHistory"]>()
      .mockResolvedValue(history),
    getIssueEvent: vi
      .fn<OperatorApi["getIssueEvent"]>()
      .mockResolvedValue({ ...event, release: "v2" }),
  };
  await expect(openOccurrence(api, target, "", signal)).rejects.toThrow(
    /changed or could not be verified/iu,
  );
  expect(api.getIssueEvent).toHaveBeenCalledTimes(2);
  await expect(
    openOccurrence(api, { ...target, project: "B" }, "", signal),
  ).rejects.toThrow(/project/iu);
});

it("constructs links on the private operator origin without a session", () => {
  const url = webLink(origin, target);
  expect(url.origin).toBe(origin.origin);
  expect([...url.searchParams]).toEqual([
    ["project", "A"],
    ["issue", "41"],
    ["event", "e1"],
  ]);
  expect(() => webLink(new URL("https://localhost"), target)).toThrow();
});

it("accepts only the approved public console origin for external links", () => {
  const consoleUrl = "https://sentrybox.intexuraos.cloud";
  expect(webLink(new URL(consoleUrl), target).origin).toBe(consoleUrl);
  for (const other of [
    consoleUrl + ".example.org",
    consoleUrl + ":8443",
    consoleUrl + "/extra",
    "https://errors.intexuraos.cloud",
    "http://sentrybox.intexuraos.cloud",
    "https://user@sentrybox.intexuraos.cloud",
  ]) {
    expect(() => webLink(new URL(other), target)).toThrow();
  }
});
