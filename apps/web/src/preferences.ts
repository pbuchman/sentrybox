import {
  createContext,
  useCallback,
  useContext,
  useLayoutEffect,
  useRef,
  useState,
} from "react";
import { useOperatorLibrary } from "./api/use-library.js";
import type { LibraryPort } from "./api/library.js";
import type { OperatorApi } from "./api/client.js";
import { dashboardFilter } from "./issue-query.js";
import { scopeParams, storedScope } from "./project-scope.js";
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

export type AccountPrefs = Pick<
  Preferences,
  "theme" | "expanded" | "lastScope"
>;
export interface AccountPreferencePort {
  readonly initial: AccountPrefs | null;
  readonly accountKey?: string;
  readonly library?: LibraryPort;
  readonly legacyOwnerVerified?: boolean;
  readonly browserStorage?: () => boolean;
  savePreferences(patch: Partial<AccountPrefs>): Promise<void>;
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
  "attention",
  "activity",
  "dashboardOpen",
  "asOf",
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
  const dashboardKeys = ["attention", "activity", "dashboardOpen"];
  const pinned = dashboardKeys.flatMap((key) => params.getAll(key));
  if (pinned.length || params.has("asOf")) {
    const mode = dashboardFilter(params),
      asOf = params.get("asOf");
    if (
      !view ||
      pinned.length !== 1 ||
      !mode ||
      !asOf ||
      params.getAll("asOf").length !== 1 ||
      !Number.isFinite(Date.parse(asOf)) ||
      new Date(asOf).toISOString() !== asOf ||
      params.get("window") !== (mode === "open" ? "all" : "24h") ||
      params.get("status") !== (mode === "received" ? "all" : "unresolved")
    )
      return false;
  }
  return [...params.keys()].every(
    (key) =>
      key === "project" ||
      key === "scope" ||
      (view !== undefined &&
        (viewFields.has(key) || (key === "query" && view.includeText))),
  );
}
export function validView(view: SavedView): boolean {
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

const accountFields = ["theme", "expanded", "lastScope"] as const;
function accountValues({
  theme,
  expanded,
  lastScope,
}: AccountPrefs): AccountPrefs {
  return { theme, expanded, lastScope };
}

export function parseAccountPrefs(value: unknown): AccountPrefs | null {
  if (
    !value ||
    typeof value !== "object" ||
    Object.keys(value).length !== 3 ||
    !accountFields.every((field) => Object.hasOwn(value, field))
  )
    return null;
  const prefs = { ...defaults, ...value };
  if (!valid(prefs)) return null;
  if (prefs.lastScope !== null) {
    const scope = storedScope(prefs.lastScope);
    if (!scope || scopeParams(scope).toString() !== prefs.lastScope)
      return null;
  }
  return accountValues(prefs);
}

// A Google document keeps only browser-local fields in its own storage slot.
// It never reads anonymous preferences or persists the account's display state.
type PreferenceStore = Source | "operator";
export function preferenceKey(source: PreferenceStore): string {
  return "sentrybox.v1." + source;
}
function decode(raw: string | null, store: PreferenceStore) {
  try {
    if (raw === null) return { prefs: defaults, failed: false };
    const data: unknown = JSON.parse(raw);
    const value =
      store === "operator" && data && typeof data === "object"
        ? { ...data, ...accountValues(defaults) }
        : data;
    if (valid(value)) return { prefs: value, failed: false };
  } catch {
    /* The saved value may be malformed. */
  }
  return { prefs: defaults, failed: true };
}
function load(source: PreferenceStore, account: AccountPrefs = defaults) {
  let local;
  try {
    local = decode(localStorage.getItem(preferenceKey(source)), source);
  } catch {
    // Storage can be disabled for a profile.
    local = { prefs: defaults, failed: true };
  }
  if (source === "operator")
    local.prefs = { ...local.prefs, ...accountValues(account) };
  return local;
}
export function readPreferences(source: Source): Preferences {
  return load(source).prefs;
}
export function savePreferences(
  source: PreferenceStore,
  prefs: Preferences,
): boolean {
  try {
    if (!valid(prefs)) return false;
    const { v, shortcuts, refresh, favourites, recent, views, archive } = prefs;
    const value =
      source === "operator"
        ? { v, shortcuts, refresh, favourites, recent, views, archive }
        : prefs;
    localStorage.setItem(preferenceKey(source), JSON.stringify(value));
    return true;
  } catch {
    return false;
  }
}
export function clearPreferences(source: PreferenceStore): boolean {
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

function accountQueue(
  save: AccountPreferencePort["savePreferences"],
  reportFailure: (failed: boolean) => void,
) {
  let active = true;
  let tail = Promise.resolve();
  const failed = new Map<string, unknown>();
  const latest = new Map<string, Partial<AccountPrefs>>();
  function enqueue(patch: Partial<AccountPrefs>, retry = false) {
    const entries = Object.entries(patch);
    if (!active || !entries.length) return;
    for (const [field] of entries) {
      latest.set(field, patch);
      failed.delete(field);
    }
    reportFailure(failed.size > 0);
    tail = tail.then(async () => {
      if (!active) return;
      // A retry can wait behind an unrelated in-flight write. Only dispatch
      // the fields that still represent the operator's latest choice.
      const current = retry
        ? entries.filter(([field]) => latest.get(field) === patch)
        : entries;
      if (!current.length) return;
      try {
        await save(Object.fromEntries(current));
      } catch {
        if (!active) return;
        // A later click supersedes a failure even if its own save is queued.
        for (const [field, value] of current)
          if (latest.get(field) === patch) failed.set(field, value);
        reportFailure(failed.size > 0);
      }
    });
  }
  return {
    enqueue,
    retry: () => enqueue(Object.fromEntries(failed), true),
    stop: () => {
      active = false;
    },
  };
}

export function browserScopeKey(accountKey: string) {
  return "sentrybox.browser-scope.v1." + accountKey;
}
export function browserScope(
  accountKey: string,
  proposed: string | null,
): string | null {
  try {
    const key = browserScopeKey(accountKey),
      raw = localStorage.getItem(key);
    if (raw !== null) return raw && validParams(raw) ? raw : null;
    const value = proposed && validParams(proposed) ? proposed : "";
    localStorage.setItem(key, value);
    return value || null;
  } catch {
    return null;
  }
}

export function usePreferenceState(
  source: Source,
  account?: AccountPreferencePort,
) {
  const store = account ? "operator" : source;
  const accountKey = account?.accountKey;
  const library = useOperatorLibrary(account?.library);
  const editLibrary = library.edit;
  const libraryEnabled = library.enabled;
  const shared = useRef(library.library);
  shared.current = library.library;
  const mergeLibrary = useCallback(
    (value: Preferences): Preferences =>
      libraryEnabled
        ? {
            ...value,
            views: shared.current.views,
            favourites: shared.current.favourites,
          }
        : value,
    [libraryEnabled],
  );
  const [legacyViews] = useState<readonly SavedView[]>(() => {
    if (!accountKey || !account?.browserStorage?.()) return [];
    try {
      const key = "sentrybox.browser-legacy-views.v1." + accountKey;
      const tagged = localStorage.getItem(key);
      if (tagged !== null) {
        const candidate: unknown = JSON.parse(tagged);
        return Array.isArray(candidate) && candidate.every(validView)
          ? candidate
          : [];
      }
      if (!account.legacyOwnerVerified) return [];
      const previous = load("operator").prefs.views;
      if (previous.length) localStorage.setItem(key, JSON.stringify(previous));
      return previous;
    } catch {
      return [];
    }
  });
  const browserStorage = account?.browserStorage;
  const read = useCallback(
    (choices: AccountPrefs = defaults) => {
      if (browserStorage && !browserStorage())
        return {
          prefs: { ...defaults, ...accountValues(choices) },
          failed: true,
        };
      const local = load(store, choices);
      if (accountKey)
        local.prefs = {
          ...local.prefs,
          lastScope: browserScope(accountKey, choices.lastScope),
        };
      local.prefs = mergeLibrary(local.prefs);
      return local;
    },
    [store, browserStorage, accountKey, mergeLibrary],
  );
  const [{ prefs, failed }, setState] = useState(() =>
    read(account?.initial ?? defaults),
  );
  const [accountFailed, setAccountFailed] = useState(false);
  const queue = useRef<ReturnType<typeof accountQueue> | null>(null);
  const save = account?.savePreferences;
  useLayoutEffect(() => {
    if (!save) return;
    const pending = accountQueue(save, setAccountFailed);
    queue.current = pending;
    return () => {
      pending.stop();
      queue.current = null;
    };
  }, [save]);
  const current = useRef(prefs);
  const pendingArchive = useRef<Set<string> | null>(null);
  useLayoutEffect(() => {
    function synchronize(event: StorageEvent) {
      if (browserStorage && !browserStorage()) return;
      if (event.key !== null && event.key !== preferenceKey(store)) return;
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
        retainMarkers(pending, decode(event.newValue, store).prefs.archive);
      if (pending?.size)
        retainMarkers(pending, decode(event.oldValue, store).prefs.archive);
      // Notifications are historical. Publish only the current preferences.
      const latest = read(current.current);
      retainMarkers(pending, latest.prefs.archive);
      current.current = latest.prefs;
      setState(latest);
    }
    window.addEventListener("storage", synchronize);
    return () => window.removeEventListener("storage", synchronize);
  }, [store, read, browserStorage]);
  const change = useCallback(
    (update: Update) => {
      // Changes can arrive before the corresponding cross-tab storage event.
      const latest = read(current.current);
      const base = latest.failed ? current.current : latest.prefs;
      retainMarkers(pendingArchive.current, base.archive);
      const patch = typeof update === "function" ? update(base) : update;
      if (patch === null) {
        current.current = base;
        setState({ prefs: base, failed: latest.failed });
        return false;
      }
      const next = { ...base, ...patch };
      if (
        libraryEnabled &&
        (patch.views !== undefined || patch.favourites !== undefined)
      ) {
        if (!valid(next)) return false;
        return editLibrary({
          ...(patch.views !== undefined ? { views: patch.views } : {}),
          ...(patch.favourites !== undefined
            ? { favourites: patch.favourites }
            : {}),
        });
      }
      const remote = store === "operator" && valid(next);
      if (remote) {
        const changes = accountFields.filter(
          (field) =>
            (!accountKey || field !== "lastScope") &&
            next[field] !== base[field],
        );
        queue.current?.enqueue(
          Object.fromEntries(changes.map((field) => [field, next[field]])),
        );
      }
      const localChange =
        !remote ||
        Object.keys(patch).some(
          (key) => !accountFields.some((field) => field === key),
        );
      let savedScope = true;
      if (accountKey && patch.lastScope !== undefined && valid(next)) {
        try {
          localStorage.setItem(
            browserScopeKey(accountKey),
            next.lastScope ?? "",
          );
        } catch {
          savedScope = false;
        }
      }
      // Account-synchronised views never go into the legacy unscoped slot.
      const persisted = libraryEnabled
        ? { ...next, views: [], favourites: [] }
        : next;
      const saved =
        savedScope &&
        (!localChange || (!latest.failed && savePreferences(store, persisted)));
      if (saved) {
        current.current = next;
        retainMarkers(pendingArchive.current, next.archive);
      } else if (patch.views === undefined && patch.archive === undefined) {
        // Display choices can be transient. Never hide issues or invent a
        // saved view on a failed write.
        const transient = { ...current.current, ...patch };
        if (valid(transient)) current.current = transient;
      }
      if (remote && !saved)
        current.current = { ...current.current, ...accountValues(next) };
      setState({ prefs: current.current, failed: latest.failed || !saved });
      return saved;
    },
    [store, read, editLibrary, libraryEnabled, accountKey],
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
    const { prefs, failed } = read();
    const keys = new Set(prefs.archive);
    pendingArchive.current = keys;
    return { keys, failed };
  }, [read]);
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
    const cleared =
      (!browserStorage || browserStorage()) && clearPreferences(store);
    if (cleared) {
      pendingArchive.current?.clear();
      current.current =
        store === "operator"
          ? { ...defaults, ...accountValues(current.current) }
          : defaults;
    }
    setState({ prefs: current.current, failed: !cleared });
    return cleared;
  }, [store, browserStorage]);
  useLayoutEffect(() => {
    document.documentElement.dataset.theme = prefs.theme;
    return () => {
      if (store === "operator") delete document.documentElement.dataset.theme;
    };
  }, [prefs.theme, store]);
  return {
    prefs: mergeLibrary(prefs),
    library,
    legacyViews,
    failed,
    retryAccountSave: accountFailed ? () => queue.current?.retry() : undefined,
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
