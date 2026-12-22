// @vitest-environment jsdom
import { fireEvent, render, screen } from "@testing-library/react";
import { expect, it, vi } from "vitest";
import { Drawer } from "./drawer.js";

it("selects a set only on apply and keeps cancelled selections local", () => {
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
        name: "Project " + slug,
        enabled: true,
      }))}
      email="test@workspace.invalid"
      favourites={["C"]}
      canFavourite={true}
      favourite={vi.fn()}
      place={place}
      navigate={vi.fn()}
      close={vi.fn()}
      refresh={vi.fn()}
    />,
  );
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
