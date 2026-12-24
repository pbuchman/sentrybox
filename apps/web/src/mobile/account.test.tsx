import {
  act,
  cleanup,
  fireEvent,
  render,
  screen,
} from "@testing-library/react";
import { afterEach, expect, it, vi } from "vitest";
import { createScenario } from "../../test/mobile-ux/scenarios.js";
import { AccountGate } from "./account.js";

afterEach(cleanup);
it.each([true, false])(
  "returns to Django settings only if the verified owner is unchanged (%s)",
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
            {state.resumeDjango ? "Settings" : "Dashboard"}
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
