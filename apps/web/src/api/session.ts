import { clearPreferences } from "../preferences.js";

export type SessionEnd = "expired" | "logout";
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

function clearPrivateState() {
  clearPreferences("live");
  try {
    const prefix = "sentrybox.project-create.v1.";
    for (let i = sessionStorage.length - 1; i >= 0; i--) {
      const name = sessionStorage.key(i);
      if (name?.startsWith(prefix) && !name.startsWith(prefix + "demo."))
        sessionStorage.removeItem(name);
    }
  } catch {
    // Storage may be disabled. Never block sign-out or keep rendering the app.
  }
}

export function createSessionFetch(onExpired: (reason: SessionEnd) => void) {
  const lifetime = new AbortController();
  const active = new AbortController();
  let bootstrapRequest: Promise<Session> | undefined;
  // Subscribe before bootstrap. A second tab may be logging out while this
  // document is still waiting for its session response.
  const channel =
    typeof BroadcastChannel !== "undefined"
      ? new BroadcastChannel(CHANNEL)
      : null;
  function receive(reason: unknown) {
    if (reason === "expired" || reason === "logout") expire(reason, false);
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
    lifetime.abort();
    active.abort();
    channel?.close();
    bootstrapRequest = undefined;
  }
  function expire(reason: SessionEnd, broadcast = true) {
    if (lifetime.signal.aborted) return;
    if (broadcast) {
      if (channel) channel.postMessage(reason);
      else {
        try {
          localStorage.setItem(CHANNEL, reason);
          localStorage.removeItem(CHANNEL);
        } catch {
          /* Other tabs also expire on their next private request. */
        }
      }
    }
    dispose();
    clearPrivateState();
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

  async function loadSession(): Promise<Session> {
    lifetime.signal.throwIfAborted();
    const signal = AbortSignal.any([
      lifetime.signal,
      AbortSignal.timeout(DEADLINE_MS),
    ]);
    const response = await fetch("/auth/session", {
      ...SAME_ORIGIN,
      signal,
      headers: { Accept: "application/json" },
    });
    if (response.status === 401) expire("expired");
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
        if (session.mode === "local") return { mode: "local" };
        if (
          session.mode === "google" &&
          "csrf" in session &&
          typeof session.csrf === "string" &&
          /^[a-zA-Z0-9_-]{43}$/u.test(session.csrf)
        )
          return { mode: "google", csrf: session.csrf };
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
  async function logout(all: boolean) {
    active.abort();
    const response = await send(
      all ? "/auth/logout-all" : "/auth/logout",
      { ...POST, signal: AbortSignal.timeout(DEADLINE_MS) },
      lifetime.signal,
    );
    if (response.status !== 204) throw new Error("Sign-out was not confirmed");
    expire("logout");
  }
  async function bootstrap() {
    const profile = await session();
    if (profile.mode === "google") {
      const options = { signal: lifetime.signal };
      for (const event of ACTIVITY)
        window.addEventListener(event, activity, { ...options, passive: true });
    }
    return profile.mode;
  }
  return Object.assign(request, { bootstrap, logout, dispose });
}
