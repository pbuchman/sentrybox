import { expect, it } from "vitest";
import {
  initialDeviceScope,
  rememberScope,
  restoreDeviceScope,
  selection,
} from "./scope.js";
import { createReadLane } from "./navigation.js";

it("preserves_set_and_ignores_late_reads", async () => {
  let device = rememberScope(initialDeviceScope(), {
    kind: "set",
    slugs: ["A", "B"],
  });
  device = rememberScope(device, { kind: "single", slug: "C" });
  device = rememberScope(device, { kind: "all" });
  expect(device.lastSingle).toBe("C");
  expect(device.lastSet).toEqual(["A", "B"]);
  device = rememberScope(device, selection(device.lastSet)!);
  expect(restoreDeviceScope(JSON.stringify(device)).active).toEqual({
    kind: "set",
    slugs: ["A", "B"],
  });
  const lane = createReadLane();
  const c = lane.begin();
  const aAndB = lane.begin();
  let rendered = await Promise.resolve(["A", "B"]);
  const late = await Promise.resolve(["C"]);
  if (c.current()) rendered = late;
  expect(rendered).toEqual(["A", "B"]);
  expect(aAndB.current()).toBe(true);
  expect(c.signal.aborted).toBe(true);
});

it("accepts one slug or 2–20 distinct slugs without widening a broken scope", () => {
  expect(selection([])).toBeNull();
  expect(selection(["A"])).toEqual({ kind: "single", slug: "A" });
  expect(selection(["A", "B"])).toMatchObject({ kind: "set" });
  expect(
    selection(Array.from({ length: 20 }, (_, i) => "p" + i)),
  ).toMatchObject({ kind: "set" });
  expect(selection(Array.from({ length: 21 }, (_, i) => "p" + i))).toBeNull();
  expect(selection(["A", "A"])).toBeNull();
  expect(
    restoreDeviceScope('{"active":{"kind":"set","slugs":["gone"]}}').active,
  ).toBeNull();
});
