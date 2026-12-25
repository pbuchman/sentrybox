// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, expect, it } from "vitest";
import { MobileStackTrace } from "./stack-trace.js";

afterEach(cleanup);

it("previews the newest app frames, restoring SDK order in All and preserving folds", () => {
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
  expect(numbers()).toEqual(["07", "04", "01"]);
  expect(screen.getAllByText("Last app frame")).toHaveLength(1);
  click(/Last app frame fn7/u);
  expect(screen.getByText("/src/6/worker.ts")).toBeTruthy();
  expect(screen.getAllByText(":142:19")).toHaveLength(3);
  click(/2–3 2 library frames/u);
  expect(numbers()).toEqual(["07", "04", "02", "03", "01"]);
  click(/All/u);
  expect(numbers()).toEqual(["01", "02", "03", "04", "05", "06", "07"]);
  click(/In-app/u);
  expect(numbers()).toEqual(["07", "04", "02", "03", "01"]);
  expect(screen.getByText("/src/6/worker.ts")).toBeTruthy();
  click(/2–3 2 library frames/u);
  expect(numbers()).toEqual(["07", "04", "01"]);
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
  fireEvent.click(screen.getByRole("button", { name: "All" }));
  expect(screen.getByText("200")).toBeTruthy();
  expect(screen.getAllByText("Library")).toHaveLength(200);
});

it("shows only supplied code around the exception and folds the remaining in-app frames", () => {
  const frames = Array.from({ length: 10 }, (_, i) => ({
    function: "job" + i,
    filename: "src/tasks/task.ts",
    in_app: true,
    lineno: 142,
    ...(i === 9 && {
      pre_context: ["if (!ok) {"],
      context_line: "  throw error",
      post_context: ["}"],
    }),
  }));
  const { container } = render(<MobileStackTrace frames={frames} />);
  const code = () =>
    Array.from(
      container.querySelectorAll(".sb-frame-lines code"),
      (line) => line.textContent,
    );
  expect(code()).toEqual(["141if (!ok) {", "142  throw error", "143}"]);
  expect(container.querySelector("[data-fault=true]")?.textContent).toBe(
    "142  throw error",
  );
  expect(
    screen.getByRole("button", { name: /job9/u, expanded: true }),
  ).toBeTruthy();
  expect(
    screen.getByRole("button", { name: /job8/u, expanded: false }),
  ).toBeTruthy();
  fireEvent.click(screen.getByRole("button", { name: /job9/u }));
  expect(code()).toEqual([]);
  expect(container.querySelectorAll(".sb-frame")).toHaveLength(3);
  fireEvent.click(
    screen.getByRole("button", { name: "Show remaining 7 frames" }),
  );
  expect(container.querySelectorAll(".sb-frame")).toHaveLength(10);
});

it("keeps the last confirmed app frame in the preview when SDK flags are missing", () => {
  render(
    <MobileStackTrace
      frames={[
        { in_app: true, function: "fail" },
        { function: "a" },
        { function: "b" },
        { function: "c" },
      ]}
    />,
  );
  expect(screen.getByText("fail")).toBeTruthy();
  expect(screen.getAllByText("Unclassified")).toHaveLength(2);
  fireEvent.click(
    screen.getByRole("button", { name: "Show remaining 1 frame" }),
  );
  expect(screen.getAllByText("Unclassified")).toHaveLength(3);
});
