import { afterEach, it, expect, vi } from "vitest";
import {
  readPreferences,
  savePreferences,
  clearPreferences,
} from "./preferences.js";
afterEach(() => {
  vi.restoreAllMocks();
  localStorage.clear();
});
it("keeps choices separate per browser data source", () => {
  const defaults = readPreferences("live");
  expect(defaults).toMatchObject({
    theme: "system",
    shortcuts: true,
    refresh: 30,
    lastScope: null,
    archive: [],
    views: [],
  });
  expect(
    savePreferences("fixture", { ...defaults, theme: "dark", expanded: false }),
  ).toBe(true);
  expect(readPreferences("live")).toEqual(defaults);
  expect(readPreferences("fixture")).toMatchObject({
    theme: "dark",
    expanded: false,
  });
  expect(clearPreferences("fixture")).toBe(true);
  expect(readPreferences("fixture")).toEqual(defaults);
});
it("ignores corrupt settings and rejects data outside the allowlist", () => {
  const prefs = readPreferences("live");
  savePreferences("live", prefs);
  const key = localStorage.key(0)!;
  for (const bad of [
    "{",
    JSON.stringify({ ...prefs, v: 2 }),
    JSON.stringify({ ...prefs, refresh: 1 }),
    JSON.stringify({ ...prefs, theme: "dark", selections: [1] }),
  ]) {
    localStorage.setItem(key, bad);
    expect(readPreferences("live")).toEqual(prefs);
  }
  for (const bad of [
    { payload: "sample" },
    { lastScope: "project=a&query=private" },
    {
      views: [
        { name: "case", params: "project=a&query=test", includeText: false },
      ],
    },
    { views: [{ name: "case", params: "event=x", includeText: true }] },
  ]) {
    expect(savePreferences("live", { ...prefs, ...bad })).toBe(false);
  }
});
it("reports every failed persistence operation and still loads safe defaults", () => {
  const prefs = readPreferences("live");
  const blocked = () => {
    throw Error("unavailable");
  };
  vi.spyOn(Storage.prototype, "setItem").mockImplementation(blocked);
  vi.spyOn(Storage.prototype, "getItem").mockImplementation(blocked);
  vi.spyOn(Storage.prototype, "removeItem").mockImplementation(blocked);
  expect(readPreferences("live")).toEqual(prefs);
  expect(savePreferences("live", prefs)).toBe(false);
  expect(clearPreferences("live")).toBe(false);
});
