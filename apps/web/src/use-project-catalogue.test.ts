import { act, cleanup, renderHook } from "@testing-library/react";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { createFixtureApi } from "./api/fixture-api.js";
import type { ProjectCatalogue } from "./api/project-contract.js";
import { useProjectCatalogue } from "./use-project-catalogue.js";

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
