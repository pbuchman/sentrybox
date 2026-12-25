import { afterEach, expect, it, vi } from "vitest";
import {
  act,
  cleanup,
  fireEvent,
  render,
  renderHook,
  screen,
  waitFor,
  within,
} from "@testing-library/react";
import {
  readPreferences,
  savePreferences,
  usePreferenceState,
} from "./preferences.js";
import { App } from "./app.js";
import { createApiClient } from "./api/client.js";
import { createSessionFetch } from "./api/session.js";
import { createFixtureApi } from "./api/fixture-api.js";

it("identifies a missing SentryBox root element", async () => {
  document.body.innerHTML = "";

  await expect(import("./main.js")).rejects.toThrow(
    "SentryBox root element is missing",
  );
});

it.each(["/?project=shop&issue=41&event=e1", "/?settings=dot"])(
  "T01 · Ekran logowania i rozruch exposes the verification deadline and keeps the deep link on retry at %s",
  async (destination) => {
    vi.resetModules();
    vi.stubGlobal("__SENTRYBOX_READ_ONLY_PROXY__", false);
    const timeout = new AbortController();
    const deadline = vi
      .spyOn(AbortSignal, "timeout")
      .mockReturnValueOnce(timeout.signal);
    const send = vi.fn<typeof fetch>().mockImplementationOnce(
      async (_url, init) =>
        new Promise((_, reject) => {
          init!.signal!.addEventListener("abort", () =>
            reject(new Error("timeout")),
          );
        }),
    );
    vi.stubGlobal("fetch", send);
    history.replaceState(null, "", destination);
    document.body.innerHTML = '<div id="root"></div>';
    try {
      await import("./main.js");
      expect((await screen.findByRole("status")).textContent).toBe(
        "Checking your session…",
      );
      expect(deadline).toHaveBeenCalledWith(15_000);
      expect(send).toHaveBeenCalledOnce();
      timeout.abort();
      expect((await screen.findByRole("alert")).textContent).toContain(
        "Cannot verify your session",
      );
      expect(screen.queryByRole("status")).toBeNull();
      expect(
        screen.getByRole("link", { name: "Try again" }).getAttribute("href"),
      ).toBe(destination);
      expect(send).toHaveBeenCalledOnce();
    } finally {
      timeout.abort();
      history.replaceState(null, "", "/");
      document.body.replaceChildren();
      vi.resetModules();
    }
  },
);

it("keeps the versioned demo and live appearance keys separate", async () => {
  const { preferenceKey } = await import("./preferences.js");
  expect(preferenceKey("live")).not.toBe(preferenceKey("fixture"));
});

const csrf = "a".repeat(43);
const transports: ReturnType<typeof createSessionFetch>[] = [];
function browser(onExpired = vi.fn()) {
  const transport = createSessionFetch(onExpired);
  transports.push(transport);
  return transport;
}
afterEach(() => {
  cleanup();
  for (const transport of transports.splice(0)) transport.dispose();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
  localStorage.clear();
  sessionStorage.clear();
});
const bootstrap = () => Response.json({ mode: "google", csrf });
const noContent = () => new Response(null, { status: 204 });
const viewer = {
  email: "alex@example.test",
  name: "Alex Doe",
  picture: "https://lh3.googleusercontent.com/a/fixture=s96-c",
};

it("T03 · Dane konta i granica sesji — exposes only validated display data in memory until invalidation", async () => {
  vi.stubGlobal(
    "fetch",
    vi
      .fn<typeof fetch>()
      .mockResolvedValueOnce(
        Response.json({
          mode: "google",
          csrf,
          viewer: { ...viewer, extra: true },
        }),
      )
      .mockResolvedValueOnce(new Response(null, { status: 401 })),
  );
  const session = browser();
  expect(session.viewer()).toBeNull();
  expect(await session.bootstrap()).toBe("google");
  expect(session.viewer()).toEqual(viewer);
  expect(localStorage.length).toBe(0);
  expect(sessionStorage.length).toBe(0);
  await expect(session("/api/operator/issues")).rejects.toThrow();
  expect(session.viewer()).toBeNull();
});

it("T03 · Dane konta i granica sesji — a verified address alone is sufficient and disposal clears it", async () => {
  const minimal = { email: viewer.email, name: null, picture: null };
  vi.stubGlobal(
    "fetch",
    vi
      .fn<typeof fetch>()
      .mockResolvedValueOnce(
        Response.json({ mode: "google", csrf, viewer: minimal }),
      ),
  );
  const session = browser();
  await session.bootstrap();
  expect(session.viewer()).toEqual(minimal);
  session.dispose();
  expect(session.viewer()).toBeNull();
});

it.each([
  undefined,
  null,
  123,
  {},
  { ...viewer, email: "not-an-email" },
  { ...viewer, name: false },
  { ...viewer, name: "Alex\u202eDoe" },
  { ...viewer, picture: ["invalid"] },
  {
    ...viewer,
    picture: "https://lh3.googleusercontent.com.example.test/a/fixture",
  },
  {
    ...viewer,
    picture: "https://lh3.googleusercontent.com@example.test/a/fixture",
  },
])(
  "T03 · Dane konta i granica sesji — absent or malformed display data never blocks the queue (#%#)",
  async (invalid) => {
    vi.stubGlobal(
      "fetch",
      vi
        .fn<typeof fetch>()
        .mockResolvedValueOnce(
          Response.json({ mode: "google", csrf, viewer: invalid }),
        )
        .mockResolvedValueOnce(Response.json({ items: [] })),
    );
    const session = browser();
    expect(await session.bootstrap()).toBe("google");
    expect(session.viewer()).toBeNull();
    expect((await session("/api/operator/issues")).status).toBe(200);
  },
);

it("requires a real bootstrap response before API access and keeps local mode explicit", async () => {
  const send = vi
    .fn<typeof fetch>()
    .mockResolvedValueOnce(new Response("<html>"))
    .mockResolvedValueOnce(Response.json({ mode: "local", viewer }))
    .mockResolvedValueOnce(noContent());
  vi.stubGlobal("fetch", send);
  await expect(browser().bootstrap()).rejects.toThrow();
  const local = browser();
  expect(await local.bootstrap()).toBe("local");
  expect(local.viewer()).toBeNull();
  await local("/api/issues/1", { method: "DELETE" });
  expect(new Headers(send.mock.calls[2]![1]?.headers).has("x-csrf-token")).toBe(
    false,
  );
  expect(send.mock.calls.map(([url]) => url)).toEqual([
    "/auth/session",
    "/auth/session",
    "/api/issues/1",
  ]);
});

it("sends CSRF only for same-origin writes, retaining If-Match and the distinct project grant", async () => {
  const send = vi
    .fn<typeof fetch>()
    .mockResolvedValueOnce(bootstrap())
    .mockResolvedValueOnce(noContent())
    .mockResolvedValueOnce(new Response(null, { status: 403 }))
    .mockResolvedValueOnce(Response.json({}));
  vi.stubGlobal("fetch", send);
  const transport = browser();
  expect(await transport.bootstrap()).toBe("google");
  const api = createApiClient(transport, "google");
  const match = '"' + "d".repeat(43) + '"';
  expect(await api.mutateIssue("delete", 7, match)).toBe("confirmed");
  await api.createProject(
    { slug: "demo", name: "Demo" },
    "f".repeat(64),
    "attempt",
    new AbortController().signal,
  );
  await transport("/api/operator/issues");
  await expect(
    transport("https://other.test/", { method: "POST" }),
  ).rejects.toThrow();
  expect(send).toHaveBeenCalledTimes(4);
  for (const [, init] of send.mock.calls)
    expect(init).toMatchObject({
      mode: "same-origin",
      credentials: "same-origin",
      cache: "no-store",
      redirect: "error",
    });
  const [, del, project, read] = send.mock.calls.map(
    ([, init]) => new Headers(init?.headers),
  );
  expect(del!.get("if-match")).toBe(match);
  expect(del!.get("x-csrf-token")).toBe(csrf);
  expect(project!.get("x-sentrybox-provision-token")).toBe("f".repeat(64));
  expect(project!.has("authorization")).toBe(false);
  expect(read!.has("x-csrf-token")).toBe(false);
  expect(localStorage.length).toBe(0);
  expect(sessionStorage.length).toBe(0);
});
it("refreshes stale CSRF for the next deliberate action without replaying the first write", async () => {
  const replacement = "b".repeat(43);
  const send = vi
    .fn<typeof fetch>()
    .mockResolvedValueOnce(bootstrap())
    .mockResolvedValueOnce(
      new Response(null, {
        status: 403,
        headers: { "x-csrf-refresh": "required" },
      }),
    )
    .mockResolvedValueOnce(Response.json({ mode: "google", csrf: replacement }))
    .mockResolvedValueOnce(noContent());
  vi.stubGlobal("fetch", send);
  const onExpired = vi.fn();
  const transport = browser(onExpired);
  await transport.bootstrap();
  expect((await transport("/api/issues/1", { method: "DELETE" })).status).toBe(
    403,
  );
  expect(send.mock.calls.map(([url]) => url)).toEqual([
    "/auth/session",
    "/api/issues/1",
    "/auth/session",
  ]);
  await transport("/auth/activity", { method: "POST" });
  expect(new Headers(send.mock.calls[3]![1]?.headers).get("x-csrf-token")).toBe(
    replacement,
  );
  expect(onExpired).not.toHaveBeenCalled();
});
it.each(["read", "refresh"] as const)(
  "T03 · a changed session on %s invalidates the old tab before returning new data without replay",
  async (step) => {
    const view = "a".repeat(43);
    const send = vi
      .fn<typeof fetch>()
      .mockResolvedValueOnce(
        Response.json(
          { mode: "google", csrf, viewer },
          { headers: { "x-session-view": view } },
        ),
      );
    if (step === "refresh")
      send.mockResolvedValueOnce(
        new Response(null, {
          status: 403,
          headers: { "x-csrf-refresh": "required" },
        }),
      );
    send.mockResolvedValueOnce(
      new Response(null, {
        status: 403,
        headers: { "x-session-changed": "1" },
      }),
    );
    vi.stubGlobal("fetch", send);
    const closed = vi.fn();
    const transport = browser(closed);
    await transport.bootstrap();
    localStorage.setItem("sentrybox.v1.live", "previous");
    sessionStorage.setItem("sentrybox.project-create.v1.pending", "previous");
    const path = step === "read" ? "/api/projects" : "/api/issues/1/resolve";
    await expect(
      transport(path, { method: step === "read" ? "GET" : "POST" }),
    ).rejects.toThrow();
    expect(closed).toHaveBeenCalledExactlyOnceWith("changed");
    expect(transport.invalidated.aborted).toBe(true);
    expect(transport.viewer()).toBeNull();
    expect(localStorage.length).toBe(0);
    expect(sessionStorage.length).toBe(0);
    await expect(transport("/api/projects")).rejects.toThrow();
    expect(send.mock.calls.map(([url]) => url)).toEqual(
      step === "read"
        ? ["/auth/session", path]
        : ["/auth/session", path, "/auth/session"],
    );
    for (const [, init] of send.mock.calls.slice(1))
      expect(new Headers(init?.headers).get("x-session-view") === view).toBe(
        true,
      );
  },
);

it.each(["read", "write", "refresh", "logout"] as const)(
  "T02.1 drops the old document on verified renewal during %s without replay",
  async (step) => {
    const send = vi
      .fn<typeof fetch>()
      .mockResolvedValueOnce(
        Response.json(
          { mode: "google", csrf, viewer },
          { headers: { "x-session-view": "v".repeat(43) } },
        ),
      );
    if (step === "refresh")
      send.mockResolvedValueOnce(
        new Response(null, {
          status: 403,
          headers: { "x-csrf-refresh": "required" },
        }),
      );
    send.mockResolvedValueOnce(
      new Response(null, {
        status: 403,
        headers: { "x-session-changed": "1", "x-session-renewed": "1" },
      }),
    );
    vi.stubGlobal("fetch", send);
    const closed = vi.fn();
    const transport = browser(closed);
    await transport.bootstrap();
    sessionStorage.setItem("sentrybox.project-create.v1.pending", "previous");
    const path = step === "read" ? "/api/projects" : "/api/issues/1/resolve";
    await expect(
      step === "logout"
        ? transport.logout(false)
        : transport(path, { method: step === "read" ? "GET" : "POST" }),
    ).rejects.toThrow();
    expect(closed).toHaveBeenCalledExactlyOnceWith(
      step === "logout" ? "changed" : "renewed",
    );
    expect(transport.invalidated.aborted).toBe(true);
    expect(transport.viewer()).toBeNull();
    expect(sessionStorage.length).toBe(0);
    await expect(transport("/api/projects")).rejects.toThrow();
    expect(send.mock.calls.map(([url]) => url)).toEqual([
      "/auth/session",
      step === "logout" ? "/auth/logout" : path,
      ...(step === "refresh" ? ["/auth/session"] : []),
    ]);
  },
);

it.each([false, true])(
  "T03 · stale logout (all=%s) cannot refresh or retry against the new session",
  async (all) => {
    const view = "a".repeat(43);
    const send = vi
      .fn<typeof fetch>()
      .mockResolvedValueOnce(
        Response.json(
          { mode: "google", csrf, viewer },
          { headers: { "x-session-view": view } },
        ),
      )
      .mockResolvedValueOnce(
        new Response(null, {
          status: 403,
          headers: { "x-session-changed": "1" },
        }),
      );
    vi.stubGlobal("fetch", send);
    const closed = vi.fn();
    const transport = browser(closed);
    await transport.bootstrap();
    await expect(transport.logout(all)).rejects.toThrow();
    expect(transport.viewer()).toBeNull();
    expect(
      new Headers(send.mock.calls[1]![1]?.headers).get("x-session-view") ===
        view,
    ).toBe(true);
    expect(closed).toHaveBeenCalledExactlyOnceWith("changed");
    await expect(transport.logout(all)).rejects.toThrow();
    expect(send.mock.calls.map(([url]) => url)).toEqual([
      "/auth/session",
      all ? "/auth/logout-all" : "/auth/logout",
    ]);
    expect(localStorage.length).toBe(0);
  },
);

it("T03 · a refreshed bootstrap never adopts another login in the existing tab", async () => {
  const send = vi
    .fn<typeof fetch>()
    .mockResolvedValueOnce(
      Response.json(
        { mode: "google", csrf, viewer },
        { headers: { "x-session-view": "a".repeat(43) } },
      ),
    )
    .mockResolvedValueOnce(
      new Response(null, {
        status: 403,
        headers: { "x-csrf-refresh": "required" },
      }),
    )
    .mockResolvedValueOnce(
      Response.json(
        {
          mode: "google",
          csrf: "b".repeat(43),
          viewer: { ...viewer, email: "other@example.test" },
        },
        { headers: { "x-session-view": "b".repeat(43) } },
      ),
    );
  vi.stubGlobal("fetch", send);
  const closed = vi.fn();
  const transport = browser(closed);
  await transport.bootstrap();
  await expect(
    transport("/api/issues/1", { method: "DELETE" }),
  ).rejects.toThrow();
  expect(transport.viewer()).toBeNull();
  expect(closed).toHaveBeenCalledExactlyOnceWith("changed");
  expect(send.mock.calls.map(([url]) => url)).toEqual([
    "/auth/session",
    "/api/issues/1",
    "/auth/session",
  ]);
});
it("aborts pending downloads, clears private data and stops late reads after a polling 401", async () => {
  const late = Promise.withResolvers<Response>();
  const send = vi
    .fn<typeof fetch>()
    .mockResolvedValueOnce(bootstrap())
    .mockReturnValueOnce(late.promise)
    .mockResolvedValueOnce(new Response(null, { status: 401 }));
  vi.stubGlobal("fetch", send);
  const expired = vi.fn();
  const transport = browser(expired);
  await transport.bootstrap();
  localStorage.setItem("sentrybox.v1.live", "private");
  localStorage.setItem("sentrybox.v1.fixture", "demo");
  sessionStorage.setItem("sentrybox.project-create.v1.pending", "pending");
  const download = createApiClient(transport, "google").issueDownload(7);
  if (!("createBlob" in download)) throw new Error("Unmanaged download");
  const result = download.createBlob();
  await waitFor(() => expect(send).toHaveBeenCalledTimes(2));
  await expect(transport("/api/operator/issues")).rejects.toThrow();
  expect(send.mock.calls[1]![1]?.signal?.aborted).toBe(true);
  late.resolve(new Response("private"));
  await expect(result).rejects.toThrow();
  await expect(transport("/api/projects")).rejects.toThrow();
  expect(send).toHaveBeenCalledTimes(3);
  expect(expired).toHaveBeenCalledExactlyOnceWith("expired");
  expect(localStorage.getItem("sentrybox.v1.live")).toBeNull();
  expect(localStorage.getItem("sentrybox.v1.fixture")).toBe("demo");
  expect(
    sessionStorage.getItem("sentrybox.project-create.v1.pending"),
  ).toBeNull();
});

it("keeps the account theme and shared views when clearing browser preferences", async () => {
  expect(
    savePreferences("operator", {
      ...readPreferences("live"),
      shortcuts: false,
    }),
  ).toBe(true);
  const key = "sentrybox.v1.operator";
  const previous = localStorage.getItem(key);
  expect(previous).not.toBeNull();
  const scope = "sentrybox.browser-scope.v1.test-viewer";
  const legacy = "sentrybox.browser-legacy-views.v1.test-viewer";
  localStorage.setItem(scope, "scope=all");
  localStorage.setItem(legacy, "[]");
  const saveLibrary = vi.fn();
  const saveAccount = vi.fn();
  render(
    <App
      api={createFixtureApi()}
      logout={vi.fn()}
      accountPreferences={{
        accountKey: "test-viewer",
        initial: { theme: "dark", expanded: true, lastScope: null },
        savePreferences: saveAccount,
        library: {
          loadLibrary: async () => ({
            revision: 1,
            views: [
              { name: "Team inbox", params: "scope=all", includeText: false },
            ],
            favourites: [],
          }),
          saveLibrary,
        },
      }}
    />,
  );
  fireEvent.click(screen.getByRole("button", { name: /^Account menu\b/ }));
  fireEvent.click(screen.getByRole("button", { name: "Appearance" }));
  const dialog = within(screen.getByRole("dialog", { name: "Settings" }));
  expect(
    dialog.getByRole("button", { name: "Preferences", pressed: true }),
  ).toBeDefined();
  expect(
    dialog.getByText(
      /This browser remembers your project selection\. .*Shared views and favourites stay on your account\./,
    ),
  ).toBeDefined();
  const clear = dialog.getByRole("button", { name: "Clear local preferences" });
  clear.focus();
  fireEvent.click(clear);
  const warning = screen.getByRole("dialog", {
    name: "Clear local preferences?",
  });
  expect(
    within(warning).getByText(
      /Shared views and favourites stay on your account/,
    ),
  ).toBeTruthy();
  expect(
    within(warning).getByText(/older views for import are kept/),
  ).toBeTruthy();
  fireEvent.click(within(warning).getByRole("button", { name: "Cancel" }));
  expect(document.activeElement).toBe(clear);
  expect(localStorage.getItem(key)).toBe(previous);
  fireEvent.click(clear);
  fireEvent.click(screen.getByRole("button", { name: "Confirm clearing" }));
  expect(localStorage.getItem(key)).toBeNull();
  expect(localStorage.getItem(scope)).toBe("scope=all");
  expect(localStorage.getItem(legacy)).toBe("[]");
  expect(
    dialog.getByRole("radio", { name: "Dark", checked: true }),
  ).toBeDefined();
  fireEvent.click(dialog.getByRole("button", { name: "Close settings" }));
  fireEvent.click(await screen.findByRole("button", { name: "Saved views" }));
  expect(
    await screen.findByRole("button", { name: "Open Team inbox" }),
  ).toBeDefined();
  expect(saveLibrary).not.toHaveBeenCalled();
  expect(saveAccount).not.toHaveBeenCalled();
});
const logoutPrompt = "Log out of SentryBox on all devices, including this one?";
function openSessions() {
  fireEvent.click(screen.getByRole("button", { name: /^Account menu\b/ }));
  expect(
    screen.queryByRole("button", { name: "Log out everywhere" }),
  ).toBeNull();
  fireEvent.click(screen.getByRole("button", { name: "Settings" }));
  fireEvent.click(screen.getByRole("button", { name: "Sessions" }));
  return screen.getByRole("button", { name: "Log out everywhere" });
}
function confirmation() {
  return within(screen.getByRole("dialog", { name: logoutPrompt }));
}

it("T05 · Rozdzielenie dwóch wylogowań — cancellation and repeated confirmation", () => {
  let logoutAllCalls = 0;
  render(
    <App
      api={createFixtureApi()}
      logout={async (all) => {
        if (all) logoutAllCalls++;
      }}
    />,
  );
  const trigger = openSessions();
  fireEvent.click(trigger);
  expect(logoutAllCalls).toBe(0);
  expect(screen.getByText("Current session")).toBeDefined();
  const cancel = confirmation().getByRole("button", { name: "Cancel" });
  expect(document.activeElement).toBe(cancel);
  fireEvent.click(cancel);
  expect(document.activeElement).toBe(trigger);
  fireEvent.click(trigger);
  fireEvent(
    screen.getByRole("dialog", { name: logoutPrompt }),
    new Event("cancel", { cancelable: true }),
  );
  expect(document.activeElement).toBe(trigger);
  expect(logoutAllCalls).toBe(0);
  fireEvent.click(trigger);
  const confirm = confirmation().getByRole("button", {
    name: "Log out everywhere",
  });
  act(() => {
    confirm.click();
    confirm.click();
  });
  expect(logoutAllCalls).toBe(1);
  expect(screen.queryByRole("button")).toBeNull();
});

it.each([
  ["Log out", "/auth/logout"],
  ["Log out everywhere", "/auth/logout-all"],
])(
  "wires %s to session revocation and closes other tabs",
  async (label, path) => {
    const send = vi
      .fn<typeof fetch>()
      .mockResolvedValueOnce(bootstrap())
      .mockResolvedValueOnce(bootstrap())
      .mockResolvedValueOnce(noContent());
    vi.stubGlobal("fetch", send);
    const first = vi.fn(),
      other = vi.fn();
    const transport = browser(first);
    await transport.bootstrap();
    await browser(other).bootstrap();
    render(<App api={createFixtureApi()} logout={transport.logout} />);
    fireEvent.click(screen.getByRole("button", { name: /^Account menu\b/ }));
    if (label === "Log out everywhere") {
      expect(screen.queryByRole("button", { name: label })).toBeNull();
      fireEvent.click(screen.getByRole("button", { name: "Settings" }));
      expect(
        screen.getByText(/Account details unavailable. Sign in again/),
      ).toBeDefined();
      fireEvent.click(screen.getByRole("button", { name: "Sessions" }));
    }
    fireEvent.click(screen.getByRole("button", { name: label }));
    if (label === "Log out everywhere") {
      expect(send).toHaveBeenCalledTimes(2);
      fireEvent.click(confirmation().getByRole("button", { name: label }));
    }
    await waitFor(() => expect(first).toHaveBeenCalledOnce());
    await waitFor(() =>
      expect(other).toHaveBeenCalledExactlyOnceWith("logout"),
    );
    expect(first).toHaveBeenCalledExactlyOnceWith("logout");
    expect(send.mock.calls[2]![0]).toBe(path);
    const init = send.mock.calls[2]![1]!;
    expect(init.method).toBe("POST");
    expect(init.body).toBe("{}");
    expect(new Headers(init.headers).get("x-csrf-token")).toBe(csrf);
  },
);

it("ignores polling and synthetic or hidden interactions and throttles trusted activity", async () => {
  const send = vi
    .fn<typeof fetch>()
    .mockResolvedValueOnce(bootstrap())
    .mockImplementation(async () => noContent());
  vi.stubGlobal("fetch", send);
  const listeners = vi.spyOn(window, "addEventListener");
  const transport = browser();
  await transport.bootstrap();
  await transport("/api/operator/issues");
  window.dispatchEvent(new Event("pointerdown"));
  const activity = listeners.mock.calls.find(
    ([key]) => key === "pointerdown",
  )?.[1] as EventListener;
  const time = vi.spyOn(Date, "now").mockReturnValue(120000);
  const visibility = vi
    .spyOn(document, "visibilityState", "get")
    .mockReturnValue("hidden");
  const interact = () => activity({ isTrusted: true } as Event);
  interact();
  visibility.mockReturnValue("visible");
  interact();
  interact();
  await waitFor(() => expect(send).toHaveBeenCalledTimes(3));
  time.mockReturnValue(180000);
  interact();
  await waitFor(() => expect(send).toHaveBeenCalledTimes(4));
  expect(send.mock.calls.map(([path]) => path)).toEqual([
    "/auth/session",
    "/api/operator/issues",
    "/auth/activity",
    "/auth/activity",
  ]);
});

it("keeps sign-out available for an explicit retry after a failed POST", async () => {
  const send = vi
    .fn<typeof fetch>()
    .mockResolvedValueOnce(bootstrap())
    .mockRejectedValueOnce(new Error("offline"))
    .mockResolvedValueOnce(noContent());
  vi.stubGlobal("fetch", send);
  const expired = vi.fn();
  const transport = browser(expired);
  await transport.bootstrap();
  render(<App api={createFixtureApi()} logout={transport.logout} />);
  fireEvent.click(screen.getByRole("button", { name: /^Account menu\b/ }));
  fireEvent.click(screen.getByRole("button", { name: "Log out" }));
  const alert = await screen.findByRole("alert");
  expect(alert.textContent).toBe("Sign-out could not be confirmed");
  expect(
    screen.queryByRole("link", { name: "Skip to main content" }),
  ).toBeNull();
  expect(expired).not.toHaveBeenCalled();
  expect(send).toHaveBeenCalledTimes(2);
  fireEvent.click(screen.getByRole("button", { name: "Retry" }));
  await waitFor(() =>
    expect(expired).toHaveBeenCalledExactlyOnceWith("logout"),
  );
  expect(send.mock.calls.map(([url]) => url)).toEqual([
    "/auth/session",
    "/auth/logout",
    "/auth/logout",
  ]);
});

it.each([204, 401])(
  "T05 · a stalled global logout requires explicit retry, then handles %i",
  async (status) => {
    const timeout = new AbortController();
    const send = vi
      .fn<typeof fetch>()
      .mockResolvedValueOnce(bootstrap())
      .mockImplementationOnce(
        async (_input, options) =>
          new Promise((_, reject) => {
            options!.signal!.addEventListener("abort", () =>
              reject(new Error("timeout")),
            );
          }),
      )
      .mockResolvedValueOnce(new Response(null, { status }));
    vi.stubGlobal("fetch", send);
    const expired = vi.fn();
    const transport = browser(expired);
    await transport.bootstrap();
    const deadline = vi
      .spyOn(AbortSignal, "timeout")
      .mockReturnValueOnce(timeout.signal);
    render(<App api={createFixtureApi()} logout={transport.logout} />);
    fireEvent.click(openSessions());
    fireEvent.click(
      confirmation().getByRole("button", { name: "Log out everywhere" }),
    );
    await waitFor(() => expect(send).toHaveBeenCalledTimes(2));
    expect(deadline).toHaveBeenCalledWith(15_000);
    expect(screen.getByRole("status").textContent).toBe("Signing out…");
    expect(screen.queryByRole("button")).toBeNull();
    timeout.abort();
    expect(send.mock.calls[1]![1]?.signal?.aborted).toBe(true);
    expect((await screen.findByRole("alert")).textContent).toBe(
      "Sign-out could not be confirmed",
    );
    expect(expired).not.toHaveBeenCalled();
    expect(send).toHaveBeenCalledTimes(2);
    fireEvent.click(screen.getByRole("button", { name: "Retry" }));
    await waitFor(() =>
      expect(expired).toHaveBeenCalledExactlyOnceWith(
        status === 204 ? "logout" : "expired",
      ),
    );
    expect(send.mock.calls.map(([url]) => url)).toEqual([
      "/auth/session",
      "/auth/logout-all",
      "/auth/logout-all",
    ]);
    if (status === 401) {
      await expect(transport.logout(true)).rejects.toThrow();
      expect(send).toHaveBeenCalledTimes(3);
    }
  },
);

it("discards a session bootstrap racing logout in another tab", async () => {
  const late = Promise.withResolvers<Response>();
  const send = vi
    .fn<typeof fetch>()
    .mockResolvedValueOnce(bootstrap())
    .mockReturnValueOnce(late.promise)
    .mockResolvedValueOnce(noContent());
  vi.stubGlobal("fetch", send);
  const expired = vi.fn();
  const first = browser();
  await first.bootstrap();
  const second = browser(expired);
  const pending = second.bootstrap();
  await first.logout(false);
  await waitFor(() =>
    expect(expired).toHaveBeenCalledExactlyOnceWith("logout"),
  );
  late.resolve(Response.json({ mode: "google", csrf, viewer }));
  await expect(pending).rejects.toThrow();
  expect(second.viewer()).toBeNull();
});

it("T02 · Powrót po wygaśnięciu — a 401 during bootstrap tells the other tab why it closed", async () => {
  const send = vi
    .fn<typeof fetch>()
    .mockResolvedValueOnce(bootstrap())
    .mockResolvedValueOnce(new Response(null, { status: 401 }));
  vi.stubGlobal("fetch", send);
  const first = vi.fn(),
    second = vi.fn();
  const active = browser(first);
  await active.bootstrap();
  await expect(browser(second).bootstrap()).rejects.toThrow();
  expect(second).toHaveBeenCalledExactlyOnceWith("expired");
  await waitFor(() => expect(first).toHaveBeenCalledExactlyOnceWith("expired"));
  await expect(active("/api/projects")).rejects.toThrow();
  expect(send).toHaveBeenCalledTimes(2);
});

it("T02 · Powrót po wygaśnięciu — the storage listener accepts only session end reasons", async () => {
  vi.stubGlobal("BroadcastChannel", undefined);
  const closed = vi.fn();
  browser(closed);
  const notify = (newValue: string | null) =>
    window.dispatchEvent(
      new StorageEvent("storage", {
        key: "sentrybox.logout",
        newValue,
      }),
    );
  notify(null);
  notify("unexpected");
  expect(closed).not.toHaveBeenCalled();
  notify("expired");
  expect(closed).toHaveBeenCalledExactlyOnceWith("expired");
});

it("T02 · Powrót po wygaśnięciu — a forbidden mutation neither ends the session nor retries the write", async () => {
  const send = vi
    .fn<typeof fetch>()
    .mockResolvedValueOnce(bootstrap())
    .mockResolvedValueOnce(new Response(null, { status: 403 }))
    .mockResolvedValueOnce(Response.json({}));
  vi.stubGlobal("fetch", send);
  const expired = vi.fn();
  const transport = browser(expired);
  await transport.bootstrap();
  expect(
    (await transport("/api/issues/41/resolve", { method: "POST" })).status,
  ).toBe(403);
  expect((await transport("/api/projects")).status).toBe(200);
  expect(send.mock.calls.map(([url]) => url)).toEqual([
    "/auth/session",
    "/api/issues/41/resolve",
    "/api/projects",
  ]);
  expect(expired).not.toHaveBeenCalled();
});

it.each([204, 503])(
  "T02 · Powrót po wygaśnięciu — a peer 401 before logout response %i closes only after confirmation or failure",
  async (status) => {
    const delayed = Promise.withResolvers<Response>();
    const send = vi
      .fn<typeof fetch>()
      .mockResolvedValueOnce(bootstrap())
      .mockResolvedValueOnce(bootstrap())
      .mockReturnValueOnce(delayed.promise)
      .mockResolvedValueOnce(new Response(null, { status: 401 }));
    vi.stubGlobal("fetch", send);
    const closed = vi.fn(),
      other = vi.fn();
    const first = browser(closed),
      peer = browser(other);
    await first.bootstrap();
    await peer.bootstrap();
    localStorage.setItem("sentrybox.v1.live", "private");
    const pending = first.logout(false);
    await waitFor(() => expect(send).toHaveBeenCalledTimes(3));
    await expect(peer("/api/projects")).rejects.toThrow();
    expect(localStorage.getItem("sentrybox.v1.live")).toBeNull();
    expect(other).not.toHaveBeenCalled();
    await expect(peer("/api/projects")).rejects.toThrow();
    expect(send).toHaveBeenCalledTimes(4);
    delayed.resolve(new Response(null, { status }));
    if (status === 204) await pending;
    else await expect(pending).rejects.toThrow("Sign-out was not confirmed");
    const reason = status === 204 ? "logout" : "expired";
    await waitFor(() => expect(other).toHaveBeenCalledExactlyOnceWith(reason));
    await waitFor(() => expect(closed).toHaveBeenCalledExactlyOnceWith(reason));
    expect(localStorage.length).toBe(0);
  },
);

it("T02 · Powrót po wygaśnięciu — failed logout leaves later expiry independent", async () => {
  const send = vi
    .fn<typeof fetch>()
    .mockResolvedValueOnce(bootstrap())
    .mockResolvedValueOnce(bootstrap())
    .mockRejectedValueOnce(new Error("offline"))
    .mockResolvedValueOnce(new Response(null, { status: 401 }));
  vi.stubGlobal("fetch", send);
  const first = browser(),
    other = vi.fn(),
    peer = browser(other);
  await first.bootstrap();
  await peer.bootstrap();
  await expect(first.logout(true)).rejects.toThrow("offline");
  expect(localStorage.length).toBe(0);
  await expect(peer("/api/projects")).rejects.toThrow();
  await waitFor(() => expect(other).toHaveBeenCalledExactlyOnceWith("expired"));
});

it("T02 · Powrót po wygaśnięciu — disposing a pending logout clears its marker", async () => {
  const delayed = Promise.withResolvers<Response>();
  const send = vi
    .fn<typeof fetch>()
    .mockResolvedValueOnce(bootstrap())
    .mockReturnValueOnce(delayed.promise);
  vi.stubGlobal("fetch", send);
  const transport = browser();
  await transport.bootstrap();
  const logout = transport.logout(false);
  await waitFor(() => expect(send).toHaveBeenCalledTimes(2));
  transport.dispose();
  delayed.reject(new Error("closed"));
  await expect(logout).rejects.toThrow();
  expect(localStorage.length).toBe(0);
});

it("T02 · Powrót po wygaśnięciu — an abandoned logout cannot leave a 401 waiting past its deadline", async () => {
  vi.useFakeTimers();
  try {
    vi.stubGlobal("BroadcastChannel", undefined);
    vi.stubGlobal(
      "fetch",
      vi
        .fn<typeof fetch>()
        .mockResolvedValueOnce(bootstrap())
        .mockResolvedValueOnce(new Response(null, { status: 401 })),
    );
    const closed = vi.fn();
    const peer = browser(closed);
    await peer.bootstrap();
    localStorage.setItem(
      "sentrybox.logout",
      "pending:" + (Date.now() + 15_000),
    );
    await expect(peer("/api/projects")).rejects.toThrow();
    expect(peer.invalidated.aborted).toBe(true);
    vi.advanceTimersByTime(14_999);
    expect(closed).not.toHaveBeenCalled();
    vi.advanceTimersByTime(1);
    expect(closed).toHaveBeenCalledExactlyOnceWith("expired");
    expect(localStorage.length).toBe(0);
  } finally {
    vi.useRealTimers();
  }
});

function grantCleanupLock() {
  vi.stubGlobal("navigator", {
    locks: {
      async request(
        _name: string,
        _options: unknown,
        run: () => Promise<void>,
      ) {
        await run();
      },
    },
  });
}

it("T07 · confirms cleanup only after the session body and local deletion, using the active view and protected transport", async () => {
  grantCleanupLock();
  const view = "v".repeat(43);
  const changed = () =>
    Response.json(
      { mode: "google", csrf },
      { headers: { "x-session-changed": "1", "x-session-view": view } },
    );
  const send = vi
    .fn<typeof fetch>()
    .mockResolvedValueOnce(new Response("{", { headers: changed().headers }))
    .mockResolvedValueOnce(changed())
    .mockImplementationOnce(async (_url, init) => {
      expect(localStorage.getItem("sentrybox.v1.operator")).toBe("previous");
      expect(new Headers(init?.headers).get("x-session-view") === view).toBe(
        true,
      );
      return changed();
    })
    .mockImplementationOnce(async () => {
      expect(localStorage.getItem("sentrybox.v1.operator")).toBeNull();
      return noContent();
    });
  vi.stubGlobal("fetch", send);
  localStorage.setItem("sentrybox.v1.operator", "previous");
  const interrupted = browser();
  await expect(interrupted.bootstrap()).rejects.toThrow();
  interrupted.dispose();
  expect(send).toHaveBeenCalledTimes(1);
  const next = browser();
  expect(await next.bootstrap()).toBe("google");
  expect(send.mock.calls.map(([url]) => url)).toEqual([
    "/auth/session",
    "/auth/session",
    "/auth/session",
    "/auth/session/ready",
  ]);
  const [, init] = send.mock.calls[3]!;
  expect(init).toMatchObject({
    method: "POST",
    cache: "no-store",
    mode: "same-origin",
    credentials: "same-origin",
    body: "{}",
  });
  const headers = new Headers(init?.headers);
  expect(headers.get("x-session-view") === view).toBe(true);
  expect(headers.get("x-csrf-token") === csrf).toBe(true);
});

it("T07 · a blocked cleanup stays unacknowledged without invalidating the same session on CSRF refresh", async () => {
  grantCleanupLock();
  const response = () =>
    Response.json(
      { mode: "google", csrf },
      {
        headers: { "x-session-changed": "1", "x-session-view": "v".repeat(43) },
      },
    );
  const send = vi
    .fn<typeof fetch>()
    .mockResolvedValueOnce(response())
    .mockResolvedValueOnce(response())
    .mockResolvedValueOnce(
      new Response(null, {
        status: 403,
        headers: { "x-csrf-refresh": "required" },
      }),
    )
    .mockResolvedValueOnce(response())
    .mockResolvedValueOnce(noContent());
  vi.stubGlobal("fetch", send);
  const remove = Storage.prototype.removeItem;
  vi.spyOn(Storage.prototype, "removeItem").mockImplementation(function (
    this: Storage,
    key: string,
  ) {
    if (key === "sentrybox.v1.operator") throw new Error("blocked");
    remove.call(this, key);
  });
  const closed = vi.fn();
  const client = browser(closed);
  expect(await client.bootstrap()).toBe("google");
  expect(client.browserStorage()).toBe(false);
  await expect(client.savePreferences({ theme: "dark" })).rejects.toThrow(
    "Preferences not saved",
  );
  await client.savePreferences({ theme: "light" });
  expect(closed).not.toHaveBeenCalled();
  expect(client.browserStorage()).toBe(false);
  expect(send.mock.calls.map(([url]) => url)).toEqual([
    "/auth/session",
    "/auth/session",
    "/auth/preferences",
    "/auth/session",
    "/auth/preferences",
  ]);
});

it("T07 · suspends browser reads and writes while a peer session change is being checked", async () => {
  vi.stubGlobal("BroadcastChannel", undefined);
  const same = () =>
    Response.json(
      { mode: "google", csrf },
      { headers: { "x-session-view": "v".repeat(43) } },
    );
  const reply = Promise.withResolvers<Response>();
  const send = vi
    .fn<typeof fetch>()
    .mockResolvedValueOnce(same())
    .mockReturnValueOnce(reply.promise);
  vi.stubGlobal("fetch", send);
  const closed = vi.fn();
  const client = browser(closed);
  await client.bootstrap();
  expect(client.browserStorage()).toBe(true);
  window.dispatchEvent(
    new StorageEvent("storage", {
      key: "sentrybox.logout",
      newValue: "changed",
    }),
  );
  expect(client.browserStorage()).toBe(false);
  reply.resolve(same());
  await waitFor(() => expect(client.browserStorage()).toBe(true));
  expect(send).toHaveBeenCalledTimes(2);
  expect(closed).not.toHaveBeenCalled();
});

it("T07 · does not mount a delayed bootstrap for the old login while a switch check is outstanding", async () => {
  vi.stubGlobal("BroadcastChannel", undefined);
  const old = Promise.withResolvers<Response>();
  const check = Promise.withResolvers<Response>();
  const send = vi
    .fn<typeof fetch>()
    .mockReturnValueOnce(old.promise)
    .mockReturnValueOnce(check.promise);
  vi.stubGlobal("fetch", send);
  const closed = vi.fn();
  const client = browser(closed);
  const mounted = vi.fn();
  const result = client.bootstrap().then(mounted);
  window.dispatchEvent(
    new StorageEvent("storage", {
      key: "sentrybox.logout",
      newValue: "changed",
    }),
  );
  old.resolve(
    Response.json(
      { mode: "google", csrf, viewer },
      { headers: { "x-session-view": "v".repeat(43) } },
    ),
  );
  await waitFor(() => expect(send).toHaveBeenCalledTimes(2));
  check.resolve(
    new Response(null, { status: 403, headers: { "x-session-changed": "1" } }),
  );
  await expect(result).rejects.toThrow();
  expect(mounted).not.toHaveBeenCalled();
  expect(closed).toHaveBeenCalledExactlyOnceWith("changed");
  expect(client.viewer()).toBeNull();
});

it("T07 · fences peer saves after a failed CSRF refresh and an account change", async () => {
  vi.stubGlobal("BroadcastChannel", undefined);
  const view = "v".repeat(43);
  const check = Promise.withResolvers<Response>();
  const send = vi
    .fn<typeof fetch>()
    .mockResolvedValueOnce(
      Response.json(
        { mode: "google", csrf, viewer },
        { headers: { "x-session-view": view } },
      ),
    )
    .mockResolvedValueOnce(
      new Response(null, {
        status: 403,
        headers: { "x-csrf-refresh": "required" },
      }),
    )
    .mockResolvedValueOnce(new Response(null, { status: 503 }))
    .mockReturnValueOnce(check.promise);
  vi.stubGlobal("fetch", send);
  const closed = vi.fn();
  const client = browser(closed);
  await client.bootstrap();
  const state = renderHook(() =>
    usePreferenceState("live", {
      initial: client.preferences(),
      savePreferences: client.savePreferences,
      browserStorage: client.browserStorage,
    }),
  );
  await expect(client.savePreferences({ theme: "dark" })).rejects.toThrow(
    "Preferences not saved",
  );
  window.dispatchEvent(
    new StorageEvent("storage", {
      key: "sentrybox.logout",
      newValue: "changed",
    }),
  );
  const key = "sentrybox.v1.operator";
  const views = [
    {
      name: "New selection",
      params: "scope=all&query=synthetic",
      includeText: true,
    },
  ];
  expect(
    savePreferences("operator", { ...readPreferences("live"), views }),
  ).toBe(true);
  const newValue = localStorage.getItem(key);
  act(() => {
    window.dispatchEvent(
      new StorageEvent("storage", { key, newValue, storageArea: localStorage }),
    );
  });
  expect(state.result.current.prefs.views).toEqual([]);
  expect(client.browserStorage()).toBe(false);
  check.resolve(
    new Response(null, { status: 403, headers: { "x-session-changed": "1" } }),
  );
  await waitFor(() =>
    expect(closed).toHaveBeenCalledExactlyOnceWith("changed"),
  );
  expect(client.viewer()).toBeNull();
  expect(localStorage.getItem(key)).toBe(newValue);
  expect(send.mock.calls.map(([url]) => url)).toEqual([
    "/auth/session",
    "/auth/preferences",
    "/auth/session",
    "/auth/session",
  ]);
  expect(
    new Headers(send.mock.calls[3]![1]?.headers).get("x-session-view") === view,
  ).toBe(true);
});

it.each(["absent", "rejected"])(
  "T07 · when the cleanup lock is %s, keep browser data inaccessible and account preferences usable",
  async (kind) => {
    vi.stubGlobal(
      "navigator",
      kind === "absent"
        ? {}
        : {
            locks: { request: () => Promise.reject(new Error("blocked")) },
          },
    );
    const key = "sentrybox.v1.operator";
    localStorage.setItem(key, "previous");
    const initial = { theme: "dark", expanded: false, lastScope: null };
    const send = vi
      .fn<typeof fetch>()
      .mockResolvedValueOnce(
        Response.json(
          { mode: "google", csrf, preferences: initial },
          {
            headers: {
              "x-session-changed": "1",
              "x-session-view": "v".repeat(43),
            },
          },
        ),
      )
      .mockResolvedValueOnce(noContent());
    vi.stubGlobal("fetch", send);
    const client = browser();
    expect(await client.bootstrap()).toBe("google");
    expect(client.browserStorage()).toBe(false);
    expect(client.preferences()).toEqual(initial);
    await client.savePreferences({ theme: "light" });
    expect(localStorage.getItem(key)).toBe("previous");
    expect(send.mock.calls.map(([url]) => url)).toEqual([
      "/auth/session",
      "/auth/preferences",
    ]);
  },
);
