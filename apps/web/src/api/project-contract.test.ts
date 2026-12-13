import { it, expect } from "vitest";
import { canonicalProjectForm, projectFormErrors } from "./project-contract.js";
it.each([
  "A",
  "  Żółć  ",
  "Z\u0307",
  "𐐀",
  "  " + "𐐀".repeat(100) + "  ",
  "Z\u0307".repeat(100),
])("validates trimmed NFC names in code points", (raw) => {
  expect(projectFormErrors("shop-api", raw)).toEqual({});
  expect(canonicalProjectForm("shop-api", raw)?.name).toBe(
    raw.trim().normalize("NFC"),
  );
});
it.each([
  "",
  "   ",
  "𐐀".repeat(101),
  "a\u0000b",
  "a\u007fb",
  "a\ud800",
  "a\udc00",
  "a\nb",
])("rejects invalid or overlong names without rewriting input", (raw) => {
  expect(projectFormErrors("a", raw).name).toBeTruthy();
  expect(canonicalProjectForm("a", raw)).toBeNull();
});
it.each(["", "A", "1shop", "a_b", "a b", "a".repeat(64), "-a", " a ", "łódź"])(
  "rejects a bad slug even with a valid name",
  (slug) => {
    expect(projectFormErrors(slug, "Żółć").slug).toBeTruthy();
    expect(canonicalProjectForm(slug, "Żółć")).toBeNull();
  },
);
it("provides both errors and accepts the exact slug limit", () => {
  expect(Object.keys(projectFormErrors("A_bad", "\u0000")).sort()).toEqual([
    "name",
    "slug",
  ]);
  expect(projectFormErrors("a" + "-1".repeat(31), "X")).toEqual({});
});
