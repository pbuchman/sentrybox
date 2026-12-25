import {
  act,
  cleanup,
  fireEvent,
  render,
  screen,
} from "@testing-library/react";
import { afterEach, expect, it, vi } from "vitest";
import { createFixtureApi } from "../api/fixture-api.js";
import { MobileShell } from "./shell.js";
import { createScenario } from "../../test/mobile-ux/scenarios.js";
import { AccountGate } from "./account.js";

afterEach(cleanup);
it.each([true, false])(
  "returns to Dot settings only if the verified owner is unchanged (%s)",
  async (sameAccount) => {
    const { native, profile } = createScenario("S3", Date.UTC(2026, 11, 23));
    const events = new Map<string, () => void>();
    native.addListener = (event, listener) => {
      events.set(event, listener);
      return {
        async remove() {
          events.delete(event);
        },
      };
    };
    native.openDotmailSettings = vi.fn(async () => {});
    let account = "A";
    native.getSession = async () => ({
      pending: false,
      profile: { ...profile, accountKey: account },
      view: "view-" + account,
    });
    render(
      <AccountGate
        bridge={native}
        renderOperator={(state) => (
          <button
            type="button"
            onClick={() => void state.openDotmailSettings?.()}
          >
            {state.profile.accountKey}{" "}
            {state.resumeDot ? "Settings" : "Dashboard"}
          </button>
        )}
      />,
    );
    fireEvent.click(await screen.findByText("A Dashboard"));
    expect(native.openDotmailSettings).toHaveBeenCalledExactlyOnceWith();
    act(() => events.get("suspended")!());
    expect(screen.queryByText("A Dashboard")).toBeNull();
    if (!sameAccount) account = "B";
    act(() => events.get("resumed")!());
    await screen.findByText(sameAccount ? "A Settings" : "B Dashboard");
  },
);

it("drops a draft when the account changes on resume", async () => {
  const scenario = createScenario("S3", Date.UTC(2026, 11, 23));
  const { native, profile } = scenario;
  const events = new Map<string, () => void>();
  native.addListener = (name, handler) => {
    events.set(name, handler);
    return {
      async remove() {
        events.delete(name);
      },
    };
  };
  let accountKey = "owner";
  native.getSession = async () => ({
    profile: { ...profile, accountKey },
    pending: false,
    view: "view-" + accountKey,
  });
  const api = createFixtureApi();
  const mail = api.dotmail!;
  await mail.connect(1);
  await mail.update(2, { recipient: "qa@dotmail.com", enabled: true });
  const assign = vi.spyOn(mail, "assignDot");
  render(
    <AccountGate
      bridge={native}
      renderOperator={({ profile }) => (
        <MobileShell
          {...scenario}
          profile={profile}
          api={profile.accountKey === "owner" ? api : scenario.api}
        />
      )}
    />,
  );
  fireEvent.click(await screen.findByRole("button", { name: "Open menu" }));
  fireEvent.click(screen.getByRole("button", { name: "Issues" }));
  fireEvent.click(
    (await screen.findAllByRole("button", { name: "Assign to Dot" }))[0]!,
  );
  fireEvent.change(screen.getByLabelText(/Instructions.*optional/u), {
    target: { value: "Private draft" },
  });
  act(() => events.get("suspended")!());
  expect(screen.queryByRole("dialog")).toBeNull();
  accountKey = "other";
  act(() => events.get("resumed")!());
  await screen.findByRole("region", { name: "Event trend" });
  expect(screen.queryByLabelText(/Instructions.*optional/u)).toBeNull();
  expect(screen.queryByRole("button", { name: "Assign to Dot" })).toBeNull();
  expect(assign).not.toHaveBeenCalled();
});
