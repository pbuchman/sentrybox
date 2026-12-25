import {
  cleanup,
  render,
  screen,
  fireEvent,
  within,
} from "@testing-library/react";
import { userEvent } from "@testing-library/user-event";
import { afterEach, expect, it } from "vitest";
import { PatternsExample } from "./examples.js";

afterEach(cleanup);

it("labels controls and connects inline validation to the invalid field", async () => {
  const user = userEvent.setup();
  render(<PatternsExample />);
  const invalid = screen.getByRole("textbox", {
    name: "End time",
    description: /between 00:00/,
  });
  expect(invalid.getAttribute("aria-invalid")).toBe("true");
  await user.click(screen.getByText("Notify on regressions"));
  expect(
    screen.getByRole<HTMLInputElement>("switch", {
      name: "Notify on regressions",
    }).checked,
  ).toBe(false);
  await user.click(screen.getByText("Include hidden issues"));
  expect(screen.getByRole<HTMLInputElement>("checkbox").checked).toBe(true);
});

it("uses native arrow navigation and shares the selected status with the sheet", async () => {
  const user = userEvent.setup();
  render(<PatternsExample />);
  screen.getByRole("radio", { name: "Open" }).focus();
  await user.keyboard("{ArrowRight}");
  expect(
    screen.getByRole<HTMLInputElement>("radio", { name: "Resolved" }).checked,
  ).toBe(true);
  const trigger = screen.getByRole("button", { name: "Filters" });
  await user.click(trigger);
  const sheet = screen.getByRole("dialog", { name: "Filters" });
  expect(
    within(sheet).getByRole<HTMLInputElement>("radio", { name: "Resolved" })
      .checked,
  ).toBe(true);
  fireEvent(sheet, new Event("cancel", { cancelable: true }));
  expect(screen.queryByRole("dialog")).toBeNull();
  expect(document.activeElement).toBe(trigger);
});

it("dismisses a disclosure without running its action and returns focus", async () => {
  const user = userEvent.setup();
  render(<PatternsExample />);
  const summary = screen.getByText("View options");
  await user.click(summary);
  const action = screen.getByText("Open view");
  action.focus();
  await user.keyboard("{Escape}");
  expect(document.activeElement).toBe(summary);
  expect(summary.closest("details")?.open).toBe(false);
  expect(screen.queryByText("View opened.")).toBeNull();
  await user.click(summary);
  await user.click(action);
  expect(screen.getByText("View opened.").getAttribute("role")).toBe("status");
  expect(summary.closest("details")?.open).toBe(false);
});

it("dismisses a hovered tooltip even when the keyboard focus is elsewhere", async () => {
  const user = userEvent.setup();
  render(<PatternsExample />);
  const control = screen.getByRole("button", { name: "Refresh" });
  await user.hover(control);
  expect(screen.getByRole("tooltip").textContent).toBe(
    "Refreshes this view only.",
  );
  await user.keyboard("{Escape}");
  expect(screen.queryByRole("tooltip")).toBeNull();
  expect(screen.queryByText("View refreshed.")).toBeNull();
});
