// @vitest-environment jsdom
import {
  act,
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
} from "@testing-library/react";
import { afterEach, expect, it, vi } from "vitest";
import { usePreviewUpdates } from "./updates.js";
const offer = { version: "0.1.6", versionCode: 7, size: 2_097_152 };
function bridge() {
  return {
    checkUpdate: vi.fn(async () => ({
      currentVersion: "0.1.5",
      candidate: offer,
      configured: true,
    })),
    downloadUpdate: vi.fn(async () => {}),
    cancelUpdate: vi.fn(async () => {}),
    installUpdate: vi.fn(async () => ({ permissionNeeded: false })),
    addListener: () => ({ remove: async () => {} }),
  };
}
function UI({
  native,
  settings = false,
}: {
  native: ReturnType<typeof bridge>;
  settings?: boolean;
}) {
  const ui = usePreviewUpdates(native);
  return settings ? ui.settings : ui.banner;
}
afterEach(() => {
  cleanup();
  vi.useRealTimers();
});
it("checks without downloading, opens Android after a single action and handles permission", async () => {
  const native = bridge();
  native.installUpdate.mockResolvedValueOnce({ permissionNeeded: true });
  render(<UI native={native} />);
  const start = await screen.findByText("Download and install");
  expect(screen.getByText("2.0 MB")).toBeTruthy();
  expect(native.checkUpdate).toHaveBeenCalledWith({ manual: false });
  expect(native.downloadUpdate).not.toHaveBeenCalled();
  fireEvent.click(start);
  expect(await screen.findByText(/Allow installs/)).toBeTruthy();
  expect(native.installUpdate).toHaveBeenCalledTimes(1);
  fireEvent.click(screen.getByText("Install"));
  expect(native.downloadUpdate).toHaveBeenCalledTimes(1);
  expect(native.installUpdate).toHaveBeenCalledTimes(2);
  await waitFor(() => expect(screen.queryByText(/Allow installs/)).toBeNull());
});
it("preserves the offer in settings after dismissal and supports manual checking", async () => {
  const native = bridge();
  const ui = render(<UI native={native} />);
  fireEvent.click(await screen.findByText("Later"));
  expect(screen.queryByText("Download and install")).toBeNull();
  ui.rerender(<UI native={native} settings />);
  fireEvent.click(screen.getByText("Updates"));
  fireEvent.click(screen.getByText("Check for an update"));
  expect(native.checkUpdate).toHaveBeenLastCalledWith({ manual: true });
  expect(await screen.findByText("0.1.6 available")).toBeTruthy();
  expect(native.downloadUpdate).not.toHaveBeenCalled();
});
it("never starts installation after suspension or cancellation", async () => {
  for (const cancel of [true, false]) {
    const native = bridge();
    let complete!: () => void;
    native.downloadUpdate.mockImplementationOnce(
      () =>
        new Promise<void>((resolve) => {
          complete = resolve;
        }),
    );
    const ui = render(<UI native={native} />);
    fireEvent.click(await screen.findByText("Download and install"));
    if (cancel) fireEvent.click(screen.getByText(/Cancel download/));
    else ui.unmount();
    await act(async () => complete());
    expect(native.installUpdate).not.toHaveBeenCalled();
    if (cancel) expect(native.cancelUpdate).toHaveBeenCalledOnce();
    ui.unmount();
  }
});
it("rechecks every six hours and removes the timer on suspension", async () => {
  vi.useFakeTimers();
  const native = bridge();
  const ui = render(<UI native={native} />);
  await act(() => vi.advanceTimersByTimeAsync(21600000));
  expect(native.checkUpdate).toHaveBeenCalledTimes(2);
  ui.unmount();
  await act(() => vi.advanceTimersByTimeAsync(21600000));
  expect(native.checkUpdate).toHaveBeenCalledTimes(2);
});
