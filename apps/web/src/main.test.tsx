import { expect, it } from "vitest";

it("identifies a missing SentryBox root element", async () => {
  document.body.innerHTML = "";

  await expect(import("./main.js")).rejects.toThrow(
    "SentryBox root element is missing",
  );
});

it("keeps the versioned demo and live appearance keys separate", async () => {
  const { preferenceKey } = await import("./preferences.js");
  expect(preferenceKey("live")).not.toBe(preferenceKey("fixture"));
});
