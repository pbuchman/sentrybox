import { Action } from "../design-system/controls.js";
import { ProgressIndicator } from "../design-system/patterns.js";
import { SettingTitle } from "./settings-row.js";
import { useEffect, useRef, useState } from "react";
import type { MobileBridge, UpdateSnapshot } from "./transport.js";
import "./updates.css";

type Methods = Pick<
  MobileBridge,
  | "checkUpdate"
  | "downloadUpdate"
  | "cancelUpdate"
  | "installUpdate"
  | "addListener"
>;
type Operation = "checking" | "downloading" | "installing";

// The shell is keyed by account and is unmounted while the session is suspended.
// Keep one flight across route changes, including entering and leaving Settings.
export function usePreviewUpdates(native: Methods) {
  const [snapshot, setSnapshot] = useState<UpdateSnapshot | null>(null);
  const [busy, setBusy] = useState<Operation | null>(null);
  const [progress, setProgress] = useState(0);
  const [problem, setProblem] = useState("");
  const [dismissed, setDismissed] = useState<number | null>(null);
  const flight = useRef(false);
  const mounted = useRef(false);
  const canceled = useRef(false);
  useEffect(() => {
    let active = true;
    mounted.current = true;
    const listener = native.addListener("updateProgress", (event) => {
      const data = event as { transferred?: number; total?: number } | null;
      if (
        active &&
        typeof data?.transferred === "number" &&
        typeof data.total === "number" &&
        data.total > 0
      )
        setProgress(
          Math.min(100, Math.floor((data.transferred / data.total) * 100)),
        );
    });
    async function check(manual = false) {
      if (flight.current || document.hidden) return;
      flight.current = true;
      setBusy("checking");
      try {
        const value = await native.checkUpdate({ manual });
        if (active) {
          setSnapshot(value);
          setProblem("");
        }
      } catch {
        if (active) setProblem("Could not check Preview. Try again.");
      } finally {
        if (active) {
          flight.current = false;
          setBusy(null);
        }
      }
    }
    checkNow.current = () => void check(true);
    void check();
    const visible = () => {
      if (!document.hidden) void check();
    };
    document.addEventListener("visibilitychange", visible);
    const timer = window.setInterval(() => void check(), 6 * 60 * 60 * 1000);
    return () => {
      active = false;
      mounted.current = false;
      flight.current = false;
      document.removeEventListener("visibilitychange", visible);
      window.clearInterval(timer);
      void listener.remove();
    };
  }, [native]);
  const checkNow = useRef<() => void>(() => {});
  const candidate = snapshot?.candidate;
  const ready = snapshot?.ready;
  async function update() {
    if (!candidate || flight.current) return;
    flight.current = true;
    canceled.current = false;
    setProblem("");
    try {
      if (!ready) {
        setBusy("downloading");
        setProgress(0);
        await native.downloadUpdate();
        if (!mounted.current) return;
        setSnapshot((old) => old && { ...old, ready: true });
        if (canceled.current || document.hidden) return;
      }
      setBusy("installing");
      const result = await native.installUpdate();
      if (result.permissionNeeded && mounted.current)
        setProblem(
          "Allow installs from SentryBox in Android, then return and tap Install.",
        );
    } catch {
      if (mounted.current)
        setSnapshot((old) => old && { ...old, ready: false });
      if (mounted.current)
        setProblem(
          canceled.current
            ? "Download canceled."
            : "Update not completed. Your current version is unchanged.",
        );
    } finally {
      flight.current = false;
      if (mounted.current) setBusy(null);
    }
  }
  function cancel() {
    canceled.current = true;
    void native.cancelUpdate().catch(() => {
      if (mounted.current) setProblem("Could not cancel the download.");
    });
  }
  const description =
    busy === "checking"
      ? "Checking…"
      : busy === "downloading"
        ? "Downloading · " + progress + "%"
        : busy === "installing"
          ? "Opening installer…"
          : problem
            ? "Update needs attention"
            : ready
              ? "Ready to install"
              : candidate
                ? candidate.version + " available"
                : snapshot
                  ? "Version " + snapshot.currentVersion
                  : "Preview";
  const information = candidate && (
    <div className="sb-preview-info">
      <strong>Preview {candidate.version}</strong>
      <span>{(candidate.size / 1_048_576).toFixed(1)} MB</span>
    </div>
  );
  const operation =
    candidate &&
    (busy === "downloading" ? (
      <>
        <ProgressIndicator value={progress} label="Download progress" />
        <Action intent="cancel" onClick={cancel}>
          Cancel download · {progress}%
        </Action>
      </>
    ) : (
      <Action intent="confirm" disabled={!!busy} onClick={() => void update()}>
        {busy === "installing"
          ? "Opening installer…"
          : ready
            ? "Install"
            : "Download and install"}
      </Action>
    ));
  const error = problem && <p role="status">{problem}</p>;
  return {
    banner: candidate && candidate.versionCode !== dismissed && (
      <aside className="sb-preview-notice" aria-label="App update">
        {information}
        <div className="sb-actions sb-preview-actions">
          {operation}
          {!busy && (
            <Action
              intent="cancel"
              onClick={() => setDismissed(candidate.versionCode)}
            >
              Later
            </Action>
          )}
        </div>
        {error}
      </aside>
    ),
    settings: (
      <details>
        <summary>
          <SettingTitle
            icon="updates"
            title="Updates"
            description={description}
          />
        </summary>
        {snapshot?.configured === false ? (
          <p>Preview updates are not configured in this build.</p>
        ) : (
          <>
            {snapshot && (
              <p>Preview channel · Installed {snapshot.currentVersion}</p>
            )}
            <div className="sb-actions sb-preview-actions">
              {information}
              {operation}
              <Action
                intent="refresh"
                disabled={!!busy}
                onClick={() => checkNow.current()}
              >
                Check for an update
              </Action>
            </div>
            {error}
          </>
        )}
      </details>
    ),
  };
}
