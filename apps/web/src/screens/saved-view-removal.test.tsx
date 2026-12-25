import { afterEach, expect, it, vi } from "vitest";
import {
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
} from "@testing-library/react";
import { userEvent } from "@testing-library/user-event";
import {
  PreferencesContext,
  usePreferenceState,
  readPreferences,
  savePreferences,
} from "../preferences.js";
import { SavedViews } from "../components/saved-views.js";
import type { Library, LibraryPort } from "../api/library.js";

const view = { name: "Team inbox", params: "scope=all", includeText: false };
const library: Library = { revision: 1, views: [view], favourites: ["shop"] };
function ConsoleViews({ port }: { port?: LibraryPort }) {
  const value = usePreferenceState(
    "fixture",
    port
      ? {
          accountKey: "demo",
          initial: null,
          savePreferences: vi.fn(),
          library: port,
        }
      : undefined,
  );
  return (
    <PreferencesContext value={value}>
      <SavedViews applied={new URLSearchParams()} open={vi.fn()} />
    </PreferencesContext>
  );
}
const button = (name: string) => screen.getByRole("button", { name });
afterEach(() => {
  cleanup();
  localStorage.clear();
});

it("retains the web draft and focus on cancellation and removes only on explicit browser confirmation", async () => {
  const user = userEvent.setup();
  expect(
    savePreferences("fixture", {
      ...readPreferences("fixture"),
      views: [view],
    }),
  ).toBe(true);
  render(<ConsoleViews />);
  await user.click(button("Saved views"));
  const field = screen.getByLabelText<HTMLInputElement>("View name");
  await user.type(field, "Draft name");
  const remove = button("Delete view Team inbox");
  await user.click(remove);
  expect(
    screen.getByText("Remove this view from this browser profile?"),
  ).toBeTruthy();
  expect(screen.getByText("“Team inbox”")).toBeTruthy();
  expect(readPreferences("fixture").views).toEqual([view]);
  await user.click(button("Cancel"));
  expect(document.activeElement).toBe(remove);
  expect(field.value).toBe("Draft name");
  await user.click(remove);
  await user.click(button("Confirm deletion"));
  expect(readPreferences("fixture").views).toEqual([]);
  expect(document.activeElement).toBe(field);
  expect(field.value).toBe("Draft name");
});

it("discards a stale web confirmation on account refresh and submits the latest reviewed view once", async () => {
  const user = userEvent.setup();
  const replacement = { ...view, params: "project=shop" };
  const updated = { ...library, revision: 2, views: [replacement] };
  const loadLibrary = vi.fn(async () => library);
  const saveLibrary = vi.fn(async (next: Library) => ({
    ...next,
    revision: 3,
  }));
  render(<ConsoleViews port={{ loadLibrary, saveLibrary }} />);
  await user.click(button("Saved views"));
  const target = await screen.findByRole("button", {
    name: "Delete view Team inbox",
  });
  await user.click(target);
  expect(screen.getByText("Remove this view from all devices?")).toBeTruthy();
  loadLibrary.mockResolvedValueOnce(updated);
  fireEvent(window, new Event("focus"));
  await waitFor(() =>
    expect(screen.queryByText("Delete saved view?")).toBeNull(),
  );
  expect(screen.getByText(/This saved view changed/)).toBeTruthy();
  expect(saveLibrary).not.toHaveBeenCalled();
  await user.click(target);
  await user.click(button("Confirm deletion"));
  expect(saveLibrary).toHaveBeenCalledExactlyOnceWith(
    { ...updated, views: [] },
    expect.any(AbortSignal),
  );
});

it("does not delete a replacement from another browser tab", async () => {
  const user = userEvent.setup();
  const base = readPreferences("fixture");
  savePreferences("fixture", { ...base, views: [view] });
  render(<ConsoleViews />);
  await user.click(button("Saved views"));
  await user.click(button("Delete view Team inbox"));
  const changed = { ...view, params: "project=shop" };
  savePreferences("fixture", { ...base, views: [changed] });
  await user.click(button("Confirm deletion"));
  expect(readPreferences("fixture").views).toEqual([changed]);
  expect(screen.getByText(/This saved view changed/)).toBeTruthy();
});
