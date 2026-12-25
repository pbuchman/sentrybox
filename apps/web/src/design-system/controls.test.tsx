import { cleanup, render, screen } from "@testing-library/react";
import { userEvent } from "@testing-library/user-event";
import { afterEach, expect, it, vi } from "vitest";
import {
  Button,
  Chip,
  EnvironmentBadge,
  IconButton,
  IssueStatus,
  SeverityBadge,
} from "./index.js";

afterEach(cleanup);

it("does not submit a filter form when selecting a chip or an icon action", async () => {
  const submit = vi.fn((event: React.SyntheticEvent) => event.preventDefault());
  const user = userEvent.setup();
  render(
    <form onSubmit={submit}>
      <Chip selected>Production</Chip>
      <IconButton aria-label="Clear">
        <span aria-hidden="true">×</span>
      </IconButton>
      <Button variant="text">Reset</Button>
      <Button type="submit">Apply</Button>
    </form>,
  );
  await user.click(
    screen.getByRole("button", { name: "Production", pressed: true }),
  );
  await user.click(screen.getByRole("button", { name: "Clear" }));
  await user.click(screen.getByRole("button", { name: "Reset" }));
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
