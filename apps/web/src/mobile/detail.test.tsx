// @vitest-environment jsdom
import {
  cleanup,
  fireEvent,
  render,
  screen,
  within,
} from "@testing-library/react";
import { afterEach, expect, it, vi } from "vitest";
import { createScenario } from "../../test/mobile-ux/scenarios.js";
import type { EventDetail } from "../api/client.js";
import { historyIdLabel } from "./detail-evidence.js";
import { DetailScreen } from "./detail.js";

const target = { issueId: 309, project: "A", eventId: "e309" };
const requestId = "synthetic-request-0123456789-abcdefghijk";
const log = [
  "A request timed out.",
  "Check connectivity.",
  "failures: 1",
  "status: partial",
].join("\n");

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

async function view(extra: Partial<EventDetail> = {}) {
  const { api } = createScenario("S6", Date.UTC(2026, 11, 23, 12));
  const read = api.getIssueEvent;
  const openWeb = vi.fn(async () => {});
  render(
    <DetailScreen
      api={{
        ...api,
        async getIssueEvent(...args) {
          const original = await read(...args);
          return original && original.eventId === target.eventId
            ? { ...original, ...extra }
            : original;
        },
      }}
      target={target}
      singleProject="A"
      filters=""
      native={{ openWeb }}
      actions={() => <button>Manage group</button>}
    />,
  );
  await screen.findByRole("heading", {
    name: /discovery connection failed/u,
    level: 1,
  });
  return openWeb;
}

it("retains the exact log without inferring counts and opens the selected occurrence", async () => {
  const openWeb = await view({ message: log, exceptionType: "RuntimeFailure" });
  expect(screen.getByText("RuntimeFailure")).toBeTruthy();
  expect(screen.getByText("A request timed out.…")).toBeTruthy();
  expect(screen.queryByText("Counts")).toBeNull();
  const original = screen.getByText("Original message");
  fireEvent.click(original);
  expect(original.nextElementSibling?.textContent).toBe(log);
  expect(screen.queryByRole("button", { name: /Jump to stack/u })).toBeNull();
  expect(screen.queryByRole("button", { name: "Manage group" })).toBeNull();
  fireEvent.click(screen.getByRole("button", { name: "Issue actions" }));
  expect(screen.getByRole("button", { name: "Manage group" })).toBeTruthy();
  const open = () =>
    fireEvent.click(screen.getByRole("button", { name: /Open in web/u }));
  open();
  expect(openWeb).toHaveBeenLastCalledWith(target);
  const history = within(
    screen.getByRole("region", { name: "Occurrence history" }),
  );
  fireEvent.click(history.getByRole("button", { name: /Event ID: e310/u }));
  await screen.findByRole("button", { name: /Selected.*Event ID: e310/u });
  open();
  expect(openWeb).toHaveBeenLastCalledWith({ ...target, eventId: "e310" });
});

it("shows SDK fields, preserves raw evidence and copies only the full request ID", async () => {
  const writeText = vi
    .fn()
    .mockResolvedValueOnce(undefined)
    .mockRejectedValueOnce(new Error("denied"));
  vi.stubGlobal("navigator", { ...navigator, clipboard: { writeText } });
  const extras = {
    request_id: requestId,
    counts: { analysis_failures: 1, listed: 5 },
    other: { nested: true },
  };
  const tags = { reason: "connection_failure", code: "send_failed" };
  await view({
    requestId,
    normalized: {
      tags,
      payload: { extras },
      exception: { frames: [{ filename: "a.ts", lineno: 2 }] },
    },
  });
  expect(screen.getByRole("button", { name: /Jump to stack/u })).toBeTruthy();
  expect(screen.getByText("connection_failure")).toBeTruthy();
  expect(screen.getByText("analysis_failures: 1")).toBeTruthy();
  const json = screen.getByText("Raw JSON");
  fireEvent.click(json);
  expect(JSON.parse(json.nextElementSibling!.textContent!)).toEqual({
    tags,
    extras,
    contexts: {},
    breadcrumbs: [],
  });
  const copy = screen.getByRole("button", { name: "Copy ID" });
  fireEvent.click(copy);
  expect(await screen.findByText("Request ID copied.")).toBeTruthy();
  expect(writeText).toHaveBeenCalledWith(requestId);
  fireEvent.click(copy);
  expect((await screen.findByText(/Could not copy/u)).textContent).toContain(
    requestId,
  );
});

it("keeps the warning above literal detail fields, highlights nonzero failures and retains all original text", async () => {
  const fields = [
    "A request timed out.",
    "SYNC / get_item",
    "The next check does not guarantee another attempt.",
    "Item: complete=24, partial=0",
    "Operation: get_item",
    "Request cause: timeout",
    "Status: partial",
    "Impact: read",
    "Confirmed writes: 0",
    "Listed: 24",
    "Analysis failures: 1",
    "Fetch failures: 0",
  ].join("\n");
  await view({ message: fields });
  expect(screen.getByText(/another attempt\.$/u).closest("details")).toBeNull();
  expect(screen.getByText("timeout").closest("details")).toBeNull();
  expect(screen.getByText("Confirmed writes").closest("details")).toBeNull();
  const summary = screen.getByText("Message fields");
  expect(summary.textContent).toContain("Analysis failures: 1");
  expect(summary.textContent).not.toContain("Fetch failures");
  fireEvent.click(summary);
  expect(screen.getByText("complete=24, partial=0")).toBeTruthy();
  expect(
    screen.getByText("Original message").nextElementSibling?.textContent,
  ).toBe(fields);
});

it("keeps otherwise indistinguishable occurrence labels intact", () => {
  const first = "identical-one-label-1234567";
  const second = "identical-two-label-1234567";
  const label = historyIdLabel([first, second, requestId, requestId]);
  expect(label(first)).toBe(first);
  expect(label(second)).toBe(second);
  expect(label(requestId)).toBe("synthetic…efghijk");
});
