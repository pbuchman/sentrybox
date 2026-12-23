import { act, cleanup, renderHook } from "@testing-library/react";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { createFixtureApi } from "./api/fixture-api.js";
import type { ProjectCatalogue } from "./api/project-contract.js";
import {
  allProjectCount,
  useProjectCatalogue,
  useProjectCounts,
} from "./use-project-catalogue.js";

const original = { id: "1", slug: "original", name: "Original", enabled: true };
const newEntry = { id: "2", slug: "new", name: "New", enabled: true };
const oldValue = { items: [original], canCreate: true };
const newValue = { items: [newEntry, original], canCreate: true };
let visible = true;

beforeEach(() => {
  vi.useFakeTimers();
  visible = true;
  vi.spyOn(document, "visibilityState", "get").mockImplementation(() =>
    visible ? "visible" : "hidden",
  );
});
afterEach(() => {
  cleanup();
  vi.useRealTimers();
  vi.restoreAllMocks();
});

it("merges a successful create and drops an older in-flight response", async () => {
  const pending = Promise.withResolvers<ProjectCatalogue>();
  const listProjects = vi
    .fn<(_: AbortSignal) => Promise<ProjectCatalogue>>()
    .mockResolvedValueOnce(oldValue)
    .mockReturnValueOnce(pending.promise)
    .mockResolvedValueOnce(newValue);
  const variant = { ...api, listProjects };
  const { result } = renderHook(() => useProjectCatalogue(variant));
  async function advance(ms: number) {
    await act(async () => {
      await vi.advanceTimersByTimeAsync(ms);
    });
  }
  await advance(0);
  expect(result.current.items).toEqual([original]);
  await advance(1_000);
  expect(listProjects).toHaveBeenCalledTimes(2);
  act(() => result.current.mergeCreated(newEntry));
  expect(result.current.items).toEqual([newEntry, original]);
  await advance(600);
  expect(listProjects).toHaveBeenCalledTimes(2);
  await act(async () => {
    pending.resolve(oldValue);
    await pending.promise;
  });
  expect(result.current.items).toEqual([newEntry, original]);
  await advance(1);
  expect(listProjects).toHaveBeenCalledTimes(3);
});

it("keeps last reads on errors, backs off, resumes on visibility and cancels unmount", async () => {
  const listProjects = vi
    .fn<(_: AbortSignal) => Promise<ProjectCatalogue>>()
    .mockResolvedValueOnce(oldValue)
    .mockRejectedValueOnce(new Error("unavailable"))
    .mockResolvedValueOnce(newValue)
    .mockImplementation(
      (signal) =>
        new Promise((_resolve, reject) => {
          signal.addEventListener("abort", () => reject(new Error("aborted")), {
            once: true,
          });
        }),
    );
  const variant = { ...api, listProjects };
  const { result, unmount } = renderHook(() => useProjectCatalogue(variant));
  await act(async () => {
    await vi.advanceTimersByTimeAsync(1_000);
  });
  expect(result.current.unavailable).toBe(true);
  expect(result.current.enabled).toBe(false);
  expect(result.current.items).toEqual([original]);
  await act(async () => {
    await vi.advanceTimersByTimeAsync(1_000);
  });
  expect(listProjects).toHaveBeenCalledTimes(2);
  visible = false;
  act(() => document.dispatchEvent(new Event("visibilitychange")));
  await act(async () => {
    await vi.advanceTimersByTimeAsync(10_000);
  });
  expect(listProjects).toHaveBeenCalledTimes(2);
  visible = true;
  await act(async () => {
    document.dispatchEvent(new Event("visibilitychange"));
  });
  expect(result.current.items).toEqual([newEntry, original]);
  expect(result.current.enabled).toBe(true);
  await act(async () => {
    await vi.advanceTimersByTimeAsync(1_000);
  });
  const currentSignal = listProjects.mock.calls[3]?.[0];
  expect(currentSignal?.aborted).toBe(false);
  unmount();
  expect(currentSignal?.aborted).toBe(true);
});

const api = createFixtureApi();

it("T08.1 sums all retained counts once per catalogue slug and rejects gaps", () => {
  const dev = { ...original, slug: "shop-dev" };
  const prod = { ...newEntry, slug: "shop-prod", enabled: false };
  const projects = [dev, prod, dev];
  const counts = { "shop-dev": 1, "shop-prod": 2, obsolete: 15 };
  expect(allProjectCount(projects, counts)).toBe(3);
  expect(allProjectCount(projects, { "shop-dev": 0, "shop-prod": 0 })).toBe(0);
  expect(allProjectCount(projects, { "shop-prod": 2 })).toBeUndefined();
  expect(allProjectCount(projects, null)).toBeUndefined();
  expect(allProjectCount(projects, undefined)).toBeUndefined();
  expect(allProjectCount([], counts)).toBeUndefined();
  expect(
    allProjectCount([{ ...dev, slug: "constructor" }], {}),
  ).toBeUndefined();
});

it("T08.2 shares one read per revision and ignores stale counts and errors", async () => {
  const first = Promise.withResolvers<Record<string, number>>();
  const next = Promise.withResolvers<Record<string, number>>();
  const projectCounts = vi
    .fn<typeof api.projectCounts>()
    .mockReturnValueOnce(first.promise)
    .mockReturnValueOnce(next.promise)
    .mockRejectedValueOnce(Error("offline"));
  const { result, rerender, unmount } = renderHook(
    (revision: number) => useProjectCounts(projectCounts, revision),
    { initialProps: 0 },
  );
  expect(result.current).toBeUndefined();
  rerender(0);
  expect(projectCounts).toHaveBeenCalledTimes(1);
  rerender(1);
  expect(projectCounts.mock.calls[0]![0].aborted).toBe(true);
  await act(async () => next.resolve({ "shop-dev": 1, "shop-prod": 2 }));
  expect(result.current).toEqual({ "shop-dev": 1, "shop-prod": 2 });
  await act(async () => first.resolve({ "shop-dev": 999 }));
  expect(result.current).toEqual({ "shop-dev": 1, "shop-prod": 2 });
  rerender(2);
  expect(result.current).toBeUndefined();
  await act(async () => vi.advanceTimersByTimeAsync(0));
  expect(result.current).toBeNull();
  unmount();
  expect(projectCounts.mock.calls[2]![0].aborted).toBe(true);
});

it("T08.2 ignores equal catalogue polls and reads again when membership changes", async () => {
  const listProjects = vi
    .fn<typeof api.listProjects>()
    .mockResolvedValueOnce(oldValue)
    .mockResolvedValueOnce(structuredClone(oldValue))
    .mockResolvedValueOnce(newValue)
    .mockResolvedValueOnce({ ...newValue, items: [] });
  const countsFor = vi
    .fn<typeof api.projectCounts>()
    .mockResolvedValueOnce({ original: 3 })
    .mockResolvedValueOnce({ original: 1, new: 1 });
  const variant = { ...api, listProjects };
  const { result } = renderHook(() => {
    const catalogue = useProjectCatalogue(variant);
    return useProjectCounts(countsFor, 0, catalogue.items);
  });
  expect(countsFor).not.toHaveBeenCalled();
  await act(async () => vi.advanceTimersByTimeAsync(0));
  expect(result.current).toEqual({ original: 3 });
  await act(async () => vi.advanceTimersByTimeAsync(1000));
  expect(listProjects).toHaveBeenCalledTimes(2);
  expect(countsFor).toHaveBeenCalledTimes(1);
  await act(async () => vi.advanceTimersByTimeAsync(1000));
  expect(result.current).toEqual({ original: 1, new: 1 });
  expect(countsFor).toHaveBeenCalledTimes(2);
  await act(async () => vi.advanceTimersByTimeAsync(1000));
  expect(result.current).toBeUndefined();
  expect(countsFor).toHaveBeenCalledTimes(2);
});

it("reading_tracks_current_request_only", async () => {
  const first = Promise.withResolvers<ProjectCatalogue>();
  const second = Promise.withResolvers<ProjectCatalogue>();
  const initialApi = { ...api, listProjects: vi.fn(() => first.promise) };
  const nextApi = { ...api, listProjects: vi.fn(() => second.promise) };
  const { result, rerender } = renderHook(
    (source) => useProjectCatalogue(source, 0),
    { initialProps: initialApi },
  );
  expect(result.current.reading).toBe(true);
  rerender(nextApi);
  expect(initialApi.listProjects.mock.calls).toHaveLength(1);
  await act(async () => first.resolve(oldValue));
  expect(result.current.reading).toBe(true);
  await act(async () => second.reject(new Error("Unavailable")));
  expect(result.current.reading).toBe(false);
  expect(result.current.unavailable).toBe(true);
});
