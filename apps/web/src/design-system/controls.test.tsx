import { cleanup, render, screen } from "@testing-library/react";
import { userEvent } from "@testing-library/user-event";
import { afterEach, expect, it, vi } from "vitest";
import {
  Action,
  NativeButton,
  ProjectSuffix,
  Chip,
  EnvironmentBadge,
  IconButton,
  IssueStatus,
  SeverityBadge,
} from "./index.js";

afterEach(cleanup);

it("keeps refresh identifiable while a second request is blocked", async () => {
  const refresh = vi.fn();
  render(
    <IconButton
      aria-label="Refresh"
      intent="refresh"
      aria-busy
      disabled
      onClick={refresh}
    >
      <span aria-hidden="true">↻</span>
    </IconButton>,
  );
  const control = screen.getByRole("button", { name: "Refresh", busy: true });
  expect(control.dataset.intent).toBe("refresh");
  await userEvent.click(control);
  expect(refresh).not.toHaveBeenCalled();
});

it("does not submit a filter form when selecting a chip or an icon action", async () => {
  const submit = vi.fn((event: React.SyntheticEvent) => event.preventDefault());
  const user = userEvent.setup();
  render(
    <form onSubmit={submit}>
      <Chip selected>Production</Chip>
      <IconButton aria-label="Clear">
        <span aria-hidden="true">×</span>
      </IconButton>
      <Action intent="reset">Reset</Action>
      <NativeButton>Open navigation</NativeButton>
      <Action intent="apply-filters" type="submit">
        Apply
      </Action>
    </form>,
  );
  await user.click(
    screen.getByRole("button", { name: "Production", pressed: true }),
  );
  await user.click(screen.getByRole("button", { name: "Clear" }));
  await user.click(screen.getByRole("button", { name: "Reset" }));
  await user.click(screen.getByText("Open navigation"));
  expect(submit).not.toHaveBeenCalled();
  await user.click(screen.getByRole("button", { name: "Apply" }));
  expect(submit).toHaveBeenCalledTimes(1);
});

it("preserves source labels and distinguishes environment, severity and lifecycle", () => {
  render(
    <>
      <EnvironmentBadge name="DEV" />
      <EnvironmentBadge name="dev-east" />
      <EnvironmentBadge name="production" />
      <SeverityBadge level="warn" />
      <SeverityBadge level={undefined} />
      <IssueStatus label="Resolved" />
    </>,
  );
  for (const [text, role] of Object.entries({
    DEV: "dev",
    "dev-east": "neutral",
    production: "production",
    warn: "warning",
    Resolved: "success",
  })) {
    expect(screen.getByText(text).dataset.tone).toBe(role);
  }
  expect(screen.queryByText(/error/i)).toBeNull();
});

it.each([
  ["save", "filled"],
  ["apply-filters", "filled"],
  ["confirm", "filled"],
  ["retry", "filled"],
  ["open", "outlined"],
  ["secondary", "tonal"],
  ["cancel", "text"],
  ["close", "text"],
  ["reset", "text"],
  ["refresh", "text"],
  ["delete", "danger"],
] as const)(
  "maps %s to the system appearance and preserves disabled state",
  async (intent, variant) => {
    const click = vi.fn();
    render(
      <Action intent={intent} onClick={click} disabled>
        Update
      </Action>,
    );
    const button = screen.getByRole("button", { name: "Update" });
    expect(button.dataset.intent).toBe(intent);
    expect(button.dataset.variant).toBe(variant);
    await userEvent.click(button);
    expect(click).not.toHaveBeenCalled();
  },
);

it("never treats a project suffix as the reported event environment", () => {
  render(
    <>
      <ProjectSuffix text="PROD" />
      <EnvironmentBadge name="dev" />
    </>,
  );
  expect(screen.getByText("PROD").dataset.tone).toBe("neutral");
  expect(screen.getByText("dev").dataset.tone).toBe("dev");
});
