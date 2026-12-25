// @vitest-environment jsdom
import {
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
  within,
} from "@testing-library/react";
import { afterEach, expect, it, vi } from "vitest";
import { LibraryConflict, type Library } from "../api/library.js";
import { useOperatorLibrary } from "../api/use-library.js";
import { Views } from "./views.js";

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

const first = {
  name: "Across projects",
  params: "scope=all&dashboardOpen=1&query=secret",
  includeText: true,
};
const other = {
  name: "Backend",
  params: "project=B&window=24h&status=resolved&environment=prod",
  includeText: false,
};
const original: Library = {
  revision: 1,
  favourites: ["B"],
  views: [first, other],
};
const projects = ["A", "B"].map((slug) => ({
  slug,
  name: "Project " + slug,
  id: slug,
  enabled: true,
}));
const button = (name: string | RegExp) => screen.getByRole("button", { name });

async function show(canEdit = true) {
  const port = {
    loadLibrary: vi.fn(async () => original),
    saveLibrary: vi.fn(async (next: Library) => ({
      ...next,
      revision: next.revision + 1,
    })),
  };
  const open = vi.fn();
  function Wrapper() {
    const library = useOperatorLibrary(port);
    return (
      <>
        <Views
          projects={projects}
          library={library}
          canEdit={canEdit && !library.busy && !library.draft}
          open={open}
        />
        {library.problem}
      </>
    );
  }
  render(<Wrapper />);
  await screen.findByText(first.name);
  return { port, open };
}

it("summarises saved filters without exposing search text and opens the unchanged view", async () => {
  const { open } = await show();
  expect(screen.queryByText(/secret/)).toBeNull();
  fireEvent.click(
    button(/^Across projects 2 projects All time Open Hidden included$/),
  );
  expect(open).toHaveBeenCalledWith(first.params);
  fireEvent.click(button(/^Backend Project B 24h Resolved prod$/));
  expect(open).toHaveBeenLastCalledWith(other.params);
});
it("opens a separate sheet and keeps the view readable when editing is disabled", async () => {
  const { open } = await show(false);
  fireEvent.click(button("View options for Backend"));
  expect(open).not.toHaveBeenCalled();
  const sheet = within(screen.getByRole("dialog"));
  expect(sheet.getByText("View options")).toBeTruthy();
  expect(
    sheet.getByRole("button", { name: "Delete view" }).hasAttribute("disabled"),
  ).toBe(true);
  fireEvent.click(sheet.getByRole("button", { name: "Open issues" }));
  expect(open).toHaveBeenCalledWith(other.params);
  expect(screen.queryByRole("dialog")).toBeNull();
});
it("confirms deletion across devices and preserves the operator library's conflict recovery", async () => {
  const { port } = await show();
  port.saveLibrary.mockRejectedValueOnce(
    new LibraryConflict({ ...original, revision: 2 }),
  );
  fireEvent.click(button("View options for Backend"));
  const trigger = button("Delete view");
  trigger.focus();
  fireEvent.click(trigger);
  expect(screen.getByText("Remove this view from all devices?")).toBeTruthy();
  expect(screen.getByText("“Backend”")).toBeTruthy();
  fireEvent.click(button("Cancel"));
  expect(document.activeElement).toBe(trigger);
  expect(port.saveLibrary).not.toHaveBeenCalled();
  fireEvent.click(trigger);
  fireEvent.click(button("Confirm deletion"));
  await screen.findByText(/Changed on another device/);
  expect(port.saveLibrary.mock.calls[0]?.[0]).toEqual({
    ...original,
    views: [first],
  });
  expect(screen.queryByRole("dialog")).toBeNull();
  expect(screen.getByText(other.name)).toBeTruthy();
});
it("closes stale actions after a refresh changes a view under the same name", async () => {
  const { port } = await show();
  port.loadLibrary.mockResolvedValueOnce({
    ...original,
    revision: 2,
    views: [{ ...other, params: "project=A" }],
  });
  fireEvent.click(button("View options for Backend"));
  fireEvent.click(button("Delete view"));
  fireEvent(window, new Event("focus"));
  await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
  expect(button(/^Backend Project A/)).toBeTruthy();
  port.loadLibrary.mockResolvedValueOnce({
    ...original,
    revision: 3,
    views: [],
  });
  fireEvent.click(button("Refresh views"));
  await screen.findByText("No saved views");
  expect(port.saveLibrary).not.toHaveBeenCalled();
});
it.each([
  [first, other],
  [other, first],
])(
  "returns focus to an adjacent view after deleting $name, then the empty heading",
  async (removed, remaining) => {
    const { port } = await show();
    function remove(name: string) {
      const options = button("View options for " + name);
      options.focus();
      fireEvent.click(options);
      fireEvent.click(button("Delete view"));
      fireEvent.click(button("Confirm deletion"));
    }
    remove(removed.name);
    await waitFor(() =>
      expect(document.activeElement).toBe(
        button(new RegExp("^" + remaining.name)),
      ),
    );
    remove(remaining.name);
    const heading = await screen.findByRole("heading", {
      name: "No saved views",
    });
    expect(document.activeElement).toBe(heading);
    expect(port.saveLibrary).toHaveBeenCalledTimes(2);
  },
);
it("preserves focus moved during a pending deletion", async () => {
  const { port } = await show();
  const pending = Promise.withResolvers<Library>();
  port.saveLibrary.mockReturnValueOnce(pending.promise);
  fireEvent.click(button("View options for Backend"));
  fireEvent.click(button("Delete view"));
  fireEvent.click(button("Confirm deletion"));
  const options = button("View options for Across projects");
  options.focus();
  pending.resolve({ ...original, revision: 2, views: [first] });
  await waitFor(() => expect(screen.queryByText(other.name)).toBeNull());
  expect(document.activeElement).toBe(options);
});
