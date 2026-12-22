import {
  clearPreferences,
  parseAccountPrefs,
  type AccountPrefs,
} from "../preferences.js";

export type SessionEnd = "expired" | "logout" | "changed" | "renewed";
export interface Viewer {
  readonly email: string;
  readonly name: string | null;
  readonly picture: string | null;
}

const DISPLAY_EMAIL =
  /^[^\s@\p{Cc}\p{Bidi_Control}]+@[^\s@\p{Cc}\p{Bidi_Control}]+$/u;
const GOOGLE_PICTURE =
  /^https:\/\/lh3\.googleusercontent\.com\/[^\s\\\p{Cc}\p{Bidi_Control}]+$/u;

function parseViewer(value: unknown): Viewer | null {
  if (
    !value ||
    typeof value !== "object" ||
    !("email" in value) ||
    !("name" in value) ||
    !("picture" in value)
  )
    return null;
  const { email, name, picture } = value;
  if (
    typeof email !== "string" ||
    !DISPLAY_EMAIL.test(email) ||
    (name !== null &&
      (typeof name !== "string" ||
        !name.trim() ||
        name.length > 256 ||
        /[\p{Cc}\p{Bidi_Control}]/u.test(name))) ||
    (picture !== null &&
      (typeof picture !== "string" ||
        picture.length > 2048 ||
        !GOOGLE_PICTURE.test(picture)))
  )
    return null;
  return { email, name, picture };
}

type Notice = SessionEnd | "cancelled" | `pending:${number}`;
type Session = { mode: "local" } | { mode: "google"; csrf: string };
const DEADLINE_MS = 15_000;
const CHANNEL = "sentrybox.logout";
const ACTIVITY = ["pointerdown", "keydown", "wheel"] as const;
const SAME_ORIGIN: RequestInit = {
  credentials: "same-origin",
  mode: "same-origin",
  cache: "no-store",
  redirect: "error",
};
const POST: RequestInit = {
  method: "POST",
  headers: { "Content-Type": "application/json" },
  body: "{}",
};

function clearDocumentState() {
  const live = clearPreferences("live");
  try {
    const prefix = "sentrybox.project-create.v1.";
    for (let i = sessionStorage.length - 1; i >= 0; i--) {
      const name = sessionStorage.key(i);
      if (name?.startsWith(prefix) && !name.startsWith(prefix + "demo."))
        sessionStorage.removeItem(name);
    }
  } catch {
    // Storage may be disabled. Never block sign-out or keep rendering the app.
    return false;
  }
  return live;
}

export function createSessionFetch(onExpired: (reason: SessionEnd) => void) {
  const lifetime = new AbortController();
  const active = new AbortController();
  const invalidated = new AbortController();
  let viewer: Viewer | null = null;
  let accountKey: string | null = null;
  let legacyOwnerVerified = false;
  let preferences: AccountPrefs | null = null;
  let googleDocument = false;
  let browserStorage = false;
  const peerChecks = new Set<Promise<void>>();
  let view: string | null = null;
  active.signal.addEventListener(
    "abort",
    () => {
      viewer = null;
      accountKey = null;
      legacyOwnerVerified = false;
      preferences = null;
    },
    { once: true },
  );
  let pendingUntil = 0;
  let waiting: number | undefined;
  let signingOut = false;
  let bootstrapRequest: Promise<Session> | undefined;
  // Subscribe before bootstrap. A second tab may be logging out while this
  // document is still waiting for its session response.
  const channel =
    typeof BroadcastChannel !== "undefined"
      ? new BroadcastChannel(CHANNEL)
      : null;
  function pendingDeadline(value: unknown) {
    if (typeof value !== "string" || !value.startsWith("pending:")) return 0;
    const deadline = Number(value.slice("pending:".length));
    return Number.isSafeInteger(deadline) &&
      deadline <= Date.now() + DEADLINE_MS
      ? deadline
      : 0;
  }
  function announce(notice: Notice) {
    channel?.postMessage(notice);
    try {
      // A peer may receive a 401 before its message task runs. Store only
      // the deadline of an in-flight logout and remove it on every outcome.
      localStorage.setItem(CHANNEL, notice);
      if (!notice.startsWith("pending:")) localStorage.removeItem(CHANNEL);
    } catch {
      // BroadcastChannel still works when storage is disabled.
    }
  }
  async function verifySession(signal: AbortSignal) {
    const response = await request("/auth/session", { signal });
    if (
      response.status !== 200 ||
      !view ||
      response.headers.get("x-session-view") !== view
    )
      throw new Error("Session unavailable");
    return response.headers.get("x-session-changed") === "1";
  }
  async function checkPeerSession() {
    // Two tabs may bootstrap the same newly issued session before either has
    // confirmed local cleanup. A notice alone cannot identify the old tab.
    try {
      await verifySession(AbortSignal.timeout(DEADLINE_MS));
    } catch {
      expire("changed", false);
    }
  }
  function receive(notice: unknown) {
    if (notice === "changed") {
      // An unsuccessful CSRF refresh drops the cached promise, but the
      // established document still has its original view and must check it.
      if (!bootstrapRequest && !googleDocument) return;
      const check = checkPeerSession();
      peerChecks.add(check);
      void check.then(() => peerChecks.delete(check));
    } else if (notice === "expired" || notice === "logout")
      expire(notice, false);
    else if (notice === "cancelled") {
      pendingUntil = 0;
      if (invalidated.signal.aborted) expire("expired");
    } else {
      pendingUntil = Math.max(pendingUntil, pendingDeadline(notice));
    }
  }
  if (channel) {
    channel.onmessage = (event) => receive(event.data);
  } else {
    window.addEventListener(
      "storage",
      (event) => {
        if (event.key === CHANNEL) receive(event.newValue);
      },
      { signal: lifetime.signal },
    );
  }
  let lastActivity = -Infinity;

  function dispose() {
    if (lifetime.signal.aborted) return;
    if (signingOut) announce("cancelled");
    window.clearTimeout(waiting);
    lifetime.abort();
    active.abort();
    channel?.close();
    view = null;
    bootstrapRequest = undefined;
  }
  function expire(reason: SessionEnd, broadcast = true) {
    if (lifetime.signal.aborted) return;
    if (!invalidated.signal.aborted) {
      active.abort();
      clearDocumentState();
      // A late switch check can finish after the new account has saved a
      // view. Only the new login can safely reset the shared slot.
      if (reason === "expired" || reason === "logout")
        clearPreferences("operator");
      invalidated.abort();
    }
    // A logout revokes the session before the initiator receives its 204.
    // Stop access now but keep the listener until that outcome is known.
    if (reason === "expired") {
      if (signingOut) return;
      try {
        pendingUntil = Math.max(
          pendingUntil,
          pendingDeadline(localStorage.getItem(CHANNEL)),
        );
      } catch {
        // Use the deadline received by BroadcastChannel.
      }
      const remaining = pendingUntil - Date.now();
      if (remaining > 0) {
        window.clearTimeout(waiting);
        waiting = window.setTimeout(() => expire("expired"), remaining);
        return;
      }
    }
    if (broadcast) announce(reason);
    else if (signingOut && reason === "changed") announce("cancelled");
    signingOut = false;
    dispose();
    onExpired(reason);
  }
  function activity(event: Event) {
    const time = Date.now();
    if (
      !event.isTrusted ||
      document.visibilityState !== "visible" ||
      time - lastActivity < 60_000 ||
      active.signal.aborted
    )
      return;
    lastActivity = time;
    void request("/auth/activity", POST).catch(() => undefined);
  }

  function checkReplacement(response: Response) {
    if (
      response.status !== 403 ||
      response.headers.get("x-session-changed") !== "1"
    )
      return;
    const renewed =
      googleDocument &&
      view &&
      !signingOut &&
      pendingUntil <= Date.now() &&
      response.headers.get("x-session-renewed") === "1";
    expire(renewed ? "renewed" : "changed", false);
  }
  async function loadSession(): Promise<Session> {
    lifetime.signal.throwIfAborted();
    const signal = AbortSignal.any([
      lifetime.signal,
      AbortSignal.timeout(DEADLINE_MS),
    ]);
    const headers = new Headers({ Accept: "application/json" });
    if (view) headers.set("X-Session-View", view);
    const response = await fetch("/auth/session", {
      ...SAME_ORIGIN,
      signal,
      headers,
    });
    if (response.status === 401) expire("expired");
    checkReplacement(response);
    // Keep the combined signal alive through the body read. WebKit can
    // otherwise lose the deadline while fetch is still waiting for headers.
    signal.throwIfAborted();
    if (
      response.status === 200 &&
      !response.redirected &&
      response.headers.get("content-type")?.startsWith("application/json")
    ) {
      const session: unknown = await response.json();
      signal.throwIfAborted();
      if (session && typeof session === "object" && "mode" in session) {
        if (session.mode === "local") {
          if (googleDocument) {
            expire("changed", false);
            lifetime.signal.throwIfAborted();
          }
          viewer = null;
          return { mode: "local" };
        }
        if (
          session.mode === "google" &&
          "csrf" in session &&
          typeof session.csrf === "string" &&
          /^[a-zA-Z0-9_-]{43}$/u.test(session.csrf)
        ) {
          const currentView = response.headers.get("x-session-view");
          const changed = response.headers.get("x-session-changed") === "1";
          if (googleDocument && view !== currentView) {
            expire("changed", false);
            lifetime.signal.throwIfAborted();
          }
          // A CSRF refresh prepares the next deliberate action. Never reload
          // an old snapshot over an operator's in-flight preference changes.
          if (!googleDocument && !active.signal.aborted) {
            browserStorage = !changed;
            accountKey =
              "accountKey" in session &&
              typeof session.accountKey === "string" &&
              /^[a-zA-Z0-9_-]{43}$/u.test(session.accountKey)
                ? session.accountKey
                : null;
            legacyOwnerVerified = !changed && accountKey !== null;
            viewer = "viewer" in session ? parseViewer(session.viewer) : null;
            preferences =
              "preferences" in session
                ? parseAccountPrefs(session.preferences)
                : null;
          }
          googleDocument = true;
          view = currentView;
          return { mode: "google", csrf: session.csrf };
        }
      }
    }
    throw new Error("Session unavailable");
  }
  function session() {
    return (bootstrapRequest ??= loadSession());
  }
  async function send(
    input: RequestInfo | URL,
    init: RequestInit,
    scope: AbortSignal,
  ) {
    scope.throwIfAborted();
    const original = input instanceof Request ? input : undefined;
    const url = new URL(original?.url ?? String(input), location.href);
    if (url.origin !== location.origin)
      throw new Error("Unexpected request origin");
    const external = init.signal ?? original?.signal;
    const signal = external ? AbortSignal.any([external, scope]) : scope;
    const current = session();
    const profile = await current;
    signal.throwIfAborted();
    const headers = new Headers(init.headers ?? original?.headers);
    if (profile.mode === "google" && view) headers.set("X-Session-View", view);
    const method = (init.method ?? original?.method ?? "GET").toUpperCase();
    if (method !== "GET" && method !== "HEAD" && profile.mode === "google") {
      headers.set("X-CSRF-Token", profile.csrf);
    }
    const response = await fetch(input, {
      ...init,
      ...SAME_ORIGIN,
      headers,
      signal,
    });
    signal.throwIfAborted();
    if (response.status === 401) {
      expire("expired");
      signal.throwIfAborted();
    }
    checkReplacement(response);
    signal.throwIfAborted();
    if (
      response.status === 403 &&
      response.headers.get("x-csrf-refresh") === "required" &&
      current === bootstrapRequest
    ) {
      // A server restart changes CSRF. Prepare the next action, never replay a write.
      bootstrapRequest = loadSession();
      try {
        await bootstrapRequest;
      } catch {
        bootstrapRequest = undefined;
      }
      signal.throwIfAborted();
    }
    return response;
  }
  const request: typeof fetch = (input, init = {}) =>
    send(input, init, active.signal);
  async function savePreferences({
    theme,
    expanded,
    lastScope,
  }: Partial<AccountPrefs>): Promise<void> {
    active.signal.throwIfAborted();
    if (!googleDocument) throw new Error("Account preferences unavailable");
    const response = await request("/auth/preferences", {
      ...POST,
      body: JSON.stringify({ theme, expanded, lastScope }),
      signal: AbortSignal.timeout(DEADLINE_MS),
    });
    if (response.status !== 204) throw new Error("Preferences not saved");
  }
  async function logout(all: boolean) {
    lifetime.signal.throwIfAborted();
    active.abort();
    signingOut = true;
    announce(`pending:${Date.now() + DEADLINE_MS}`);
    try {
      const response = await send(
        all ? "/auth/logout-all" : "/auth/logout",
        { ...POST, signal: AbortSignal.timeout(DEADLINE_MS) },
        lifetime.signal,
      );
      if (response.status !== 204)
        throw new Error("Sign-out was not confirmed");
      expire("logout");
    } finally {
      signingOut = false;
      if (!lifetime.signal.aborted) {
        announce("cancelled");
        if (invalidated.signal.aborted) expire("expired");
      }
    }
  }
  async function prepareBrowserStorage() {
    const cleared = clearDocumentState();
    const signal = AbortSignal.any([
      active.signal,
      AbortSignal.timeout(DEADLINE_MS),
    ]);
    let acquired = false;
    try {
      // The first response may have been delayed while another tab completed
      // cleanup and saved new data. Recheck under the same lock as deletion
      // and confirmation. Neither the session promise nor peer checks wait on it.
      await navigator.locks.request(
        "sentrybox.browser-preferences",
        { signal },
        async () => {
          acquired = true;
          if (await verifySession(signal)) {
            announce("changed");
            if (!clearPreferences("operator") || !cleared) return;
            const ready = await request("/auth/session/ready", {
              ...POST,
              signal,
            });
            if (ready.status !== 204) throw new Error("Session unavailable");
          }
          browserStorage = cleared;
        },
      );
    } catch (error) {
      if (acquired || active.signal.aborted) throw error;
      // Without a lock, keep account preferences available but leave local
      // data untouched and inaccessible until a later bootstrap can confirm it.
      announce("changed");
    }
  }
  async function bootstrap() {
    const profile = await session();
    invalidated.signal.throwIfAborted();
    if (profile.mode === "google") {
      if (!browserStorage) await prepareBrowserStorage();
      // A response for the old login may finish after a switch notice.
      // Do not mount that document before its session check completes.
      while (peerChecks.size) await Promise.all(peerChecks);
      invalidated.signal.throwIfAborted();
      const options = { signal: lifetime.signal };
      for (const event of ACTIVITY)
        window.addEventListener(event, activity, { ...options, passive: true });
    }
    return profile.mode;
  }
  return Object.assign(request, {
    bootstrap,
    viewer: () => viewer,
    accountKey: () => accountKey,
    legacyOwnerVerified: () => legacyOwnerVerified,
    preferences: () => preferences,
    browserStorage: () =>
      browserStorage && !peerChecks.size && !active.signal.aborted,
    savePreferences,
    logout,
    dispose,
    invalidated: invalidated.signal,
  });
}
