// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, expect, it, vi } from "vitest";
import { Drawer } from "./drawer.js";
import { ScopeButton } from "./project-name.js";

afterEach(cleanup);

function showDrawer(prefix = "Project ") {
  const close = vi.fn();
  const place = vi.fn();
  render(
    <Drawer
      device={{
        active: { kind: "single", slug: "C" },
        lastSingle: "C",
        lastSet: ["A", "B"],
      }}
      projects={["A", "B", "C"].map((slug, i) => ({
        id: String(i + 1),
        slug,
        name: prefix + slug,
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
  return { place, close };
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

it("dismisses on the exposed edge or Back without committing an unfinished selection", () => {
  const { place, close } = showDrawer();
  const dialog = screen.getByRole("dialog");
  vi.spyOn(dialog, "getBoundingClientRect").mockReturnValue(
    new DOMRect(0, 0, 264, 700),
  );
  fireEvent.click(
    screen.getByRole("button", { name: "Choose multiple projects" }),
  );
  fireEvent.click(screen.getByRole("checkbox", { name: "Project C" }));
  fireEvent.click(dialog, { clientX: 240 });
  expect(close).not.toHaveBeenCalled();
  fireEvent.click(dialog, { clientX: 280 });
  expect(close).toHaveBeenCalledTimes(1);
  fireEvent(dialog, new Event("cancel", { cancelable: true }));
  expect(close).toHaveBeenCalledTimes(2);
  expect(place).not.toHaveBeenCalled();
});

it("retains the full single name and distinguishes a set by count", () => {
  const open = vi.fn();
  const name =
    "Customer Portal · Data Export and Reporting · Production Europe";
  const items = [{ id: "1", name, slug: "portal", enabled: true }];
  const { rerender } = render(
    <ScopeButton
      open={open}
      scope={{ kind: "single", slug: "portal" }}
      items={items}
    />,
  );
  expect(screen.getByText("Production Europe")).toBeTruthy();
  fireEvent.click(screen.getByRole("button", { name }));
  expect(open).toHaveBeenCalledOnce();
  const slugs = Array.from({ length: 20 }, (_, i) => "project-" + i);
  rerender(
    <ScopeButton open={open} scope={{ kind: "set", slugs }} items={items} />,
  );
  expect(screen.getByRole("button", { name: "20 projects" })).toBeTruthy();
});

it("shows distinguishing suffixes and can reveal names without selecting a project", () => {
  const { place } = showDrawer(
    "ContinentalCustomerPlatformDeliveryPipelineProduction",
  );
  const names = document.querySelectorAll(
    ".sb-project-item .sb-project-name[data-compact]",
  );
  expect(names).toHaveLength(3);
  expect(names[0]?.textContent).toMatch(/ProductionC$/u);
  fireEvent.click(screen.getByText("Show full names"));
  expect(document.querySelector(".sb-project-item [data-compact]")).toBeNull();
  fireEvent.click(screen.getByText("Shorten names"));
  expect(place).not.toHaveBeenCalled();
});
