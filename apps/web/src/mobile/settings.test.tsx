// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, expect, it, vi } from "vitest";
import { createScenario } from "../../test/mobile-ux/scenarios.js";
import { Settings } from "./settings.js";

afterEach(cleanup);

function settings() {
  const context = createScenario("S1", Date.UTC(2026, 11, 25));
  const signOut = vi.fn(async () => {});
  return {
    context: {
      ...context,
      signOut,
      profile: {
        ...context.profile,
        instanceHost: "monitor.example.invalid",
        versionName: "3.2.1",
        versionCode: 87,
      },
    },
    projects: [],
    theme: "system" as const,
    updates: <span>Update available: 4.0.0</span>,
    extra: null,
    saveTheme: vi.fn(),
    expandDot: false,
    openProjects: vi.fn(),
    openHidden: vi.fn(),
    scopeLabel: "6 projects",
    hiddenCount: 1,
  };
}

it("shows the connected host and installed APK independently of updates, and links to local controls", async () => {
  const props = settings();
  const ui = render(<Settings {...props} />);
  await screen.findByText("Unavailable");
  expect(screen.getByText("Connected")).toBeTruthy();
  expect(screen.getByText(/monitor\.example\.invalid/u)).toBeTruthy();
  expect(screen.getByText("v3.2.1 (87)")).toBeTruthy();
  expect(screen.getByText("Update available: 4.0.0")).toBeTruthy();
  const scope = screen.getByRole("button", {
    name: "Project scope 6 projects",
  });
  fireEvent.click(scope);
  expect(props.openProjects).toHaveBeenCalledExactlyOnceWith(scope);
  fireEvent.click(
    screen.getByRole("button", {
      name: "Hidden issues on this device 1 hidden issue",
    }),
  );
  expect(props.openHidden).toHaveBeenCalledTimes(1);
  fireEvent.click(screen.getByRole("button", { name: "Dark" }));
  expect(props.saveTheme).toHaveBeenCalledExactlyOnceWith("dark");
  ui.rerender(
    <Settings {...props} context={{ ...props.context, online: false }} />,
  );
  expect(screen.getByText("Offline")).toBeTruthy();
  expect(screen.queryByText("Connected")).toBeNull();
});

it("requires a separate confirmation to sign out everywhere", async () => {
  const props = settings();
  render(<Settings {...props} />);
  await screen.findByText("Unavailable");
  function click(name: string) {
    fireEvent.click(screen.getByRole("button", { name }));
  }
  click("Sign out everywhere");
  click("Cancel");
  expect(props.context.signOut).not.toHaveBeenCalled();
  click("Sign out");
  expect(props.context.signOut).toHaveBeenCalledExactlyOnceWith(false);
  click("Sign out everywhere");
  click("Confirm sign out everywhere");
  expect(props.context.signOut).toHaveBeenLastCalledWith(true);
});
