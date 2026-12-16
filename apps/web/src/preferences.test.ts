import { act, cleanup, renderHook } from "@testing-library/react";
import { afterEach, it, expect, vi } from "vitest";
import { createFixtureApi } from "./api/fixture-api.js";
import { archiveKey } from "./local-archive.js";
import {
  readPreferences,
  preferenceKey,
  usePreferenceState,
  savePreferences,
  clearPreferences,
} from "./preferences.js";
afterEach(() => {
  cleanup();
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
const shared = {
  archive: ["intexuraos#41@2026-07-29T08:00:01.000Z/1"],
  views: [
    {
      name: "Sample",
      params: "project=intexuraos&query=synthetic",
      includeText: true,
    },
  ],
};

it("merges unrelated writes before the next storage event is delivered", () => {
  const first = renderHook(() => usePreferenceState("fixture"));
  const second = renderHook(() => usePreferenceState("fixture"));
  act(() => {
    expect(first.result.current.change(shared)).toBe(true);
  });
  act(() => {
    expect(second.result.current.change({ theme: "dark" })).toBe(true);
  });
  expect(readPreferences("fixture")).toMatchObject({
    ...shared,
    theme: "dark",
  });
  expect(second.result.current.prefs).toMatchObject(shared);
  act(() => {
    expect(first.result.current.change({ views: [] })).toBe(true);
  });
  act(() => {
    expect(second.result.current.change({ refresh: 60 })).toBe(true);
  });
  expect(readPreferences("fixture")).toMatchObject({
    ...shared,
    theme: "dark",
    views: [],
    refresh: 60,
  });
});
it("never restores a cleared view or marker from a stale tab", () => {
  const first = renderHook(() => usePreferenceState("fixture"));
  act(() => {
    first.result.current.change(shared);
  });
  const second = renderHook(() => usePreferenceState("fixture"));
  act(() => {
    expect(first.result.current.clear()).toBe(true);
  });
  act(() => {
    expect(second.result.current.change({ refresh: 60 })).toBe(true);
  });
  expect(readPreferences("fixture")).toEqual({
    ...readPreferences("live"),
    refresh: 60,
  });
});
it("reloads the latest source on storage events and discards queued old values", () => {
  const fixture = renderHook(() => usePreferenceState("fixture"));
  const live = renderHook(() => usePreferenceState("live"));
  const defaults = readPreferences("fixture");
  function announce(key: string | null, storageArea = localStorage) {
    act(() => {
      window.dispatchEvent(
        new StorageEvent("storage", {
          key,
          storageArea,
          newValue: JSON.stringify({ ...defaults, theme: "dark", ...shared }),
        }),
      );
    });
  }
  savePreferences("fixture", { ...defaults, theme: "light", ...shared });
  announce(preferenceKey("live"));
  announce(preferenceKey("fixture"), sessionStorage);
  expect(fixture.result.current.prefs).toEqual(defaults);
  announce(preferenceKey("fixture"));
  expect(fixture.result.current.prefs).toMatchObject({
    theme: "light",
    ...shared,
  });
  expect(live.result.current.prefs).toEqual(defaults);
  localStorage.clear();
  announce(null);
  announce(preferenceKey("fixture"));
  expect(fixture.result.current.prefs).toEqual(defaults);
  expect(live.result.current.prefs).toEqual(defaults);
});
it("avoids a blind write when storage cannot be read and keeps a display fallback", () => {
  const tab = renderHook(() => usePreferenceState("fixture"));
  savePreferences("fixture", { ...readPreferences("fixture"), ...shared });
  const get = vi.spyOn(Storage.prototype, "getItem").mockImplementation(() => {
    throw Error("unavailable");
  });
  act(() => {
    expect(tab.result.current.change({ theme: "dark" })).toBe(false);
  });
  expect(tab.result.current.failed).toBe(true);
  expect(tab.result.current.prefs.theme).toBe("dark");
  get.mockRestore();
  expect(readPreferences("fixture")).toMatchObject({
    theme: "system",
    ...shared,
  });
});
it("builds collection changes from the latest stored values even before synchronization", () => {
  const first = renderHook(() => usePreferenceState("live"));
  const second = renderHook(() => usePreferenceState("live"));
  act(() => {
    first.result.current.change(shared);
  });
  act(() => {
    second.result.current.change(({ views }) => ({
      views: [
        ...views,
        { name: "Also saved", params: "scope=all", includeText: false },
      ],
    }));
  });
  expect(readPreferences("live").views.map((v) => v.name)).toEqual([
    "Sample",
    "Also saved",
  ]);
  act(() => {
    first.result.current.clear();
  });
  const marker = "intexuraos#42@2026-07-29T08:00:01.000Z/1";
  act(() => {
    second.result.current.change(({ archive }) => ({
      archive: [...archive, marker],
    }));
  });
  expect(readPreferences("live")).toMatchObject({
    archive: [marker],
    views: [],
  });
  expect(readPreferences("fixture")).toMatchObject({ archive: [], views: [] });
});

function editArchive(archive: string[]) {
  const key = preferenceKey("live");
  const oldValue = localStorage.getItem(key);
  expect(savePreferences("live", { ...readPreferences("live"), archive })).toBe(
    true,
  );
  const newValue = localStorage.getItem(key);
  return () =>
    act(() => {
      window.dispatchEvent(
        new StorageEvent("storage", {
          key,
          oldValue,
          newValue,
          storageArea: localStorage,
        }),
      );
    });
}

for (const phase of ["queue read", "Resolve", "verification"]) {
  it.each(["only addition", "only removal", "both", "addition first"])(
    phase + " keeps a replaced marker with %s and expires a continuous one",
    async (delivery) => {
      const api = createFixtureApi();
      const row = await api.getIssue(41);
      const continuous = await api.getIssue(45);
      const marker = archiveKey(row);
      const other = archiveKey(continuous);
      const resolved = { ...row, status: "resolved" as const };
      const tab = renderHook(() => usePreferenceState("live"));
      const checking = phase === "verification";
      editArchive(checking ? [other] : [marker, other])();
      const gate = Promise.withResolvers<void>();
      const getIssue = vi.fn(async () => {
        await gate.promise;
        return checking ? resolved : row;
      });

      const start = () => {
        if (phase === "queue read") {
          const observe = tab.result.current.beginArchiveRead();
          return async () => {
            await gate.promise;
            expect(
              observe([resolved, { ...continuous, status: "resolved" }]),
            ).toBe(true);
          };
        }
        const confirm = tab.result.current.beginResolve(
          { getIssue },
          new AbortController().signal,
        );
        return async () => {
          expect(await confirm([row, continuous])).toBeNull();
        };
      };
      const finish = start();
      // In this case the disputed read itself is already in flight.
      if (checking) editArchive([marker, other])();
      const pending = checking ? finish() : null;
      if (checking) expect(getIssue).toHaveBeenCalledTimes(1);

      const remove = editArchive([other]);
      const add = editArchive([marker, other]);
      if (delivery === "both" || delivery === "only removal") remove();
      if (delivery !== "only removal") add();
      if (delivery === "addition first") remove();

      await act(async () => {
        gate.resolve();
        await (pending ?? finish());
      });
      expect(readPreferences("live").archive).toEqual([marker]);
      expect(getIssue).toHaveBeenCalledTimes(phase === "queue read" ? 0 : 1);
      // A delayed notification must not publish its historical value.
      if (delivery === "only addition") remove();
      if (delivery === "only removal") add();
      expect(tab.result.current.prefs.archive).toEqual([marker]);
    },
  );
}
