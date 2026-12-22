// @vitest-environment jsdom
import { act, renderHook } from "@testing-library/react";
import { expect, it, vi } from "vitest";
import { useMobileResource } from "./resource.js";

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
