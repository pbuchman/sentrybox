import {
  createContext,
  useCallback,
  useContext,
  useLayoutEffect,
  useRef,
  useState,
} from "react";
import type { OperatorApi } from "./api/client.js";
import {
  pruneArchive,
  resolvedMarkers,
  type ArchiveIssue,
  type ObserveArchive,
} from "./local-archive.js";

export type Source = "live" | "fixture";
export type Refresh = 0 | 15 | 30 | 60 | 300;
export interface SavedView {
  readonly name: string;
  readonly params: string;
  readonly includeText: boolean;
}
export interface Preferences {
  readonly v: 1;
  readonly theme: "system" | "light" | "dark";
  readonly expanded: boolean;
  readonly shortcuts: boolean;
  readonly refresh: Refresh;
  readonly favourites: readonly string[];
  readonly recent: readonly string[];
  readonly lastScope: string | null;
  readonly views: readonly SavedView[];
  readonly archive: readonly string[];
}

const defaults: Preferences = {
  v: 1,
  theme: "system",
  expanded: true,
  shortcuts: true,
  refresh: 30,
  favourites: [],
  recent: [],
  lastScope: null,
  views: [],
  archive: [],
};
const slug = /^[a-zA-Z0-9._-]{1,128}$/u;
const viewFields = new Set([
  "status",
  "window",
  "from",
  "to",
  "sort",
  "issueId",
  "level",
  "release",
  "service",
  "environment",
]);
function validParams(text: unknown, view?: SavedView): boolean {
  if (typeof text !== "string") return false;
  const params = new URLSearchParams(text);
  const scope = params.get("scope");
  const projects = params.getAll("project");
  if (
    params.getAll("scope").length > 1 ||
    projects.some((value) => !slug.test(value)) ||
    new Set(projects).size !== projects.length
  )
    return false;
  if (
    scope === null
      ? projects.length !== 1
      : scope === "all"
        ? projects.length !== 0
        : scope !== "set" || projects.length < 2 || projects.length > 20
  )
    return false;
  return [...params.keys()].every(
    (key) =>
      key === "project" ||
      key === "scope" ||
      (view !== undefined &&
        (viewFields.has(key) || (key === "query" && view.includeText))),
  );
}
function validView(view: SavedView): boolean {
  return (
    typeof view === "object" &&
    view !== null &&
    Object.keys(view).length === 3 &&
    typeof view.name === "string" &&
    view.name.trim().length > 0 &&
    view.name.length <= 80 &&
    typeof view.includeText === "boolean" &&
    validParams(view.params, view)
  );
}
function strings(value: unknown, pattern: RegExp): boolean {
  return (
    Array.isArray(value) &&
    new Set(value).size === value.length &&
    value.every(
      (item: unknown) => typeof item === "string" && pattern.test(item),
    )
  );
}
function valid(value: unknown): value is Preferences {
  if (
    typeof value !== "object" ||
    value === null ||
    Object.keys(value).some((k) => !Object.hasOwn(defaults, k))
  )
    return false;
  const p = value as Preferences;
  return (
    p.v === 1 &&
    ["system", "light", "dark"].includes(p.theme) &&
    typeof p.expanded === "boolean" &&
    typeof p.shortcuts === "boolean" &&
    [0, 15, 30, 60, 300].includes(p.refresh) &&
    strings(p.favourites, slug) &&
    strings(p.recent, slug) &&
    (p.lastScope === null || validParams(p.lastScope)) &&
    Array.isArray(p.views) &&
    p.views.every(validView) &&
    strings(
      p.archive,
      /^[\w.-]+#[1-9]\d*@\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d(?:\.\d+)?Z\/\d+$/u,
    )
  );
}

export function preferenceKey(source: Source): string {
  return "sentrybox.v1." + source;
}
function decode(raw: string | null) {
  try {
    if (raw === null) return { prefs: defaults, failed: false };
    const value: unknown = JSON.parse(raw);
    if (valid(value)) return { prefs: value, failed: false };
  } catch {
    /* The saved value may be malformed. */
  }
  return { prefs: defaults, failed: true };
}
function load(source: Source) {
  try {
    return decode(localStorage.getItem(preferenceKey(source)));
  } catch {
    /* Storage can be disabled for a profile. */
  }
  return { prefs: defaults, failed: true };
}
export function readPreferences(source: Source): Preferences {
  return load(source).prefs;
}
export function savePreferences(source: Source, prefs: Preferences): boolean {
  try {
    if (!valid(prefs)) return false;
    localStorage.setItem(preferenceKey(source), JSON.stringify(prefs));
    return true;
  } catch {
    return false;
  }
}
export function clearPreferences(source: Source): boolean {
  try {
    localStorage.removeItem(preferenceKey(source));
    return true;
  } catch {
    return false;
  }
}

function retainMarkers(keys: Set<string> | null, archive: readonly string[]) {
  if (!keys?.size) return;
  const current = new Set(archive);
  for (const key of keys) if (!current.has(key)) keys.delete(key);
}

type Change = Partial<Omit<Preferences, "v">>;
type Update = Change | ((latest: Preferences) => Change | null);

export function usePreferenceState(source: Source) {
  const [{ prefs, failed }, setState] = useState(() => load(source));
  const current = useRef(prefs);
  const pendingArchive = useRef<Set<string> | null>(null);
  useLayoutEffect(() => {
    function synchronize(event: StorageEvent) {
      if (event.key !== null && event.key !== preferenceKey(source)) return;
      try {
        if (event.storageArea && event.storageArea !== localStorage) return;
      } catch {
        setState({ prefs: current.current, failed: true });
        return;
      }
      // Either side can prove a break in continuity. An addition can arrive
      // before its removal, even when storage already holds the same key.
      const pending = pendingArchive.current;
      if (pending?.size)
        retainMarkers(pending, decode(event.newValue).prefs.archive);
      if (pending?.size)
        retainMarkers(pending, decode(event.oldValue).prefs.archive);
      // Notifications are historical. Publish only the current preferences.
      const latest = load(source);
      retainMarkers(pending, latest.prefs.archive);
      current.current = latest.prefs;
      setState(latest);
    }
    window.addEventListener("storage", synchronize);
    return () => window.removeEventListener("storage", synchronize);
  }, [source]);
  const change = useCallback(
    (update: Update) => {
      // Changes can arrive before the corresponding cross-tab storage event.
      const latest = load(source);
      const base = latest.failed ? current.current : latest.prefs;
      retainMarkers(pendingArchive.current, base.archive);
      const patch = typeof update === "function" ? update(base) : update;
      if (patch === null) {
        current.current = base;
        setState({ prefs: base, failed: latest.failed });
        return false;
      }
      const next = { ...base, ...patch };
      const saved = !latest.failed && savePreferences(source, next);
      if (saved) {
        current.current = next;
        retainMarkers(pendingArchive.current, next.archive);
      } else if (patch.views === undefined && patch.archive === undefined) {
        // Display choices can be transient. Never hide issues or invent a
        // saved view on a failed write.
        const transient = { ...current.current, ...patch };
        if (valid(transient)) current.current = transient;
      }
      setState({ prefs: current.current, failed: !saved });
      return saved;
    },
    [source],
  );
  const cleanArchive = useCallback(
    (
      observed: readonly ArchiveIssue[],
      removed: readonly ArchiveIssue[],
      candidates?: ReadonlySet<string>,
    ) => {
      let changed = false;
      const saved = change(({ archive }) => {
        const next = pruneArchive(archive, observed, removed, candidates);
        changed = next.length !== archive.length;
        return changed ? { archive: next } : null;
      });
      return !changed || saved;
    },
    [change],
  );

  // The current list or detail accepts one read or guarded action at a time.
  // Its markers can only shrink as removals arrive from this or another tab.
  const trackArchive = useCallback(() => {
    const { prefs, failed } = load(source);
    const keys = new Set(prefs.archive);
    pendingArchive.current = keys;
    return { keys, failed };
  }, [source]);
  const beginArchiveRead = useCallback((): ObserveArchive => {
    const { keys } = trackArchive();
    return (rows) => {
      if (pendingArchive.current !== keys) return true;
      pendingArchive.current = null;
      return !keys.size || cleanArchive(rows, [], keys);
    };
  }, [trackArchive, cleanArchive]);
  const beginResolve = (
    api: Pick<OperatorApi, "getIssue">,
    scope: AbortSignal,
  ) => {
    const { keys: prior } = trackArchive();
    return async (targets: readonly ArchiveIssue[]) => {
      if (scope.aborted || !targets.length) return null;
      const { keys: current, failed } = trackArchive();
      if (failed) return "storage";
      const { expired, unverified } = await resolvedMarkers(
        api,
        targets,
        prior,
        current,
        scope,
      );
      if (scope.aborted || pendingArchive.current !== current) return null;
      pendingArchive.current = null;
      if (expired.length && !cleanArchive([], expired)) return "storage";
      return unverified ? "unverified" : null;
    };
  };
  const clear = useCallback(() => {
    const cleared = clearPreferences(source);
    if (cleared) {
      pendingArchive.current?.clear();
      current.current = defaults;
    }
    setState({ prefs: current.current, failed: !cleared });
    return cleared;
  }, [source]);
  useLayoutEffect(() => {
    document.documentElement.dataset.theme = prefs.theme;
  }, [prefs.theme]);
  return {
    prefs,
    failed,
    change,
    clear,
    source,
    beginArchiveRead,
    beginResolve,
    expireArchive: (targets: readonly ArchiveIssue[]) =>
      cleanArchive([], targets),
  };
}
export const PreferencesContext = createContext<ReturnType<
  typeof usePreferenceState
> | null>(null);
export function usePreferences() {
  const state = useContext(PreferencesContext);
  if (state === null) throw new Error("Missing preferences provider");
  return state;
}
