import type { SavedView } from "../preferences.js";

export interface Library {
  readonly revision: number;
  readonly views: readonly SavedView[];
  readonly favourites: readonly string[];
}
export interface LibraryPort {
  loadLibrary(signal?: AbortSignal): Promise<Library>;
  saveLibrary(next: Library, signal?: AbortSignal): Promise<Library>;
}
export class LibraryConflict extends Error {
  constructor(readonly current: Library) {
    super("Views or favourites changed on another device");
  }
}
export const emptyLibrary: Library = { revision: 0, views: [], favourites: [] };
const slug = /^[a-zA-Z0-9._-]{1,128}$/u;
function parse(value: unknown): Library {
  const row = value as Partial<Library> | null;
  if (
    !row ||
    typeof row.revision !== "number" ||
    !Number.isSafeInteger(row.revision) ||
    row.revision < 0 ||
    !Array.isArray(row.favourites) ||
    row.favourites.some((s) => typeof s !== "string" || !slug.test(s)) ||
    !Array.isArray(row.views) ||
    row.views.some(
      (v) =>
        !v ||
        typeof v.name !== "string" ||
        typeof v.params !== "string" ||
        typeof v.includeText !== "boolean" ||
        (!v.includeText && new URLSearchParams(v.params).has("query")),
    )
  ) {
    throw new Error("Invalid views and favourites response");
  }
  return row as Library;
}
export function createLibraryPort(fetcher: typeof fetch): LibraryPort {
  async function common(
    body: Library | undefined,
    signal?: AbortSignal,
  ): Promise<Library> {
    signal?.throwIfAborted();
    const response = await fetcher("/auth/library", {
      ...(signal ? { signal } : {}),
      cache: "no-store",
      redirect: "error",
      ...(body
        ? {
            method: "PUT",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify(body),
          }
        : {}),
    });
    signal?.throwIfAborted();
    if (response.redirected || ![200, 409].includes(response.status))
      throw new Error("Views and favourites are unavailable");
    const value = parse(await response.json());
    signal?.throwIfAborted();
    if (response.status === 409) throw new LibraryConflict(value);
    return value;
  }
  return {
    loadLibrary: (signal) => common(undefined, signal),
    saveLibrary: common,
  };
}
