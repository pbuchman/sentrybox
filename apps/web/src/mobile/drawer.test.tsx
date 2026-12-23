// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, expect, it, vi } from "vitest";
import { Drawer } from "./drawer.js";
import { ScopeButton } from "./project-name.js";

afterEach(cleanup);

function showDrawer(
  names = ["Project A", "Project B", "Project C"],
  panel: "projects" | "menu" = "projects",
) {
  const close = vi.fn();
  const place = vi.fn();
  const back = vi.fn();
  render(
    <Drawer
      panel={panel}
      activeScope={{ kind: "single", slug: "C" }}
      openProjects={vi.fn()}
      back={back}
      device={{
        active: { kind: "single", slug: "C" },
        lastSingle: "C",
        lastSet: ["A", "B"],
      }}
      projects={["A", "B", "C"].map((slug, i) => ({
        id: String(i + 1),
        slug,
        name: names[i]!,
        enabled: true,
      }))}
      email="test@workspace.invalid"
      favourites={["C"]}
      canFavourite={true}
      favourite={vi.fn()}
      place={place}
      navigate={vi.fn()}
      close={close}
      refresh={vi.fn()}
    />,
  );
  return { place, close, back };
}

it("selects a set only on apply and keeps cancelled selections local", () => {
  const { place } = showDrawer();
  fireEvent.click(
    screen.getByRole("button", { name: "Choose multiple projects" }),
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
  fireEvent.click(screen.getByRole("button", { name: "Cancel selection" }));
  expect(place).not.toHaveBeenCalled();
  fireEvent.click(
    screen.getByRole("button", { name: "Choose multiple projects" }),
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
    screen.getByRole("button", { name: "Choose multiple projects" }),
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
