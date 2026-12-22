// @vitest-environment jsdom
import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { expect, test, vi } from "vitest";
import { MobileStart } from "./start.js";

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
