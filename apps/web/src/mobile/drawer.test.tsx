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
  slugs = ["A", "B", "C", "D"],
  lastSet = ["A", "B"],
  all = false,
) {
  const close = vi.fn();
  const place = vi.fn();
  const refresh = vi.fn();
  const favourite = vi.fn();
  render(
    <Drawer
      activeScope={all ? { kind: "all" } : { kind: "single", slug: "C" }}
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
      favourites={["C"]}
      canFavourite={true}
      favourite={favourite}
      place={place}
      close={close}
      refreshing={false}
      refreshError={null}
      refreshDisabled={false}
      refresh={refresh}
    />,
  );
  return { place, close, refresh, favourite };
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
  fireEvent.click(screen.getByRole("button", { name: "Single" }));
  expect(place).not.toHaveBeenCalled();
  fireEvent.click(
    screen.getByRole("button", { name: "Select multiple projects" }),
  );
  fireEvent.click(screen.getByRole("button", { name: "Apply projects" }));
  expect(place).toHaveBeenCalledWith({ kind: "set", slugs: ["A", "B"] });
});

it("routes native cancel through Back without committing the projects", () => {
  const { place, close } = showDrawer();
  fireEvent.click(
    screen.getByRole("button", { name: "Select multiple projects" }),
  );
  fireEvent.click(screen.getByRole("checkbox", { name: "Project C" }));
  fireEvent(
    screen.getByRole("dialog"),
    new Event("cancel", { cancelable: true }),
  );
  expect(close).toHaveBeenCalledOnce();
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
  rerender(<ScopeButton open={open} scope={{ kind: "all" }} items={items} />);
  expect(
    screen.getByRole("button", { name: "All projects, 2 projects" })
      .textContent,
  ).toBe("2 projects");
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
  expect(active.querySelector("svg")).toBeTruthy();
});

it("marks only All when the scope includes future projects and groups favourites once", () => {
  const { place } = showDrawer(undefined, undefined, [], true);
  const all = screen.getByRole("button", {
    name: "All projects (4)",
    pressed: true,
  });
  for (const list of screen.getAllByRole("list")) {
    expect(
      within(list).queryByRole("button", { name: /^Project /u, pressed: true }),
    ).toBeNull();
  }
  expect(screen.getByText("Favorites (1)")).toBeTruthy();
  expect(screen.getByText("Other projects (3)")).toBeTruthy();
  expect(screen.getByRole("button", { name: "Project C" })).toBeTruthy();
  expect(screen.queryByRole("button", { name: "Clear search" })).toBeNull();
  fireEvent.click(all);
  expect(place).toHaveBeenCalledWith({ kind: "all" });
});

it("keeps mass selection a draft and saves a fixed set, independent of favourite changes", () => {
  const { place, favourite } = showDrawer();
  fireEvent.click(
    screen.getByRole("button", { name: "Select multiple projects" }),
  );
  fireEvent.click(screen.getByRole("button", { name: "Clear" }));
  const apply = screen.getByRole<HTMLButtonElement>("button", {
    name: "Apply projects",
  });
  expect(apply.disabled).toBe(true);
  expect(screen.queryByRole("button", { name: "Clear all" })).toBeNull();
  fireEvent.click(screen.getByRole("button", { name: "Favourite Project D" }));
  expect(favourite).toHaveBeenCalledWith("D");
  expect(screen.getByText("0 of 4 selected")).toBeTruthy();
  fireEvent.click(screen.getByRole("button", { name: "Select all" }));
  expect(screen.getAllByRole("checkbox", { checked: true })).toHaveLength(4);
  expect(screen.queryByRole("button", { name: "Select all" })).toBeNull();
  fireEvent.click(screen.getByRole("button", { name: "Clear all" }));
  fireEvent.click(screen.getByRole("button", { name: "Select all" }));
  expect(place).not.toHaveBeenCalled();
  fireEvent.click(apply);
  expect(place).toHaveBeenCalledWith({
    kind: "set",
    slugs: ["A", "B", "C", "D"],
  });
});

it("refreshes only after a pull beginning at the top of the sheet", () => {
  const { refresh } = showDrawer();
  const region = screen.getByRole("region", { name: "Project scope" });
  const body = region.parentElement!;
  function pull() {
    fireEvent.touchStart(region, { touches: [{ clientY: 100 }] });
    body.scrollTop = 0;
    fireEvent.touchEnd(region, { changedTouches: [{ clientY: 210 }] });
  }
  body.scrollTop = 50;
  pull();
  expect(refresh).not.toHaveBeenCalled();
  const sheet = screen.getByRole("dialog");
  sheet.scrollTop = 30;
  pull();
  expect(refresh).not.toHaveBeenCalled();
  sheet.scrollTop = 0;
  pull();
  expect(refresh).toHaveBeenCalledOnce();
});

it("all_icon_actions_named", () => {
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
  const { place, close } = showDrawer(names, slugs, [slugs[0]!, "missing"]);
  const search = screen.getByRole("searchbox", { name: "Find a project" });
  fireEvent.change(search, { target: { value: "SLUG-20" } });
  expect(screen.getByRole("button", { name: "Item 20" })).toBeTruthy();
  expect(screen.queryByRole("button", { name: /^All projects/u })).toBeNull();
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
  expect(screen.getByText("1 of 21 selected")).toBeTruthy();
  fireEvent.change(search, { target: { value: "" } });
  fireEvent.click(screen.getByRole("checkbox", { name: "Item 1" }));
  expect(apply.disabled).toBe(false);
  expect(screen.getByText("2 of 21 selected")).toBeTruthy();
  expect(screen.queryByRole("button", { name: "Select all" })).toBeNull();
  const remaining = screen.getAllByRole("checkbox", {
    name: /^Item (?:[2-9]|1[0-9])$/,
  });
  expect(remaining).toHaveLength(18);
  for (const checkbox of remaining) fireEvent.click(checkbox);
  expect(screen.getByText("20 of 21 selected")).toBeTruthy();
  const extra = screen.getByRole<HTMLInputElement>("checkbox", {
    name: "Item 20",
  });
  expect(extra.disabled).toBe(true);
  expect(extra.checked).toBe(false);
  expect(screen.getByRole("status").textContent).toContain("Limit reached");
  fireEvent.change(search, { target: { value: "SLUG-20" } });
  expect(screen.getByText("20 of 21 selected")).toBeTruthy();
  fireEvent.click(screen.getByRole("button", { name: "Clear search" }));
  expect(document.activeElement).toBe(search);
  fireEvent.click(screen.getByRole("checkbox", { name: "Item 1" }));
  expect(extra.disabled).toBe(false);
  fireEvent.click(screen.getByRole("button", { name: "Close" }));
  expect(close).toHaveBeenCalledOnce();
  expect(place).not.toHaveBeenCalled();
});

it("reviews all selected projects across searches and explains the minimum", () => {
  const { place } = showDrawer(undefined, undefined, []);
  const multi = screen.getByRole("button", {
    name: "Select multiple projects",
  });
  fireEvent.click(multi);
  expect(multi.getAttribute("aria-pressed")).toBe("true");
  expect(screen.getByText("0 of 4 selected")).toBeTruthy();
  const search = screen.getByRole<HTMLInputElement>("searchbox");
  for (const name of ["Project A", "Project C"]) {
    fireEvent.change(search, { target: { value: name } });
    fireEvent.click(screen.getByRole("checkbox", { name }));
  }
  const apply = screen.getByRole<HTMLButtonElement>("button", {
    name: "Apply projects",
  });
  expect(apply.textContent).toBe("Apply (2 projects)");
  expect(apply.disabled).toBe(false);
  fireEvent.change(search, { target: { value: "Project B" } });
  fireEvent.click(screen.getByRole("button", { name: "2 of 4 selected" }));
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
