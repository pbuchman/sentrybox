import { isProduction } from "./environment.js";
import { SettingTitle } from "./settings-row.js";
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
  available.filter((pair) => isProduction(pair.environment));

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
  projects,
}: {
  projects: readonly { name: string; slug: string }[];
  native: Pick<
    MobileBridge,
    "pushStatus" | "notificationSettings" | "configurePush"
  >;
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
    setMessage("");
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
  const groups = new Map<string, Pair[]>();
  for (const pair of state?.available ?? []) {
    const group = groups.get(pair.project) ?? [];
    group.push(pair);
    groups.set(pair.project, group);
  }
  const production = proposeSubscriptions(state?.available ?? []);
  const selected = new Set(draft.map(key));
  const changed =
    state &&
    (selected.size !== state.selected.length ||
      state.selected.some((pair) => !selected.has(key(pair))));
  function description() {
    if (!status || !state) return message ? "Unavailable" : "Checking…";
    if (!state.enabled || !status.configured || !status.supported)
      return "Unavailable";
    if (!status.allowed) return "Blocked by Android";
    if (!status.registered || !state.selected.length)
      return "Off on this device";
    const count = state.selected.length;
    return "On · " + count + (count === 1 ? " environment" : " environments");
  }
  return (
    <details
      onToggle={(event) => {
        if (!event.currentTarget.open) setConfirm(false);
      }}
    >
      <summary>
        <SettingTitle
          icon="alerts"
          title="Notifications"
          description={changed ? "Unsaved changes" : description()}
        />
      </summary>
      {!status || !state ? (
        <p>{message || "Checking notification availability…"}</p>
      ) : !state.enabled || !status.configured ? (
        <p>Push is not configured in this build or on the private server.</p>
      ) : !status.supported ? (
        <p>Google Play services are unavailable on this device.</p>
      ) : (
        <>
          <p>
            Get alerts for new and reopened issues. These choices apply across
            devices, independently of dashboard filters.
          </p>
          {!online && <p role="status">Reconnect to edit notifications.</p>}
          <fieldset
            disabled={!canEdit || busy || confirm}
            className="sb-subscriptions"
          >
            <legend>Environments</legend>
            {production.length > 0 && (
              <button
                type="button"
                className="sb-quiet"
                onClick={() => {
                  setMessage("");
                  setDraft(production);
                }}
              >
                Select production only
              </button>
            )}
            {!groups.size && <p>No environments available yet.</p>}
            {Array.from(groups, ([slug, pairs]) => {
              const name =
                projects.find((project) => project.slug === slug)?.name || slug;
              return (
                <div key={slug} className="sb-env-choice">
                  <strong>{name}</strong>
                  {pairs.map((pair) => (
                    <label key={key(pair)}>
                      <input
                        type="checkbox"
                        aria-label={name + " · " + pair.environment}
                        checked={selected.has(key(pair))}
                        onChange={() => toggle(pair)}
                      />
                      {pair.environment}
                    </label>
                  ))}
                </div>
              );
            })}
          </fieldset>
          <div
            className={
              "sb-notification-save" + (changed || confirm ? " is-pending" : "")
            }
          >
            {confirm ? (
              <div
                className="sb-actions"
                role="alertdialog"
                aria-label="Confirm notification changes"
              >
                <p>
                  {draft.length ? (
                    <>
                      Enable alerts on this device for {draft.length} selected{" "}
                      {draft.length === 1 ? "environment" : "environments"}?
                    </>
                  ) : (
                    "Clear subscriptions and stop alerts on all your devices?"
                  )}
                </p>
                <button
                  type="button"
                  disabled={!canEdit || busy}
                  onClick={() => void save(true)}
                >
                  {draft.length ? "Confirm notifications" : "Confirm removal"}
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
              <>
                {changed && (
                  <span role="status">
                    {busy ? "Saving…" : "Unsaved changes"}
                  </span>
                )}
                <button
                  type="button"
                  disabled={!canEdit || busy || (!draft.length && !changed)}
                  onClick={() =>
                    status.optedIn && draft.length
                      ? void save(true)
                      : setConfirm(true)
                  }
                >
                  {!draft.length && changed
                    ? "Clear all subscriptions"
                    : "Save notification choices"}
                </button>
              </>
            )}
            {message && <p role="status">{message}</p>}
          </div>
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
                disabled={busy || !online || confirm || Boolean(changed)}
                onClick={() => void save(false)}
              >
                Disable on this device
              </button>
            )}
          </div>
        </>
      )}
    </details>
  );
}
