// @vitest-environment jsdom
import { fireEvent, render, screen } from "@testing-library/react";
import { expect, it, vi } from "vitest";
import { Updates } from "./updates.js";
const offer = {
  version: "0.1.1",
  versionCode: 2,
  size: 4096,
  sha256: "a".repeat(64),
  url: "https://github.com/pbuchman/sentrybox/releases/download/v0.1.1/SentryBox-0.1.1-android.apk",
};
it("check does not download and download does not open the installer", async () => {
  const checkUpdate = vi.fn(async () => ({
    currentVersion: "0.1.0",
    candidate: offer,
    configured: true,
  }));
  const downloadUpdate = vi.fn(async () => {}),
    installUpdate = vi.fn(async () => ({ permissionNeeded: false }));
  render(
    <Updates
      native={{
        checkUpdate,
        downloadUpdate,
        installUpdate,
        cancelUpdate: vi.fn(),
        addListener: () => ({ remove: async () => {} }),
      }}
    />,
  );
  expect(await screen.findByText(/0\.1\.1 available/u)).toBeTruthy();
  expect(downloadUpdate).not.toHaveBeenCalled();
  expect(installUpdate).not.toHaveBeenCalled();
  fireEvent.click(screen.getByRole("button", { name: "Download update" }));
  const install = await screen.findByRole("button", {
    name: "Install verified update",
  });
  expect(downloadUpdate).toHaveBeenCalledTimes(1);
  expect(installUpdate).not.toHaveBeenCalled();
  fireEvent.click(install);
  expect(installUpdate).toHaveBeenCalledTimes(1);
});
