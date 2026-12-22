// @vitest-environment jsdom
import {
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
} from "@testing-library/react";
import { afterEach, expect, test, vi } from "vitest";
import { MobileStart } from "./start.js";
afterEach(cleanup);

test("offline_boot", async () => {
  const probe = vi
    .fn<() => Promise<void>>()
    .mockRejectedValueOnce(new Error("Offline"))
    .mockResolvedValueOnce(undefined);
  render(<MobileStart probe={probe} />);
  const retry = await screen.findByRole<HTMLButtonElement>("button", {
    name: "Retry",
  });
  expect(retry.disabled).toBe(false);
  expect(screen.queryByText(/demo/iu)).toBeNull();
  fireEvent.click(retry);
  await waitFor(() => expect(probe).toHaveBeenCalledTimes(2));
  expect(await screen.findByText("Server is reachable.")).toBeTruthy();
});

test("network recovery during a slow startup retries the failed check once", async () => {
  let fail!: () => void;
  const probe = vi
    .fn<() => Promise<void>>()
    .mockImplementationOnce(
      () =>
        new Promise((_, reject) => {
          fail = () => reject(new Error("network"));
        }),
    )
    .mockResolvedValue(undefined);
  render(<MobileStart probe={probe} />);
  fireEvent(window, new Event("online"));
  expect(probe).toHaveBeenCalledTimes(1);
  fail();
  expect(await screen.findByText("Server is reachable.")).toBeTruthy();
  expect(probe).toHaveBeenCalledTimes(2);
});
