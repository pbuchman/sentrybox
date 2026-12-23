// @vitest-environment jsdom
import { act, cleanup, renderHook } from "@testing-library/react";
import { afterEach, expect, it, vi } from "vitest";
import { emptyLibrary, type Library, type LibraryPort } from "./library.js";
import { useOperatorLibrary } from "./use-library.js";

afterEach(cleanup);

it("reading_tracks_current_request_only", async () => {
  const first = Promise.withResolvers<Library>();
  const second = Promise.withResolvers<Library>();
  const loadLibrary = vi
    .fn<LibraryPort["loadLibrary"]>()
    .mockReturnValueOnce(first.promise)
    .mockReturnValueOnce(second.promise)
    .mockResolvedValue(emptyLibrary);
  const port = { loadLibrary, saveLibrary: vi.fn() };
  const { result } = renderHook(() => useOperatorLibrary(port));
  expect(result.current.reading).toBe(true);
  act(() => {
    void result.current.refresh();
  });
  expect(loadLibrary.mock.calls[0]?.[0]?.aborted).toBe(true);
  await act(async () => first.resolve(emptyLibrary));
  expect(result.current.reading).toBe(true);
  expect(result.current.ready).toBe(false);
  await act(async () => second.reject(new Error("Unavailable")));
  expect(result.current.reading).toBe(false);
  expect(result.current.problem).toContain("Views and favourites");
  await act(async () => result.current.refresh());
  expect(result.current.reading).toBe(false);
  expect(result.current.ready).toBe(true);
  expect(result.current.problem).toBe("");
});

it("clears a cancelled read during a write and keeps the failed draft", async () => {
  const reading = Promise.withResolvers<Library>();
  const writing = Promise.withResolvers<Library>();
  const loadLibrary = vi
    .fn<LibraryPort["loadLibrary"]>()
    .mockResolvedValueOnce(emptyLibrary)
    .mockReturnValueOnce(reading.promise);
  const saved = { ...emptyLibrary, revision: 1, favourites: ["A"] };
  const saveLibrary = vi
    .fn<LibraryPort["saveLibrary"]>()
    .mockReturnValueOnce(writing.promise)
    .mockResolvedValueOnce(saved);
  const port = { loadLibrary, saveLibrary };
  const { result } = renderHook(() => useOperatorLibrary(port));
  await act(async () => {});
  act(() => {
    void result.current.refresh();
  });
  expect(result.current.reading).toBe(true);
  act(() => {
    result.current.edit({ favourites: ["A"] });
  });
  expect(loadLibrary.mock.calls[1]?.[0]?.aborted).toBe(true);
  expect(result.current.reading).toBe(false);
  expect(result.current.busy).toBe(true);
  await act(async () => writing.reject(new Error("Unavailable")));
  await act(async () =>
    reading.resolve({ ...emptyLibrary, favourites: ["B"] }),
  );
  expect(result.current.draft?.patch.favourites).toEqual(["A"]);
  expect(result.current.library.favourites).toEqual([]);
  await act(async () => result.current.retry());
  expect(result.current.draft).toBeNull();
  expect(result.current.library).toEqual(saved);
});
