import { it, expect } from "vitest";
import {
  resolveScope,
  canAct,
  scopeParams,
  scopeIncludes,
  withAvailability,
} from "./project-scope.js";
const a = { slug: "a", id: "1", name: "Alpha", enabled: true };
const b = { slug: "b", id: "2", name: "Beta", enabled: true };
const c = { slug: "c", id: "3", name: "Disabled", enabled: false };
const items = [a, b, c];
const scope = (q: string) => resolveScope(new URLSearchParams(q), items, null);
it.each([1, 6])("T06 opens all %i active projects on first visit", (count) => {
  const projects = Array.from({ length: count }, (_, i) => ({
    ...a,
    id: String(i),
    slug: "p" + String(i),
  }));
  expect(resolveScope(new URLSearchParams(), projects, null).scope).toEqual({
    kind: "all",
  });
});
it("T06 respects explicit links and only restores active selections", () => {
  const bare = new URLSearchParams();
  for (const catalog of [[], [c]])
    expect(resolveScope(bare, catalog, null).scope).toBeNull();
  for (const slug of ["c", "missing"]) {
    expect(resolveScope(bare, items, { kind: "single", slug }).scope).toEqual({
      kind: "all",
    });
    expect(
      resolveScope(bare, items, { kind: "set", slugs: ["a", slug] }).scope,
    ).toEqual({ kind: "all" });
  }
  expect(
    resolveScope(new URLSearchParams("level=error"), items, {
      kind: "single",
      slug: "a",
    }).scope,
  ).toEqual({ kind: "all" });
  expect(
    resolveScope(bare, items, { kind: "single", slug: "b" }).owner,
  ).toEqual(b);
  expect(
    resolveScope(new URLSearchParams("issue=41"), [a], {
      kind: "single",
      slug: "a",
    }).owner,
  ).toBeNull();
  expect(
    resolveScope(new URLSearchParams("project=a"), items, {
      kind: "single",
      slug: "b",
    }).owner,
  ).toEqual(a);
});
it.each([
  "project=a&project=b",
  "project=a&project=a",
  "project=missing&project=a",
  "project=c",
  "project=unknown",
  "scope=all",
  "scope=set&project=a&project=b",
  "scope=all&project=a",
  "scope=set&project=a",
  "scope=set&project=a&project=a",
  "scope=set&project=a&project=missing",
  "scope=single&project=a",
  "scope=all&scope=all",
  "issue=41",
])("does not authorize %s", (q) => {
  expect(canAct(scope(q), a, true, false)).toBe(false);
  expect(scope(q).owner).toBeNull();
});
it("preserves the first valid legacy entry for inspection and requires reselect", () => {
  const state = scope("project=missing&project=b&project=a");
  expect(state.scope).toEqual({ kind: "single", slug: "b" });
  expect(state.reason).toMatch(/reselect/i);
  expect(scopeIncludes(state, b)).toBe(true);
  expect(scopeIncludes(state, a)).toBe(false);
});
it("round-trips ordered sets, checks membership and rejects invalid set sizes", () => {
  const set = scope("scope=set&project=b&project=a");
  expect(scopeParams(set.scope!).toString()).toBe(
    "scope=set&project=b&project=a",
  );
  expect(scopeIncludes(set, b)).toBe(true);
  expect(scopeIncludes(set, c)).toBe(false);
  expect(scopeIncludes(scope("scope=all"), c)).toBe(true);
  const many = Array.from({ length: 21 }, (_, i) => ({
    ...a,
    slug: "test" + String(i),
    id: String(i + 1),
  }));
  const params = new URLSearchParams("scope=set");
  for (const item of many) params.append("project", item.slug);
  expect(resolveScope(params, many, null).scope).toBeNull();
});
it("requires fresh availability, matching slug and numeric identity, settled reads and write mode", () => {
  const state = scope("project=a");
  expect(canAct(state, a, true, false)).toBe(true);
  for (const changed of [b, { ...a, id: "3" }, { ...a, slug: "other" }])
    expect(canAct(state, changed, true, false)).toBe(false);
  expect(canAct(state, a, false, false)).toBe(false);
  expect(canAct(state, a, true, true)).toBe(false);
  expect(canAct(withAvailability(state, true), a, true, false)).toBe(false);
  expect(
    canAct(
      resolveScope(new URLSearchParams("project=a"), null, null),
      a,
      true,
      false,
    ),
  ).toBe(false);
});
