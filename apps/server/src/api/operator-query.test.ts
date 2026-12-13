import { describe, expect, it } from "vitest";
import { encodeNullableFacetQueryValue } from "./query.js";
import { parseOperatorQuery } from "./operator-query.js";
import {
  decodeOperatorCursor,
  encodeOperatorCursor,
} from "./operator-cursor.js";

const now = new Date("2026-07-30T12:00:00.000Z");
const from = "2026-07-29T11:00:00.000Z";
const project = "shop-api";
const parse = (p: unknown) => parseOperatorQuery(p, now);
describe("operator query", () => {
  it("binds a rolling window once and preserves one-sided predicates", () => {
    const q = parse({ project, window: "24h" });
    expect(q.filters.from).toBe("2026-07-29T12:00:00.000Z");
    expect(q.filters.to).toBe(q.asOf);
    expect(q.limit).toBe(50);
    expect(parse({ project, window: "15m", asOf: from }).filters.from).toBe(
      "2026-07-29T10:45:00.000Z",
    );
    expect(parse({ project, from })).toMatchObject({
      window: "legacy",
      filters: { from, to: null },
      chartFrom: from,
      chartTo: now.toISOString(),
    });
    expect(parse({ project, to: from })).toMatchObject({
      filters: { from: null, to: from },
      chartFrom: "2026-06-29T11:00:00.000Z",
      chartTo: from,
    });
    expect(parse({ project, from, to: from })).toMatchObject({
      window: "custom",
      chartFrom: from,
      chartTo: from,
    });
    expect(parse({ scope: "all" })).toMatchObject({
      chartFrom: "2026-06-30T12:00:00.000Z",
      filters: { from: null, to: null },
    });
  });
  it("keeps null, reserved values, quoted text and group filters distinct", () => {
    const query = 'TypeError: "missing" %_';
    const q = parse({
      scope: "set",
      project: ["b", "a"],
      service: ["~v1:n", encodeNullableFacetQueryValue("~v1:n")],
      issueId: "41",
      query,
    });
    expect(q.filters).toMatchObject({
      project: ["a", "b"],
      query,
      service: [null, "~v1:n"],
    });
    expect(q.issueId).toBe(41);
  });
  it.each([
    {},
    null,
    { project: ["a", "b"] },
    { scope: "set", project: ["a", "a"] },
    { scope: "set", project: "a" },
    { scope: "single", project },
    { scope: "all", project },
    { scope: "set", project: Array.from({ length: 21 }, (_, i) => "a" + i) },
    { project: "" },
    { project: "a b" },
    { project, status: ["unresolved", "resolved"] },
    { project, window: "legacy" },
    { project, window: "all", from },
    { project, window: "custom", from },
    { project, from: now.toISOString(), to: from },
    { project, sort: "bad" },
    { project, issueId: "0" },
    { project, limit: "101" },
    { project, asOf: "2026-02-30T00:00:00.000Z" },
    { project, query: "x".repeat(1025) },
    { project, query: ["x", "y"] },
    { project, level: 2 },
    { project, unexpected: "x" },
    { project, cursor: "x".repeat(2049) },
  ])("refuses an invalid or ambiguous request %#", (p) => {
    expect(() => parse(p)).toThrow(
      expect.objectContaining({ statusCode: 400, code: "invalid_request" }),
    );
  });
  it("rejects a cursor under any other scope, filter or effective evaluation", () => {
    const q = parse({ project, window: "24h" });
    const c = encodeOperatorCursor(q, [from, 41]);
    expect(decodeOperatorCursor(q, c)).toEqual([from, 41]);
    for (const changed of [
      { sort: "first-asc" },
      { asOf: from },
      { project: "b" },
      { issueId: "23" },
      { query: "other" },
      { window: "all" },
    ]) {
      expect(() =>
        decodeOperatorCursor(parse({ project, window: "24h", ...changed }), c),
      ).toThrow();
    }
    for (const invalid of [
      "",
      c + "=",
      c + "Z",
      "a".repeat(2049),
      Buffer.from("[]").toString("base64url"),
    ]) {
      expect(() => decodeOperatorCursor(q, invalid)).toThrow();
    }
    for (const tuple of [
      [1, from, 2],
      [from, 0],
      ["bad", 1],
      [from, 1.1],
      [from, Infinity],
    ])
      expect(() => encodeOperatorCursor(q, tuple)).toThrow();
  });
  it("preserves all ordering keys, including severity and count tie breakers", () => {
    for (const sort of ["severity-desc", "events-asc", "events-desc"]) {
      const q = parse({ project, sort });
      const tuple = [2, from, 41];
      expect(decodeOperatorCursor(q, encodeOperatorCursor(q, tuple))).toEqual(
        tuple,
      );
      expect(() => encodeOperatorCursor(q, [from, 41])).toThrow();
      expect(() => encodeOperatorCursor(q, [0, from, 41])).toThrow();
    }
  });
});
