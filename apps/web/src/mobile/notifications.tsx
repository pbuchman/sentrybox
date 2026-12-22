import { useCallback, useEffect, useRef, useState } from "react";
import type { MobileRoute } from "./navigation.js";
import { validTarget, type EventTargetRef } from "./targets.js";
import type { MobileBridge, PushStatus } from "./transport.js";

export interface Pair {
  project: string;
  environment: string;
}
interface Settings {
  available: Pair[];
  selected: Pair[];
  enabled: boolean;
}
const uuid = /^[a-zA-Z0-9-]{36}$/u;
const key = (pair: Pair) => JSON.stringify([pair.project, pair.environment]);
export const proposeSubscriptions = (available: readonly Pair[]) =>
  available.filter((pair) =>
    ["prod", "production"].includes(pair.environment.toLowerCase()),
  );

export async function openAlert(
  fetch: typeof globalThis.fetch,
  id: string,
  navigate: (route: MobileRoute) => void,
  signal: AbortSignal,
) {
  signal.throwIfAborted();
  if (!uuid.test(id)) return "expired";
  const response = await fetch("/api/mobile/alerts/" + id, {
    signal,
    cache: "no-store",
    redirect: "error",
  });
  signal.throwIfAborted();
  if (response.status === 410 || response.status === 404) return "expired";
  if (!response.ok || response.redirected)
    throw new Error("Could not verify the notification target");
  const value = (await response.json()) as EventTargetRef;
  signal.throwIfAborted();
  if (!validTarget(value) || typeof value.eventId !== "string")
    throw new Error("Invalid occurrence target");
  navigate({ kind: "detail", ...value });
  return "opened";
}

export function usePendingAlert(
  native: MobileBridge,
  fetch: typeof globalThis.fetch,
  navigate: (route: MobileRoute) => void,
  online: boolean,
) {
  const [message, setMessage] = useState("");
  const [attempt, setAttempt] = useState(0);
  const target = useRef(navigate);
  target.current = navigate;
  useEffect(() => {
    if (!online) return;
    const controller = new AbortController();
    const run = async () => {
      const { id } = await native.pendingAlert();
      if (!id || controller.signal.aborted) return;
      try {
        const result = await openAlert(
          fetch,
          id,
          (route) => target.current(route),
          controller.signal,
        );
        if (controller.signal.aborted) return;
        await native.finishAlert({ id });
        if (!controller.signal.aborted)
          setMessage(
            result === "expired"
              ? "This alert is no longer available for this account."
              : "",
          );
      } catch {
        if (!controller.signal.aborted)
          setMessage("Cannot verify the alert. Reconnect and retry.");
      }
    };
    void run().catch(() => {
      if (!controller.signal.aborted)
        setMessage("Cannot verify the alert. Reconnect and retry.");
    });
    return () => controller.abort();
  }, [native, fetch, online, attempt]);
  return { message, retry: () => setAttempt((i) => i + 1) };
}

export function Notifications({
  native,
  fetch,
  online,
}: {
  native: MobileBridge;
  fetch: typeof globalThis.fetch;
  online: boolean;
}) {
  const [state, setState] = useState<Settings | null>(null);
  const [status, setStatus] = useState<PushStatus | null>(null);
  const [draft, setDraft] = useState<readonly Pair[]>([]);
  const [confirm, setConfirm] = useState(false);
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState("");
  const alive = useRef(false);
  const refresh = useCallback(
    async (signal?: AbortSignal) => {
      const [response, push] = await Promise.all([
        fetch("/api/mobile/subscriptions", {
          ...(signal ? { signal } : {}),
          cache: "no-store",
          redirect: "error",
        }),
        native.pushStatus(),
      ]);
      if (!alive.current || signal?.aborted) return;
      if (!response.ok) throw new Error("Notifications unavailable");
      const settings = (await response.json()) as Settings;
      if (
        !Array.isArray(settings.available) ||
        !Array.isArray(settings.selected) ||
        typeof settings.enabled !== "boolean"
      )
        throw new Error("Invalid notifications settings");
      if (!alive.current || signal?.aborted) return;
      setStatus(push);
      setState(settings);
      setDraft(settings.selected);
    },
    [fetch, native],
  );
  useEffect(() => {
    alive.current = true;
    const controller = new AbortController();
    void refresh(controller.signal).catch(() => {
      if (!controller.signal.aborted)
        setMessage("Notification settings are unavailable.");
    });
    return () => {
      alive.current = false;
      controller.abort();
    };
  }, [refresh]);
  function toggle(pair: Pair) {
    setDraft((previous) =>
      previous.some((row) => key(row) === key(pair))
        ? previous.filter((row) => key(row) !== key(pair))
        : [...previous, pair],
    );
  }
  async function save(enable: boolean) {
    if (busy || !online) return;
    setBusy(true);
    setMessage("");
    try {
      if (enable) {
        const response = await fetch("/api/mobile/subscriptions", {
          method: "PUT",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ selected: draft }),
          redirect: "error",
        });
        if (!response.ok) throw new Error();
      }
      if (!alive.current) return;
      const result = await native.configurePush({
        enabled: enable && draft.length > 0,
      });
      if (!alive.current) return;
      setConfirm(false);
      setMessage(
        enable && draft.length > 0 && !result.registered
          ? "Preferences saved, but this device is not registered. Check Android notification settings."
          : "Notification settings saved.",
      );
      await refresh();
    } catch {
      if (alive.current)
        setMessage(
          "Could not confirm notification settings. Refresh and try again.",
        );
    } finally {
      if (alive.current) setBusy(false);
    }
  }
  const canEdit = Boolean(
    state?.enabled && status?.configured && status.supported && online,
  );
  return (
    <section className="sb-card">
      <h2>Notifications</h2>
      <p>
        New groups and regressions only. These choices do not depend on the
        project screen you are viewing.
      </p>
      {!status || !state ? (
        <p>{message || "Checking notification availability…"}</p>
      ) : !state.enabled || !status.configured ? (
        <p>Push is not configured in this build or on the private server.</p>
      ) : !status.supported ? (
        <p>Google Play services are unavailable on this device.</p>
      ) : (
        <>
          <p>
            {status.registered && status.allowed
              ? "Registered on this device."
              : status.allowed
                ? "Android permission allowed; not registered yet."
                : "Android notifications are blocked."}
          </p>
          <div className="sb-actions">
            <button
              type="button"
              className="sb-quiet"
              onClick={() => void native.notificationSettings()}
            >
              Android notification settings
            </button>
            {status.optedIn && (
              <button
                type="button"
                className="sb-quiet"
                disabled={busy || !online}
                onClick={() => void save(false)}
              >
                Disable on this device
              </button>
            )}
          </div>
          <fieldset disabled={!canEdit || busy}>
            <legend>Project and environment</legend>
            <button
              type="button"
              className="sb-quiet"
              onClick={() => setDraft(proposeSubscriptions(state.available))}
            >
              Select production labels
            </button>
            {state.available.map((pair) => (
              <label key={key(pair)} className="sb-project-item">
                <input
                  type="checkbox"
                  checked={draft.some((row) => key(row) === key(pair))}
                  onChange={() => toggle(pair)}
                />
                {pair.project} · {pair.environment}
              </label>
            ))}
          </fieldset>
          {confirm ? (
            <div role="alertdialog" aria-label="Enable notifications">
              <p>Confirm notifications for {draft.length} selected pairs.</p>
              <button
                type="button"
                disabled={!canEdit || busy}
                onClick={() => void save(true)}
              >
                Confirm notifications
              </button>
              <button
                type="button"
                className="sb-quiet"
                onClick={() => setConfirm(false)}
              >
                Cancel
              </button>
            </div>
          ) : (
            <button
              type="button"
              disabled={!canEdit || busy}
              onClick={() =>
                status.optedIn ? void save(true) : setConfirm(true)
              }
            >
              Save notification choices
            </button>
          )}
        </>
      )}
      {message && state && <p role="status">{message}</p>}
    </section>
  );
}
