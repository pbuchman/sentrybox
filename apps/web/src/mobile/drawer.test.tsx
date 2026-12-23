// @vitest-environment jsdom
import {
  cleanup,
  fireEvent,
  render,
  screen,
  within,
} from "@testing-library/react";
import { afterEach, expect, it, vi } from "vitest";
import { Drawer } from "./drawer.js";
import { ScopeButton } from "./project-name.js";

afterEach(cleanup);

function showDrawer(
  names = ["Project A", "Project B", "Project C"],
  panel: "projects" | "menu" = "projects",
  slugs = ["A", "B", "C", "D"],
  lastSet = ["A", "B"],
) {
  const close = vi.fn();
  const place = vi.fn();
  const back = vi.fn();
  const favourite = vi.fn();
  render(
    <Drawer
      panel={panel}
      activeScope={{ kind: "single", slug: "C" }}
      openProjects={vi.fn()}
      back={back}
      device={{
        active: { kind: "single", slug: "C" },
        lastSingle: "C",
        lastSet,
      }}
      projects={slugs.map((slug, i) => ({
        id: String(i + 1),
        slug,
        name: names[i] ?? "Project " + slug,
        enabled: true,
      }))}
      email="test@workspace.invalid"
      favourites={["C"]}
      canFavourite={true}
      favourite={favourite}
      place={place}
      navigate={vi.fn()}
      close={close}
      refreshing={false}
      refreshError={null}
      refreshDisabled={false}
      refresh={vi.fn()}
    />,
  );
  return { place, close, back, favourite };
}

it("restores the saved set after switching modes and commits only on Apply", () => {
  const { place } = showDrawer();
  fireEvent.click(
    screen.getByRole("button", { name: "Select multiple projects" }),
  );
  expect(
    screen.getByRole<HTMLInputElement>("checkbox", { name: "Project A" })
      .checked,
  ).toBe(true);
  expect(
    screen.getByRole<HTMLInputElement>("checkbox", { name: "Project B" })
      .checked,
  ).toBe(true);
  fireEvent.click(screen.getByRole("checkbox", { name: "Project C" }));
  fireEvent.click(screen.getByRole("button", { name: "One" }));
  expect(place).not.toHaveBeenCalled();
  fireEvent.click(
    screen.getByRole("button", { name: "Select multiple projects" }),
  );
  fireEvent.click(screen.getByRole("button", { name: "Apply projects" }));
  expect(place).toHaveBeenCalledWith({ kind: "set", slugs: ["A", "B"] });
});

it("dismisses the menu on the exposed edge", () => {
  const { close } = showDrawer(undefined, "menu");
  const dialog = screen.getByRole("dialog");
  vi.spyOn(dialog, "getBoundingClientRect").mockReturnValue(
    new DOMRect(0, 0, 264, 700),
  );
  fireEvent.click(dialog, { clientX: 240 });
  expect(close).not.toHaveBeenCalled();
  fireEvent.click(dialog, { clientX: 280 });
  expect(close).toHaveBeenCalledOnce();
});

it("routes native cancel through Back without committing the projects", () => {
  const { place, close, back } = showDrawer();
  fireEvent.click(
    screen.getByRole("button", { name: "Select multiple projects" }),
  );
  fireEvent.click(screen.getByRole("checkbox", { name: "Project C" }));
  fireEvent(
    screen.getByRole("dialog"),
    new Event("cancel", { cancelable: true }),
  );
  expect(back).toHaveBeenCalledOnce();
  expect(close).not.toHaveBeenCalled();
  expect(place).not.toHaveBeenCalled();
});

it("retains the full single name and distinguishes a set by count", () => {
  const open = vi.fn();
  const name =
    "Customer Portal · Data Export and Reporting · Production Europe";
  const secondName = name.replace("Europe", "America");
  const items = [
    { id: "1", name, slug: "portal", enabled: true },
    { id: "2", name: secondName, slug: "portal-us", enabled: true },
  ];
  const { rerender } = render(
    <ScopeButton
      open={open}
      scope={{ kind: "single", slug: "portal" }}
      items={items}
    />,
  );
  expect(screen.getByText(name).textContent).toMatch(/Production Europe$/u);
  fireEvent.click(screen.getByRole("button", { name }));
  expect(open).toHaveBeenCalledOnce();
  rerender(
    <ScopeButton
      open={open}
      scope={{ kind: "single", slug: "portal-us" }}
      items={items}
    />,
  );
  expect(screen.getByRole("button", { name: secondName })).toBeTruthy();
  expect(screen.getByText(secondName).textContent).toMatch(
    /Production America$/u,
  );
  const slugs = Array.from({ length: 20 }, (_, i) => "project-" + i);
  rerender(
    <ScopeButton open={open} scope={{ kind: "set", slugs }} items={items} />,
  );
  expect(screen.getByRole("button", { name: "20 projects" })).toBeTruthy();
});

it("keeps_whole_names_and_explicit_suffixes", () => {
  const { place } = showDrawer([
    "Librus Calendar PROD",
    "Librus Calendar DEV",
    "Calendar PRODUCTION",
  ]);
  expect(screen.getAllByText("Librus Calendar")).toHaveLength(2);
  expect(screen.getByText("PROD")).toBeTruthy();
  expect(screen.getByText("DEV")).toBeTruthy();
  expect(
    screen.getByRole("button", { name: "Librus Calendar PROD" }),
  ).toBeTruthy();
  expect(
    screen.getByRole("button", { name: "Librus Calendar DEV" }),
  ).toBeTruthy();
  expect(screen.getByText("Calendar PRODUCTION")).toBeTruthy();
  expect(screen.queryByText("Show full names")).toBeNull();
  expect(place).not.toHaveBeenCalled();
});

it("selection_is_independent_of_favourite", () => {
  const { favourite, place } = showDrawer();
  fireEvent.click(screen.getByRole("button", { name: "Favourite Project D" }));
  const active = screen.getByRole("button", { name: "Project C" });
  expect(favourite).toHaveBeenCalledWith("D");
  expect(place).not.toHaveBeenCalled();
  expect(active.getAttribute("aria-pressed")).toBe("true");
  expect(active.querySelector(".sb-selection-mark svg")).toBeTruthy();
});

it("all_is_first_scope_row", () => {
  showDrawer();
  const list = screen.getByRole("list");
  expect(within(list).getAllByRole("listitem")[0]?.textContent).toContain(
    "All projects",
  );
});

it("all_icon_actions_named", () => {
  showDrawer(undefined, "menu");
  expect(screen.queryAllByRole("button", { name: "" })).toHaveLength(0);
  cleanup();
  showDrawer();
  expect(screen.queryAllByRole("button", { name: "" })).toHaveLength(0);
  fireEvent.click(
    screen.getByRole("button", { name: "Select multiple projects" }),
  );
  expect(screen.queryAllByRole("button", { name: "" })).toHaveLength(0);
});

it("search_and_limits", () => {
  const slugs = Array.from({ length: 21 }, (_, index) => "slug-" + index);
  const names = slugs.map((_, index) => "Item " + index);
  const { place, close } = showDrawer(names, "projects", slugs, [
    slugs[0]!,
    "missing",
  ]);
  const search = screen.getByRole("searchbox", { name: "Find a project" });
  fireEvent.change(search, { target: { value: "SLUG-20" } });
  expect(screen.getByRole("button", { name: "Item 20" })).toBeTruthy();
  expect(screen.queryByRole("button", { name: "All projects" })).toBeNull();
  fireEvent.change(search, { target: { value: "missing" } });
  expect(screen.getByText("No matching projects.")).toBeTruthy();
  fireEvent.click(
    screen.getByRole("button", { name: "Select multiple projects" }),
  );
  fireEvent.click(
    screen.getByRole("checkbox", {
      name: "Remove unavailable project missing",
    }),
  );
  const apply = screen.getByRole<HTMLButtonElement>("button", {
    name: "Apply projects",
  });
  expect(apply.disabled).toBe(true);
  expect(screen.getByRole("status").textContent).toContain("1 selected");
  fireEvent.change(search, { target: { value: "" } });
  fireEvent.click(screen.getByRole("checkbox", { name: "Item 1" }));
  expect(apply.disabled).toBe(false);
  expect(screen.getByRole("status").textContent).toContain("2 selected");
  const remaining = screen.getAllByRole("checkbox", {
    name: /^Item (?:[2-9]|1[0-9])$/,
  });
  expect(remaining).toHaveLength(18);
  for (const checkbox of remaining) fireEvent.click(checkbox);
  expect(screen.getByRole("status").textContent).toContain("20 selected");
  const extra = screen.getByRole<HTMLInputElement>("checkbox", {
    name: "Item 20",
  });
  expect(extra.disabled).toBe(true);
  expect(extra.checked).toBe(false);
  expect(screen.getByRole("status").textContent).toContain("Limit reached");
  fireEvent.change(search, { target: { value: "SLUG-20" } });
  expect(screen.getByRole("status").textContent).toContain("20 selected");
  fireEvent.click(screen.getByRole("button", { name: "Clear search" }));
  expect(document.activeElement).toBe(search);
  fireEvent.click(screen.getByRole("checkbox", { name: "Item 1" }));
  expect(extra.disabled).toBe(false);
  fireEvent.click(screen.getByRole("button", { name: "Cancel selection" }));
  expect(close).toHaveBeenCalledOnce();
  expect(place).not.toHaveBeenCalled();
});

it("reviews all selected projects across searches and explains the minimum", () => {
  const { place } = showDrawer(undefined, "projects", undefined, []);
  const multi = screen.getByRole("button", {
    name: "Select multiple projects",
  });
  fireEvent.click(multi);
  expect(multi.getAttribute("aria-pressed")).toBe("true");
  expect(screen.getByText("Select 2 more")).toBeTruthy();
  const search = screen.getByRole<HTMLInputElement>("searchbox");
  for (const name of ["Project A", "Project C"]) {
    fireEvent.change(search, { target: { value: name } });
    fireEvent.click(screen.getByRole("checkbox", { name }));
  }
  const apply = screen.getByRole<HTMLButtonElement>("button", {
    name: "Apply projects",
  });
  expect(apply.textContent).toBe("Apply (2)");
  expect(apply.disabled).toBe(false);
  fireEvent.change(search, { target: { value: "Project B" } });
  fireEvent.click(screen.getByRole("button", { name: "Selected (2)" }));
  expect(search.value).toBe("");
  expect(screen.getAllByRole("checkbox")).toHaveLength(2);
  expect(screen.queryByRole("checkbox", { name: "Project B" })).toBeNull();
  fireEvent.click(screen.getByRole("checkbox", { name: "Project C" }));
  expect(screen.getByText("Select 1 more")).toBeTruthy();
  expect(apply.disabled).toBe(true);
  const showAll = screen.getByRole("button", { name: "Show all" });
  expect(document.activeElement).toBe(showAll);
  fireEvent.click(showAll);
  expect(screen.getAllByRole("checkbox")).toHaveLength(4);
  expect(place).not.toHaveBeenCalled();
});
