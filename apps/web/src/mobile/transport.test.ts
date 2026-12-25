import { expect, it, vi } from "vitest";
import {
  createMobileTransport,
  type MobileBridge,
  type MobileReply,
} from "./transport.js";

it("late_response_after_account_switch", async () => {
  let finishA!: (reply: MobileReply) => void;
  const request = vi
    .fn<MobileBridge["request"]>()
    .mockImplementationOnce(
      () =>
        new Promise((resolve) => {
          finishA = resolve;
        }),
    )
    .mockResolvedValueOnce({
      status: 200,
      body: '["B"]',
      headers: { "content-type": "application/json" },
    })
    .mockResolvedValueOnce({ status: 401, body: null, headers: {} });
  const locked = vi.fn();
  const transport = createMobileTransport({ request }, locked);
  transport.activate("A");
  const a = transport.fetch("/api/projects");
  await vi.waitFor(() => expect(request).toHaveBeenCalledTimes(1));
  transport.suspend();
  transport.activate("B");
  const b = await transport.fetch("/api/projects");
  expect(await b.json()).toEqual(["B"]);
  const dropped = expect(a).rejects.toMatchObject({ name: "AbortError" });
  finishA({ status: 401, body: null, headers: {} });
  await dropped;
  expect(locked).not.toHaveBeenCalled();
  await expect(transport.fetch("/api/projects")).resolves.toMatchObject({
    status: 401,
  });
  expect(locked).toHaveBeenCalledTimes(1);
  await expect(transport.fetch("/api/projects")).rejects.toMatchObject({
    name: "AbortError",
  });
});

it("permits only same-origin requests and rejects cross-origin credential headers and redirects", async () => {
  const request = vi
    .fn<MobileBridge["request"]>()
    .mockResolvedValue({ status: 303, body: null, headers: {} });
  const transport = createMobileTransport({ request }, vi.fn());
  transport.activate("A");
  await expect(
    transport.fetch("https://other.invalid/api/projects"),
  ).rejects.toThrow();
  await expect(
    transport.fetch("/api/projects", {
      headers: { authorization: "forbidden" },
    }),
  ).rejects.toThrow();
  expect(request).not.toHaveBeenCalled();
  await expect(transport.fetch("/api/projects")).rejects.toThrow(/redirect/iu);
});

it("keeps If-Match on mobile mail decisions and refuses to queue offline writes", async () => {
  const request = vi
    .fn<MobileBridge["request"]>()
    .mockResolvedValue({ status: 200, body: "{}", headers: {} });
  const mobile = createMobileTransport({ request }, vi.fn());
  mobile.activate("owner", "view");
  const tag = '"' + "a".repeat(43) + '"';
  const options = {
    method: "POST",
    headers: { "Content-Type": "application/json", "If-Match": tag },
    body: "{}",
  };
  const path = "/api/issues/3/dot";
  await mobile.fetch(path, options);
  expect(request).toHaveBeenLastCalledWith({
    view: "view",
    path,
    method: "POST",
    body: "{}",
    headers: { "content-type": "application/json", "if-match": tag },
  });
  const offline = vi.spyOn(navigator, "onLine", "get").mockReturnValue(false);
  try {
    await expect(
      mobile.fetch("/api/operator/dotmail/settings", options),
    ).rejects.toThrow();
    await expect(mobile.fetch(path, options)).rejects.toThrow();
    expect(request).toHaveBeenCalledTimes(1);
  } finally {
    offline.mockRestore();
  }
});

it("drops an aborted decision even when suspension races with body serialization", async () => {
  const request = vi
    .fn<MobileBridge["request"]>()
    .mockResolvedValue({ status: 200, body: "{}", headers: {} });
  const transport = createMobileTransport({ request }, vi.fn());
  transport.activate("A");
  const controller = new AbortController();
  const result = transport.fetch("/api/issues/41/dot", {
    method: "POST",
    body: "{}",
    signal: controller.signal,
  });
  controller.abort();
  await expect(result).rejects.toMatchObject({ name: "AbortError" });
  expect(request).not.toHaveBeenCalled();
});
