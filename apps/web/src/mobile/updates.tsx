import { SettingTitle } from "./settings-row.js";
import { useEffect, useRef, useState } from "react";
import type { MobileBridge, UpdateSnapshot } from "./transport.js";
type Methods = Pick<
  MobileBridge,
  | "checkUpdate"
  | "downloadUpdate"
  | "cancelUpdate"
  | "installUpdate"
  | "addListener"
>;
export function Updates({
  native,
  expanded,
}: {
  native: Methods;
  expanded?: boolean;
}) {
  const [snapshot, setSnapshot] = useState<UpdateSnapshot | null>(null);
  const [busy, setBusy] = useState<
    "checking" | "downloading" | "installing" | null
  >(null);
  const [ready, setReady] = useState(false);
  const [progress, setProgress] = useState(0);
  const [problem, setProblem] = useState("");
  const mounted = useRef(false),
    flight = useRef(false);
  useEffect(() => {
    mounted.current = true;
    const listener = native.addListener("updateProgress", (value) => {
      const state = value as { transferred?: number; total?: number } | null;
      if (
        mounted.current &&
        state &&
        typeof state.transferred === "number" &&
        typeof state.total === "number" &&
        state.total > 0
      )
        setProgress(
          Math.min(100, Math.floor((state.transferred / state.total) * 100)),
        );
    });
    void native.checkUpdate({ manual: false }).then(
      (value) => {
        if (mounted.current) {
          setSnapshot(value);
          setReady(value.ready === true);
        }
      },
      () => {
        if (mounted.current)
          setProblem("The update catalog could not be checked.");
      },
    );
    return () => {
      mounted.current = false;
      void listener.remove();
    };
  }, [native]);
  async function run(kind: NonNullable<typeof busy>) {
    if (flight.current) return;
    flight.current = true;
    setBusy(kind);
    setProblem("");
    try {
      if (kind === "checking") {
        const value = await native.checkUpdate({ manual: true });
        if (mounted.current) {
          setSnapshot(value);
          setReady(value.ready === true);
        }
      } else if (kind === "downloading") {
        setProgress(0);
        setReady(false);
        await native.downloadUpdate();
        if (mounted.current) {
          setProgress(100);
          setReady(true);
        }
      } else {
        const result = await native.installUpdate();
        if (result.permissionNeeded && mounted.current)
          setProblem(
            "Android needs permission to install from SentryBox. After granting it, return and press Install again.",
          );
      }
    } catch {
      if (mounted.current)
        setProblem(
          kind === "downloading"
            ? "Download canceled or could not be verified. Your current version is unchanged."
            : "The update operation was not completed. Your current version is unchanged.",
        );
    } finally {
      flight.current = false;
      if (mounted.current) setBusy(null);
    }
  }
  const candidate = snapshot?.candidate;
  function description() {
    if (busy === "checking") return "Checking…";
    if (busy === "downloading") return "Downloading · " + progress + "%";
    if (busy === "installing") return "Opening installer…";
    if (problem) return "Update needs attention";
    if (ready) return "Ready to install";
    if (candidate) return candidate.version + " available";
    return snapshot ? "Version " + snapshot.currentVersion : "Checking…";
  }
  return (
    <details open={expanded}>
      <summary>
        <SettingTitle
          icon="updates"
          title="Updates"
          description={description()}
        />
      </summary>
      {snapshot && candidate && (
        <p>Installed version {snapshot.currentVersion}</p>
      )}
      {snapshot?.configured === false ? (
        <p>Preview updates are not configured in this build.</p>
      ) : (
        <>
          {candidate && (
            <p>
              {candidate.version} available ·{" "}
              {(candidate.size / 1_048_576).toFixed(1)} MB
            </p>
          )}
          {busy === "downloading" && (
            <label>
              Download progress <progress value={progress} max={100} />
            </label>
          )}
          <div className="sb-actions">
            <button
              type="button"
              className="sb-quiet"
              disabled={!!busy}
              onClick={() => void run("checking")}
            >
              Check for an update
            </button>
            {candidate && !ready && (
              <button
                type="button"
                disabled={!!busy}
                onClick={() => void run("downloading")}
              >
                Download update
              </button>
            )}
            {busy === "downloading" && (
              <button
                type="button"
                className="sb-quiet"
                onClick={() => void native.cancelUpdate()}
              >
                Cancel download
              </button>
            )}
            {ready && (
              <button
                type="button"
                disabled={!!busy}
                onClick={() => void run("installing")}
              >
                Install verified update
              </button>
            )}
          </div>
        </>
      )}
      {problem && <p role="status">{problem}</p>}
    </details>
  );
}
