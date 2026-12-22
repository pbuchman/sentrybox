// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, expect, it } from "vitest";
import { MobileStackTrace } from "./stack-trace.js";

afterEach(cleanup);

it("preserves SDK order, independent library folds and path expansion across view changes", () => {
  const frames = Array.from({ length: 7 }, (_, i) => ({
    in_app: i % 3 === 0,
    function: "fn" + (i + 1),
    filename: "worker.ts",
    abs_path: "/src/" + i + "/worker.ts",
    lineno: 142,
    colno: 19,
  }));
  const { container } = render(<MobileStackTrace frames={frames} />);
  const numbers = () =>
    Array.from(
      container.querySelectorAll(".sb-frame .sb-frame-index"),
      (node) => node.textContent,
    );
  const click = (name: RegExp) =>
    fireEvent.click(screen.getByRole("button", { name }));
  expect(numbers()).toEqual(["01", "04", "07"]);
  expect(screen.getAllByText("Last app frame")).toHaveLength(1);
  click(/Last app frame fn7/u);
  expect(screen.getByText("/src/6/worker.ts")).toBeTruthy();
  expect(screen.getAllByText(":142:19")).toHaveLength(3);
  click(/2–3 2 library frames/u);
  expect(numbers()).toEqual(["01", "02", "03", "04", "07"]);
  click(/Full stack/u);
  expect(numbers()).toEqual(["01", "02", "03", "04", "05", "06", "07"]);
  click(/App frames/u);
  expect(numbers()).toEqual(["01", "02", "03", "04", "07"]);
  expect(screen.getByText("/src/6/worker.ts")).toBeTruthy();
  click(/2–3 2 library frames/u);
  expect(numbers()).toEqual(["01", "04", "07"]);
});

it("leaves unclassified frames visible, even between explicitly marked libraries", () => {
  render(
    <MobileStackTrace
      frames={[
        { in_app: false },
        { module: "export", abs_path: "C:\\api\\run.ts", colno: 9 },
        { in_app: false },
        {},
      ]}
    />,
  );
  expect(screen.getAllByText("Unclassified")).toHaveLength(2);
  expect(screen.getByText("Unknown source")).toBeTruthy();
  expect(screen.getByText("run.ts")).toBeTruthy();
  expect(screen.getByText("· col 9")).toBeTruthy();
  expect(screen.getAllByText("1 library frame")).toHaveLength(2);
  expect(screen.queryByText("Last app frame")).toBeNull();
  fireEvent.click(screen.getByRole("button", { name: /export/u }));
  expect(screen.getByText("C:\\api\\run.ts")).toBeTruthy();
});

it("handles an absent stack and an entirely external stack at the SDK limit", () => {
  const { rerender } = render(<MobileStackTrace frames={[]} />);
  expect(screen.getByText(/No stack frames/u)).toBeTruthy();
  rerender(
    <MobileStackTrace
      frames={Array.from({ length: 200 }, () => ({ in_app: false }))}
    />,
  );
  expect(screen.getByText("200 library frames")).toBeTruthy();
  fireEvent.click(screen.getByRole("button", { name: "Full stack" }));
  expect(screen.getByText("200")).toBeTruthy();
  expect(screen.getAllByText("Library")).toHaveLength(200);
});
