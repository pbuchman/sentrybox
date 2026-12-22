import { expect, it, vi } from "vitest";
import { openAlert, proposeSubscriptions } from "./notifications.js";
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
