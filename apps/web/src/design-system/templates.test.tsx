import {
  cleanup,
  render,
  screen,
  within,
  fireEvent,
} from "@testing-library/react";
import { userEvent } from "@testing-library/user-event";
import { afterEach, expect, it, vi } from "vitest";
import { Action } from "./controls.js";
import { Checkbox } from "./patterns.js";
import { TemplateExamples } from "./template-examples.js";
import {
  CollectionScreen,
  ConfirmationDialog,
  DashboardMetric,
  DashboardScreen,
  FormScreen,
  SettingsSwitch,
} from "./templates.js";

afterEach(cleanup);

it("keeps a zero count and its time scope in reading order without creating a filter", () => {
  render(
    <DashboardScreen
      title="Overview"
      metrics={
        <>
          <DashboardMetric value={3} label="open · All time" />
          <DashboardMetric value={0} label="reopened · Last 24 hours" />
        </>
      }
    >
      <p>Recent issues</p>
    </DashboardScreen>,
  );
  const region = screen.getByRole("region", { name: "Overview" });
  expect(region.textContent).toContain(
    "3 open · All time0 reopened · Last 24 hours",
  );
  expect(within(region).queryByRole("button")).toBeNull();
});

it("labels each sample screen and presents its content once", async () => {
  const user = userEvent.setup();
  render(<TemplateExamples />);
  const selector = screen.getByRole("combobox", { name: "Screen template" });
  for (const [name, title] of [
    ["DashboardScreen", "Dashboard"],
    ["CollectionScreen", "Issues"],
    ["DetailScreen", "Payment declined"],
    ["SettingsScreen", "Settings"],
    ["FormScreen", "Save view"],
    ["DiagnosticScreen", "Stack trace"],
    ["AuthenticationScreen", "Sign in to SentryBox"],
  ] as const) {
    await user.selectOptions(selector, name);
    const screenRegion = screen.getByRole("region", { name: title });
    expect(
      within(screenRegion).getByRole("heading", { level: 1 }).textContent,
    ).toBe(title);
    expect(screen.getAllByRole("heading", { level: 1 })).toHaveLength(1);
  }
});

it("names a navigation button with the visible label and its current value", async () => {
  const user = userEvent.setup();
  render(<TemplateExamples />);
  await user.selectOptions(
    screen.getByRole("combobox", { name: "Screen template" }),
    "SettingsScreen",
  );
  await user.click(
    screen.getByRole("button", {
      name: "Account details Show or hide your instance name",
    }),
  );
  expect(screen.getByText("demo.example")).toBeTruthy();
});

it("preserves pull refresh and lets the shell supply the heading", () => {
  const pull = vi.fn();
  render(
    <CollectionScreen title={null} aria-label="Issues" onTouchEnd={pull} busy>
      <p role="status">Updating…</p>
    </CollectionScreen>,
  );
  const region = screen.getByRole("region", { name: "Issues", busy: true });
  expect(screen.queryByRole("heading")).toBeNull();
  fireEvent.touchEnd(region);
  expect(pull).toHaveBeenCalledOnce();
});

it("keeps a switch's name independent of its value and description", async () => {
  const user = userEvent.setup();
  const onChange = vi.fn();
  const props = {
    title: "Alerts",
    description: "When a resolved issue returns",
    onChange,
  };
  const { rerender } = render(<SettingsSwitch {...props} checked={false} />);
  await user.click(screen.getByText("Alerts"));
  expect(onChange).toHaveBeenCalledWith(true);
  rerender(<SettingsSwitch {...props} checked disabled />);
  const control = screen.getByRole("switch", {
    name: "Alerts",
    description: props.description,
    checked: true,
  });
  await user.click(control);
  expect(onChange).toHaveBeenCalledOnce();
});

it("binds trailing counts to the native checkbox label", async () => {
  const user = userEvent.setup();
  render(
    <Checkbox
      label={<strong>Checkout</strong>}
      trailing={<small>3 issues</small>}
    />,
  );
  await user.click(screen.getByText("3 issues"));
  expect(
    screen.getByRole<HTMLInputElement>("checkbox", {
      name: "Checkout 3 issues",
    }).checked,
  ).toBe(true);
});

it("submits a native form only once while a request is pending", async () => {
  const user = userEvent.setup();
  const save = vi.fn();
  const view = (busy: boolean) => (
    <FormScreen
      title="Preferences"
      busy={busy}
      onSubmit={save}
      actions={
        <Action type="submit" intent="save">
          Save
        </Action>
      }
    >
      <input aria-label="Name" required />
    </FormScreen>
  );
  const { rerender } = render(view(false));
  const submit = screen.getByRole("button", { name: "Save" });
  await user.click(submit);
  expect(save).not.toHaveBeenCalled();
  await user.type(screen.getByLabelText("Name"), "Example{Enter}");
  expect(save).toHaveBeenCalledOnce();
  rerender(view(true));
  await user.click(submit);
  expect(save).toHaveBeenCalledOnce();
});

it("discards sheet drafts on cancel, executes only an explicit action and restores focus", async () => {
  const user = userEvent.setup();
  render(<TemplateExamples />);
  const open = screen.getByRole("button", { name: "SelectionSheet" });
  await user.click(open);
  await user.click(screen.getByRole("checkbox"));
  fireEvent(
    screen.getByRole("dialog"),
    new Event("cancel", { cancelable: true }),
  );
  expect(document.activeElement).toBe(open);
  await user.click(open);
  expect(screen.getByRole<HTMLInputElement>("checkbox").checked).toBe(false);
  await user.click(screen.getByRole("button", { name: "Close" }));
  await user.click(screen.getByRole("button", { name: "ActionSheet" }));
  await user.click(screen.getByRole("button", { name: "Open view" }));
  expect(screen.queryByRole("dialog")).toBeNull();
  expect(screen.getByText("Opened Checkout failures.")).toBeTruthy();
});

it("never confirms on native cancellation, footer cancellation or a pending repeat", async () => {
  const user = userEvent.setup();
  const onClose = vi.fn(),
    onConfirm = vi.fn();
  const view = (busy: boolean) => (
    <ConfirmationDialog
      title="Resolve?"
      confirmLabel="Resolve"
      onClose={onClose}
      onConfirm={onConfirm}
      busy={busy}
    >
      All events
    </ConfirmationDialog>
  );
  const { rerender } = render(view(false));
  expect(document.activeElement).toBe(
    screen.getByRole("button", { name: "Cancel" }),
  );
  expect(
    screen.getByRole("dialog", { description: "All events" }),
  ).toBeTruthy();
  fireEvent(
    screen.getByRole("dialog"),
    new Event("cancel", { cancelable: true }),
  );
  await user.click(screen.getByRole("button", { name: "Cancel" }));
  expect(onClose).toHaveBeenCalledTimes(2);
  expect(onConfirm).not.toHaveBeenCalled();
  const confirm = screen.getByRole("button", { name: "Resolve" });
  await user.click(confirm);
  rerender(view(true));
  await user.click(confirm);
  expect(onConfirm).toHaveBeenCalledOnce();
});

it("reserves danger styling for the final destructive command", () => {
  render(
    <ConfirmationDialog
      title="Remove this view?"
      destructive
      confirmLabel="Delete"
      onClose={vi.fn()}
      onConfirm={vi.fn()}
    >
      Shared view
    </ConfirmationDialog>,
  );
  expect(screen.getByRole("button", { name: "Delete" }).dataset.variant).toBe(
    "danger",
  );
  expect(screen.getByRole("button", { name: "Cancel" }).dataset.variant).toBe(
    "text",
  );
});
