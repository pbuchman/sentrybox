import {
  act,
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
} from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, expect, it, vi } from "vitest";
import { createApiClient } from "../api/client.js";
import { createFixtureApi } from "../api/fixture-api.js";
import { App } from "../app.js";
import { DotmailProvider } from "./dotmail-context.js";
import { DotmailSettings } from "./dotmail-settings.js";

afterEach(() => {
  cleanup();
  localStorage.clear();
  vi.restoreAllMocks();
  history.replaceState(null, "", "/");
});
const owner = {
  sender: "operator@test.invalid",
  recipient: "receiver@dotmail.com",
  connected: true,
  enabled: true,
  bindingVersion: 3,
  lastSentAt: null,
};
const button = (name: string) =>
  screen.getByRole<HTMLButtonElement>("button", { name });
function settings(fetcher?: typeof fetch) {
  const fixture = createFixtureApi();
  const api = fetcher
    ? { ...fixture, dotmail: createApiClient(fetcher, "google").dotmail! }
    : fixture;
  history.replaceState(null, "", "/?settings=dot");
  render(
    <App
      api={api}
      viewer={{ email: owner.sender, name: null, picture: null }}
      logout={async () => {}}
    />,
  );
  return api;
}

it("enables a first address only after consent, saves edits and reconnects Off without sending", async () => {
  const user = userEvent.setup();
  const api = settings();
  await screen.findByText("Gmail disconnected");
  const send = vi.spyOn(api.dotmail!, "assignDot");
  expect(button("Dot integration").getAttribute("aria-pressed")).toBe("true");
  expect(button("Save and enable Dot").disabled).toBe(true);
  expect(screen.queryByRole("switch")).toBeNull();
  expect(screen.getByLabelText("Dot email address")).toBeTruthy();
  await user.click(button("Connect Gmail"));
  await screen.findByText("Gmail connected");
  const field = screen.getByLabelText("Dot email address");
  await user.type(field, "bad@example.com");
  await user.click(button("Save and enable Dot"));
  expect(screen.getByRole("alert").textContent).toMatch(/@dotmail.com/);
  await user.clear(field);
  await user.type(field, "first@dotmail.com");
  await user.click(button("Save and enable Dot"));
  await screen.findByText("first@dotmail.com");
  expect(screen.getByText("Not yet")).toBeTruthy();
  expect(screen.getByRole("switch").getAttribute("aria-checked")).toBe("true");
  await user.click(screen.getByRole("switch"));
  await waitFor(() =>
    expect(screen.getByRole("switch").getAttribute("aria-checked")).toBe(
      "false",
    ),
  );
  expect(screen.queryByRole("columnheader", { name: "Dot" })).toBeNull();
  await user.click(button("Change"));
  await user.clear(screen.getByLabelText("Dot email address"));
  await user.click(button("Cancel"));
  expect(screen.getByText("first@dotmail.com")).toBeTruthy();
  await user.click(button("Change"));
  fireEvent.change(screen.getByLabelText("Dot email address"), {
    target: { value: "changed@dotmail.com" },
  });
  await user.click(button("Save address"));
  await screen.findByText("changed@dotmail.com");
  expect(screen.getByRole("switch").getAttribute("aria-checked")).toBe("false");
  await user.click(screen.getByRole("switch"));
  await screen.findByRole("columnheader", { name: "Dot" });
  await user.click(button("Disconnect"));
  await screen.findByText("Gmail disconnected");
  expect(screen.getByRole<HTMLButtonElement>("switch").disabled).toBe(true);
  await user.click(button("Connect Gmail"));
  await screen.findByText("Gmail connected");
  expect(screen.getByText("changed@dotmail.com")).toBeTruthy();
  expect(screen.getByRole("switch").getAttribute("aria-checked")).toBe("false");
  expect(send).not.toHaveBeenCalled();
});

it("links private browsers only to the fixed public settings URL", async () => {
  settings(async () =>
    Response.json({
      ...owner,
      connected: false,
      enabled: false,
      recipient: null,
    }),
  );
  expect(
    (await screen.findByRole("link", { name: "Connect Gmail" })).getAttribute(
      "href",
    ),
  ).toBe("https://sentrybox.intexuraos.cloud/?settings=dot");
});

it("reconciles an unconfirmed save before offering any more actions", async () => {
  const read = Promise.withResolvers<Response>();
  const writes: unknown[] = [];
  settings(async (url, init) => {
    if (init?.body) {
      writes.push([String(url), JSON.parse(String(init.body))]);
      throw new Error("response lost");
    }
    return writes.length ? read.promise : Response.json(owner);
  });
  const user = userEvent.setup();
  await user.click(await screen.findByRole("switch"));
  expect(writes).toEqual([
    [
      "/api/operator/dotmail/settings",
      { bindingVersion: 3, recipient: owner.recipient, enabled: false },
    ],
  ]);
  expect(screen.queryByRole("columnheader", { name: "Dot" })).toBeNull();
  await act(async () =>
    read.resolve(
      Response.json({ ...owner, enabled: false, bindingVersion: 4 }),
    ),
  );
  await waitFor(() =>
    expect(screen.getByRole("switch").getAttribute("aria-checked")).toBe(
      "false",
    ),
  );
  expect(screen.getByRole("alert").textContent).toMatch(/unconfirmed/);
});

it("drops a previous session and ignores a late settings response", async () => {
  const read = Promise.withResolvers<Response>();
  const client = createApiClient(async () => read.promise, "google");
  const ui = (api: typeof client) => (
    <DotmailProvider api={api.dotmail}>
      <DotmailSettings />
    </DotmailProvider>
  );
  const view = render(ui(client));
  view.rerender(
    ui(
      createApiClient(
        async () => Response.json({ available: false }),
        "google",
      ),
    ),
  );
  await act(async () => read.resolve(Response.json(owner)));
  expect(screen.queryByText(owner.sender)).toBeNull();
  expect(screen.queryByRole("switch")).toBeNull();
});

it("drops a pre-focus settings read that arrives after access was removed", async () => {
  const read = Promise.withResolvers<Response>();
  const fetcher = vi
    .fn<typeof fetch>()
    .mockReturnValueOnce(read.promise)
    .mockImplementation(async () => Response.json({ available: false }));
  settings(fetcher);
  fireEvent.focus(window);
  await act(async () => read.resolve(Response.json(owner)));
  await screen.findByText("Unavailable for this account.");
  expect(screen.queryByRole("switch")).toBeNull();
  expect(screen.queryByRole("columnheader", { name: "Dot" })).toBeNull();
});

it.each([true, false])(
  "rechecks a failed initial read when opening Settings (owner %s)",
  async (authorized) => {
    const user = userEvent.setup();
    const fetcher = vi
      .fn<typeof fetch>()
      .mockRejectedValueOnce(new Error("offline"))
      .mockImplementation(async () =>
        Response.json(authorized ? owner : { available: false }),
      );
    const api = {
      ...createFixtureApi(),
      dotmail: createApiClient(fetcher, "google").dotmail!,
    };
    history.replaceState(null, "", "/?scope=all");
    render(
      <App
        api={api}
        viewer={{ email: owner.sender, name: null, picture: null }}
        logout={async () => {}}
      />,
    );
    await screen.findByRole("link", { name: /^intexuraos#41 ·/ });
    expect(fetcher).toHaveBeenCalledOnce();
    await user.click(
      screen.getByRole<HTMLButtonElement>("button", {
        name: /^Account menu\b/,
      }),
    );
    await user.click(button("Settings"));
    await waitFor(() => expect(fetcher).toHaveBeenCalledTimes(2));
    if (authorized) {
      await user.click(
        await screen.findByRole("button", { name: "Dot integration" }),
      );
      await screen.findByText("Gmail connected");
      expect(screen.getByText(owner.recipient)).toBeTruthy();
    } else {
      expect(
        screen.queryByRole("button", { name: "Dot integration" }),
      ).toBeNull();
      expect(screen.queryByRole("columnheader", { name: "Dot" })).toBeNull();
    }
  },
);

it.each([77, 254])(
  "loads a saved %i-character address, switches Off and allows repair",
  async (length) => {
    const recipient =
      "a".repeat(length - "@dotmail.com".length) + "@dotmail.com";
    const user = userEvent.setup();
    const writes: unknown[] = [];
    let current = { ...owner, recipient };
    settings(async (_, init) => {
      if (init?.body) {
        const body = JSON.parse(String(init.body));
        writes.push(body);
        current = {
          ...current,
          ...body,
          bindingVersion: current.bindingVersion + 1,
        };
      }
      return Response.json(current);
    });
    await screen.findByText(recipient);
    await user.click(screen.getByRole("switch"));
    await screen.findByRole("switch", { checked: false });
    await user.click(button("Change"));
    const field = screen.getByLabelText<HTMLInputElement>("Dot email address");
    expect(field.value).toBe(recipient);
    fireEvent.change(field, { target: { value: owner.recipient } });
    await user.click(button("Save address"));
    await screen.findByText(owner.recipient);
    expect(writes).toEqual([
      { bindingVersion: 3, recipient, enabled: false },
      { bindingVersion: 4, recipient: owner.recipient, enabled: false },
    ]);
    expect(screen.getByRole("switch").getAttribute("aria-checked")).toBe(
      "false",
    );
  },
);

it("rejects a 255-character recipient before saving", async () => {
  const api = settings(async () => Response.json(owner));
  const update = vi.spyOn(api.dotmail!, "update");
  const user = userEvent.setup();
  await user.click(await screen.findByRole("button", { name: "Change" }));
  fireEvent.change(screen.getByLabelText("Dot email address"), {
    target: { value: "a".repeat(243) + "@dotmail.com" },
  });
  await user.click(button("Save address"));
  expect(screen.getByRole("alert").textContent).toMatch(/@dotmail.com/);
  expect(update).not.toHaveBeenCalled();
});
