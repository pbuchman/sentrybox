import { it, expect } from "vitest";
import { createFixtureApi } from "./api/fixture-api.js";
import {
  consoleQuery,
  dateProblem,
  facetToken,
  operatorParams,
  parseSearch,
  viewParams,
} from "./issue-query.js";
function parsed(text: string) {
  const result = parseSearch(
    text,
    new URLSearchParams("project=intexuraos&status=unresolved&cursor=old"),
  );
  if (!result.ok) throw new Error(result.message);
  return result.params;
}
it("keeps literal slashes only in the generated console query, without decoding nested escapes", () => {
  const filters = new URLSearchParams({ query: "/a/b & %2F %252f %5C %0a" });
  expect(consoleQuery(filters)).toBe(
    "query=/a/b+%26+%252F+%25252f+%255C+%250a",
  );
  expect(operatorParams(filters).toString()).toBe(
    "query=%2Fa%2Fb+%26+%252F+%25252f+%255C+%250a",
  );
});
it("keeps ordinary text, punctuation and unknown fields literal", () => {
  for (const query of [
    "TypeError: Cannot read",
    "foo:bar prod 123",
    "webhook 50% _",
    "a:b:c",
  ]) {
    expect(parsed(query).get("query")).toBe(query);
  }
});
it("converts complete quoted tokens and distinguishes a literal null token", () => {
  const p = parsed(
    'is:all service:"worker a" service:worker-b release:unknown release:"~v1:n" environment:prod issue:41 Failure',
  );
  expect(p.getAll("service")).toEqual([
    facetToken("worker a"),
    facetToken("worker-b"),
  ]);
  expect(p.getAll("release")).toEqual(["~v1:n", facetToken("~v1:n")]);
  expect(p.get("query")).toBe("Failure");
  expect(p.get("issueId")).toBe("41");
  expect(operatorParams(p).has("status")).toBe(false);
  expect(parsed("is:open").get("status")).toBe("unresolved");
  expect(parsed("is:unresolved").get("status")).toBe("unresolved");
});
it.each([
  "level:debug",
  "is:open is:resolved",
  "is:bad",
  "issue:0",
  "issue:-1",
  "issue:1 issue:2",
  "service:",
  'release:"unfinished',
  "x".repeat(1025),
])("rejects an invalid search with an actionable explanation", (text) => {
  const result = parseSearch(text, new URLSearchParams());
  expect(result.ok).toBe(false);
  if (!result.ok) expect(result.message.length).toBeGreaterThan(8);
});
it("returns identical exact IDs for tokens and the panel", async () => {
  const api = createFixtureApi(),
    signal = new AbortController().signal;
  const typed = operatorParams(
    parsed("service:checkout-worker level:error TypeError"),
  );
  const visual = new URLSearchParams({
    project: "intexuraos",
    status: "unresolved",
    level: "error",
    service: facetToken("checkout-worker"),
    query: "TypeError",
  });
  for (const q of [typed, visual]) {
    const result = await api.operatorIssues(q, signal);
    expect(result.items.map((r) => r.id)).toEqual([45]);
  }
});
it("keeps one-sided legacy bounds and discards detail, local and paging keys", () => {
  const fixed = "2026-07-30T12:00:00.000Z";
  for (const key of ["from", "to"]) {
    const input = new URLSearchParams({
      project: "shop-api",
      status: "archived",
      [key]: fixed,
      cursor: "stale",
      event: "x",
      issue: "41",
      query: "text",
      asOf: "unused",
      selected: "1",
    });
    expect([...operatorParams(input)]).toEqual([
      ["project", "shop-api"],
      ["status", "unresolved"],
      [key, fixed],
      ["query", "text"],
    ]);
    expect(dateProblem(input)).toBeNull();
    expect(viewParams(input, false).get("query")).toBeNull();
    expect(viewParams(input, true).get("query")).toBe("text");
    expect([...viewParams(input, true).keys()].sort()).toEqual(
      [key, "project", "query", "status"].sort(),
    );
  }
});
it.each([
  "window=yesterday",
  "from=bad",
  "window=custom&from=2026-07-30T12:00:00.000Z",
  "from=2026-07-30T12:00:00.000Z&to=2025-07-30T12:00:00.000Z",
  "window=1h&to=2026-07-30T12:00:00.000Z",
])("refuses malformed dates or a backwards interval", (raw) => {
  expect(dateProblem(new URLSearchParams(raw))).toBeTruthy();
});
it.each([
  ["all", []],
  ["resolved", ["resolved"]],
  ["archived", ["unresolved"]],
  ["unresolved", ["unresolved"]],
] as const)("translates only a single status of %s", (status, expected) => {
  const params = new URLSearchParams({ status });
  expect(operatorParams(params).getAll("status")).toEqual(expected);
  params.append("status", "resolved");
  expect(operatorParams(params).getAll("status")).toEqual([status, "resolved"]);
});
