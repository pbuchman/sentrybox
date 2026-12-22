import { expect, it, vi } from "vitest";
import { fireEvent, render, screen } from "@testing-library/react";
import {
  Notifications,
  openAlert,
  proposeSubscriptions,
} from "./notifications.js";
it("does not substitute a newer occurrence or follow an expired target", async () => {
  const navigate = vi.fn(),
    fetch = vi
      .fn<typeof globalThis.fetch>()
      .mockResolvedValueOnce(
        Response.json({ project: "A", issueId: 41, eventId: "original" }),
      )
      .mockResolvedValueOnce(new Response(null, { status: 410 }));
  const id = "11111111-1111-4111-8111-111111111111",
    signal = new AbortController().signal;
  expect(await openAlert(fetch, id, navigate, signal)).toBe("opened");
  expect(navigate).toHaveBeenCalledWith({
    kind: "detail",
    project: "A",
    issueId: 41,
    eventId: "original",
  });
  expect(await openAlert(fetch, id, navigate, signal)).toBe("expired");
  expect(navigate).toHaveBeenCalledTimes(1);
});
it("proposes only real production labels", () => {
  expect(
    proposeSubscriptions([
      { project: "A", environment: "DEV" },
      { project: "B", environment: "production" },
      { project: "C", environment: "prod" },
    ]),
  ).toEqual([
    { project: "B", environment: "production" },
    { project: "C", environment: "prod" },
  ]);
});
it("groups environments by project and confirms the first opt-in before saving slugs", async () => {
  const available = [
    { project: "api", environment: "prod" },
    { project: "api", environment: "dev" },
    { project: "web", environment: "DEV" },
  ];
  const fetch = vi.fn<typeof globalThis.fetch>(async () =>
    Response.json({ available, selected: [], enabled: true }),
  );
  const configurePush = vi.fn(async () => ({ registered: true }));
  render(
    <Notifications
      projects={[{ name: "Checkout", slug: "api" }]}
      online
      fetch={fetch}
      native={{
        configurePush,
        notificationSettings: vi.fn(),
        pushStatus: async () => ({
          configured: true,
          supported: true,
          allowed: true,
          registered: false,
          optedIn: false,
        }),
      }}
    />,
  );
  await screen.findByText("Off on this device");
  expect(screen.getByText("Notifications").closest("details")?.open).toBe(
    false,
  );
  fireEvent.click(screen.getByText("Notifications"));
  expect(screen.getAllByText("Checkout")).toHaveLength(1);
  fireEvent.click(screen.getByRole("checkbox", { name: "web · DEV" }));
  fireEvent.click(
    screen.getByRole("button", { name: "Select production only" }),
  );
  expect(
    screen.getByRole("checkbox", { name: "Checkout · prod", checked: true }),
  ).toBeTruthy();
  expect(screen.getAllByRole("checkbox", { checked: true })).toHaveLength(1);
  fireEvent.click(
    screen.getByRole("button", { name: "Save notification choices" }),
  );
  expect(fetch).toHaveBeenCalledTimes(1);
  expect(configurePush).not.toHaveBeenCalled();
  fireEvent.click(
    screen.getByRole("button", { name: "Confirm notifications" }),
  );
  await screen.findByText("Notification settings saved.");
  expect(fetch).toHaveBeenCalledWith(
    "/api/mobile/subscriptions",
    expect.objectContaining({
      method: "PUT",
      body: JSON.stringify({ selected: [available[0]] }),
    }),
  );
  expect(configurePush).toHaveBeenCalledWith({ enabled: true });
});
