import { Entry, boundedCheck, connectionMessage } from "./entry.js";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { Updates } from "./updates.js";
import { createLibraryPort, type LibraryPort } from "../api/library.js";
import { createApiClient, type OperatorApi } from "../api/client.js";
import {
  createMobileTransport,
  type MobileBridge,
  type MobileProfile,
} from "./transport.js";

export interface OperatorContext {
  api: OperatorApi;
  library: LibraryPort;
  native: MobileBridge;
  request: typeof fetch;
  profile: MobileProfile;
  online: boolean;
  lastReadAt: number | null;
  signOut(all: boolean): Promise<void>;
}

type State =
  | { kind: "checking" }
  | { kind: "offline"; reason?: string }
  | { kind: "signed-out"; pending: boolean; message?: string }
  | { kind: "signed-in"; profile: MobileProfile };

export function AccountGate({
  bridge,
  renderOperator,
}: {
  bridge: MobileBridge;
  renderOperator(context: OperatorContext): React.ReactNode;
}) {
  const [state, setState] = useState<State>({ kind: "checking" });
  const [online, setOnline] = useState(true);
  const [lastReadAt, setLastReadAt] = useState<number | null>(null);
  const [authBusy, setAuthBusy] = useState(false);
  const [updateConfigured, setUpdateConfigured] = useState(false);
  const [showUpdates, setShowUpdates] = useState(false);
  const generation = useRef(0);
  const lastActivity = useRef(0);
  const mounted = useRef(false);
  const previousAccount = useRef<string | null>(null);
  const transport = useMemo(
    () =>
      createMobileTransport(
        bridge,
        () => {
          generation.current++;
          previousAccount.current = null;
          setLastReadAt(null);
          setState({
            kind: "signed-out",
            pending: false,
            message: "Your session ended. Sign in again.",
          });
        },
        (connected) => {
          setOnline(connected);
          if (connected) setLastReadAt(Date.now());
        },
      ),
    [bridge],
  );
  const library = useMemo(
    () => createLibraryPort(transport.fetch),
    [transport],
  );
  const api = useMemo(
    () => createApiClient(transport.fetch, "google"),
    [transport],
  );

  const suspend = useCallback(() => {
    generation.current++;
    transport.suspend();
    setState({ kind: "checking" });
  }, [transport]);

  const validate = useCallback(async () => {
    transport.suspend();
    const request = ++generation.current;
    setState({ kind: "checking" });
    try {
      const { profile, pending, view } = await boundedCheck(
        bridge.getSession(),
      );
      if (!mounted.current || request !== generation.current) return;
      if (
        !profile ||
        !view ||
        !Number.isFinite(Date.parse(profile.expiresAt))
      ) {
        previousAccount.current = null;
        setLastReadAt(null);
        setState({ kind: "signed-out", pending });
        return;
      }
      if (previousAccount.current !== profile.accountKey) {
        setLastReadAt(null);
        lastActivity.current = 0;
      }
      previousAccount.current = profile.accountKey;
      transport.activate(profile.accountKey, view);
      setOnline(true);
      setState({ kind: "signed-in", profile });
    } catch (error) {
      if (!mounted.current || request !== generation.current) return;
      const code =
        error && typeof error === "object" && "code" in error
          ? error.code
          : null;
      if (code === "SIGN_IN_FAILED" || code === "ACCESS_DENIED")
        setState({
          kind: "signed-out",
          pending: false,
          message:
            code === "ACCESS_DENIED"
              ? "This account doesn’t have access. Choose your organization’s Google account."
              : "Sign-in was not completed. Try again.",
        });
      else if (code !== "SUSPENDED" || document.visibilityState !== "hidden")
        setState({ kind: "offline", reason: connectionMessage(code) });
    }
  }, [bridge, transport]);

  useEffect(() => {
    mounted.current = true;
    const resume = bridge.addListener("resumed", () => {
      void validate();
    });
    const pause = bridge.addListener("suspended", suspend);
    const visibility = () => {
      if (document.visibilityState === "hidden") suspend();
    };
    document.addEventListener("visibilitychange", visibility);
    void validate();
    return () => {
      mounted.current = false;
      generation.current++;
      transport.suspend();
      document.removeEventListener("visibilitychange", visibility);
      void resume.remove();
      void pause.remove();
    };
  }, [bridge, suspend, transport, validate]);

  useEffect(() => {
    let active = true;
    function check() {
      void bridge.checkUpdate({ manual: false }).then(
        (state) => {
          if (active) setUpdateConfigured(state.configured);
        },
        () => undefined,
      );
    }
    check();
    const resume = bridge.addListener("resumed", check);
    const timer = window.setInterval(check, 6 * 60 * 60 * 1000);
    return () => {
      active = false;
      window.clearInterval(timer);
      void resume.remove();
    };
  }, [bridge]);

  async function signIn() {
    if (authBusy) return;
    setAuthBusy(true);
    try {
      await bridge.signIn();
    } catch {
      setState({
        kind: "signed-out",
        pending: false,
        message: "Could not open the sign-in page.",
      });
    } finally {
      setAuthBusy(false);
    }
  }
  async function cancelLogin() {
    try {
      await bridge.cancelLogin();
      await validate();
    } catch {
      setState({ kind: "offline" });
    }
  }
  async function signOut(all: boolean) {
    suspend();
    previousAccount.current = null;
    setLastReadAt(null);
    try {
      await bridge.signOut({ all });
      setState({ kind: "signed-out", pending: false });
    } catch {
      setState({
        kind: "signed-out",
        pending: false,
        message:
          "Signed out on this device. Server sign-out was not confirmed.",
      });
    }
  }

  function recordActivity() {
    if (
      state.kind !== "signed-in" ||
      !online ||
      Date.now() - lastActivity.current < 60_000
    )
      return;
    lastActivity.current = Date.now();
    void transport
      .fetch("/auth/mobile/activity", {
        method: "POST",
        body: "{}",
        headers: { "Content-Type": "application/json" },
      })
      .catch(() => undefined);
  }

  if (state.kind === "signed-in")
    return (
      <div onPointerDown={recordActivity} onKeyDown={recordActivity}>
        {!online && (
          <p className="sb-connection" role="status">
            Connection unavailable.{" "}
            {lastReadAt === null
              ? "No recent data."
              : `Last verified response ${new Date(lastReadAt).toLocaleTimeString()}.`}{" "}
            <button type="button" onClick={() => void validate()}>
              Retry
            </button>
          </p>
        )}
        {renderOperator({
          api,
          library,
          native: bridge,
          request: transport.fetch,
          profile: state.profile,
          online,
          lastReadAt,
          signOut,
        })}
      </div>
    );
  const failed = state.kind === "offline";
  const checking = state.kind === "checking";
  const pending = state.kind === "signed-out" && state.pending;
  const message = state.kind === "signed-out" && state.message;
  return (
    <Entry
      title={
        failed
          ? navigator.onLine
            ? "Can’t reach SentryBox"
            : "No internet connection"
          : checking
            ? "Connecting…"
            : pending
              ? "Finish signing in"
              : "Sign in to SentryBox"
      }
      description={
        failed
          ? (state.reason ?? connectionMessage(null))
          : checking
            ? "Checking your session…"
            : pending
              ? "Continue in your browser, then return to SentryBox."
              : message ||
                "Sign in with your work account in the browser. You’ll return here when you’re done."
      }
      busy={checking}
      error={failed || !!message}
      retry={failed ? validate : undefined}
      menu={
        updateConfigured && (
          <div className="sb-entry-menu">
            <button
              type="button"
              aria-label="Updates"
              aria-expanded={showUpdates}
              className="sb-quiet"
              onClick={() => setShowUpdates((old) => !old)}
            >
              ⋮
            </button>
            {showUpdates && (
              <div className="sb-card sb-settings-list">
                <Updates native={bridge} expanded />
              </div>
            )}
          </div>
        )
      }
    >
      {state.kind === "signed-out" &&
        (pending ? (
          <button type="button" onClick={() => void cancelLogin()}>
            Cancel sign-in
          </button>
        ) : (
          <button
            type="button"
            disabled={authBusy}
            onClick={() => void signIn()}
          >
            {authBusy ? "Opening browser…" : "Sign in with Google"}
          </button>
        ))}
    </Entry>
  );
}
