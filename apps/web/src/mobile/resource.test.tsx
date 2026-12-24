// @vitest-environment jsdom
import { act, renderHook } from "@testing-library/react";
import { expect, it, vi } from "vitest";
import { useMobileResource } from "./resource.js";

it("replaces an in-flight poll with a new read after a shared change", async () => {
  const poll = Promise.withResolvers<string>();
  const load = vi
    .fn<(signal: AbortSignal) => Promise<string>>()
    .mockReturnValueOnce(poll.promise)
    .mockResolvedValue("queued");
  const { result, unmount } = renderHook(() => useMobileResource("41", load));
  try {
    await act(async () => result.current.refreshAfterChange());
    expect(load.mock.calls[0]![0].aborted).toBe(true);
    await act(async () => poll.resolve("old"));
    expect(result.current.value).toBe("queued");
  } finally {
    unmount();
  }
});

it("runs one active read, pauses in background and does not publish an aborted read", async () => {
  vi.useFakeTimers();
  let visibility: "visible" | "hidden" = "visible";
  const readVisibility = vi
    .spyOn(document, "visibilityState", "get")
    .mockImplementation(() => visibility);
  let finish: (value: string) => void = () => {};
  const load = vi
    .fn<() => Promise<string>>()
    .mockImplementationOnce(
      () =>
        new Promise((resolve) => {
          finish = resolve;
        }),
    )
    .mockResolvedValue("fresh");
  const { result, unmount } = renderHook(() => useMobileResource("A+B", load));
  try {
    expect(load).toHaveBeenCalledTimes(1);
    await act(async () => {
      await vi.advanceTimersByTimeAsync(30_000);
    });
    expect(load).toHaveBeenCalledTimes(1);
    visibility = "hidden";
    await act(async () => {
      document.dispatchEvent(new Event("visibilitychange"));
      finish("old");
      await vi.advanceTimersByTimeAsync(30_000);
    });
    expect(load).toHaveBeenCalledTimes(1);
    expect(result.current.value).toBeNull();
    visibility = "visible";
    await act(async () => {
      document.dispatchEvent(new Event("visibilitychange"));
    });
    expect(load).toHaveBeenCalledTimes(2);
    expect(result.current.value).toBe("fresh");
  } finally {
    unmount();
    readVisibility.mockRestore();
    vi.useRealTimers();
  }
});
