import { expect, it, vi } from "vitest";
import { createLibraryPort, LibraryConflict } from "./library.js";

it("account_change_drops_pending_write", async () => {
  const controller = new AbortController();
  let settle!: (response: Response) => void;
  const fetcher = vi.fn<typeof fetch>().mockImplementation(
    () =>
      new Promise((resolve) => {
        settle = resolve;
      }),
  );
  const port = createLibraryPort(fetcher);
  const pending = port.saveLibrary(
    { revision: 0, views: [], favourites: ["A"] },
    controller.signal,
  );
  const rejected = expect(pending).rejects.toMatchObject({
    name: "AbortError",
  });
  controller.abort();
  settle(Response.json({ revision: 1, views: [], favourites: ["A"] }));
  await rejected;
});

it("recovers authoritative state on conflict and does not retry implicitly", async () => {
  const current = { revision: 3, views: [], favourites: ["B"] };
  const fetcher = vi
    .fn<typeof fetch>()
    .mockResolvedValue(Response.json(current, { status: 409 }));
  const port = createLibraryPort(fetcher);
  await expect(
    port.saveLibrary({ revision: 2, views: [], favourites: ["A"] }),
  ).rejects.toEqual(new LibraryConflict(current));
  expect(fetcher).toHaveBeenCalledTimes(1);
});

it("merges a proposed favourite against a newer library without resurrecting unrelated entries", async () => {
  const { applyLibraryDraft } = await import("./use-library.js");
  const base = { revision: 1, views: [], favourites: ["B"] };
  const current = {
    revision: 2,
    views: [{ name: "A", params: "project=A", includeText: false }],
    favourites: ["C"],
  };
  const draft = { base, patch: { favourites: ["B", "A"] } };
  expect(applyLibraryDraft(current, draft)).toEqual({
    ...current,
    favourites: ["C", "A"],
  });
  expect(() =>
    applyLibraryDraft(current, {
      base,
      patch: {
        views: [{ name: "A", params: "project=B", includeText: false }],
      },
    }),
  ).toThrow(/already exists/u);
});

it("never retries a removal against a changed view with the same name", async () => {
  const { applyLibraryDraft } = await import("./use-library.js");
  const original = { name: "Team", params: "project=A", includeText: false };
  const base = { revision: 1, views: [original], favourites: [] };
  const draft = { base, patch: { views: [] } };
  for (const replacement of [
    { ...original, params: "project=B" },
    { ...original, includeText: true },
  ]) {
    expect(() =>
      applyLibraryDraft({ ...base, revision: 2, views: [replacement] }, draft),
    ).toThrow(/changed on another device/);
  }
  expect(applyLibraryDraft(base, draft).views).toEqual([]);
});
