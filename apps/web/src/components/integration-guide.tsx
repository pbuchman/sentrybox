import { Action } from "../design-system/controls.js";
import { useCallback, useEffect, useId, useState } from "react";
import type { IngestState, OperatorApi } from "../api/client.js";
import type { ProjectEntry } from "../api/project-contract.js";
import "../styles/integration-guide.css";

type CheckState = IngestState | "checking" | "failed";

export function useIngestState(api: OperatorApi, id: string | undefined) {
  const [revision, setRevision] = useState(0);
  const check = useCallback(() => setRevision((n) => n + 1), []);
  const [result, setResult] = useState<{
    api: OperatorApi;
    id: string;
    revision: number;
    state: CheckState;
  } | null>(null);
  useEffect(() => {
    setResult(null);
    if (!id || !api.ingestState) return;
    const controller = new AbortController();
    const signal = AbortSignal.any([
      controller.signal,
      AbortSignal.timeout(4000),
    ]);
    const publish = (state: CheckState) => {
      if (!controller.signal.aborted) setResult({ api, id, revision, state });
    };
    void api
      .ingestState(id, signal)
      .then((state) => publish(signal.aborted ? "failed" : state))
      .catch(() => publish("failed"));
    return () => controller.abort();
  }, [api, id, revision]);

  // A read-only preview has no ingestion endpoint. Never infer "waiting".
  const state: CheckState =
    !id || !api.ingestState
      ? "unknown"
      : result?.api === api && result.id === id && result.revision === revision
        ? result.state
        : "checking";
  return { state, check };
}

function SdkInstructions() {
  return (
    <div className="integration-instructions">
      <p>
        Store the private DSN in your staging backend’s <code>SENTRY_DSN</code>{" "}
        environment variable. Keep it out of browser code, logs and chat.
      </p>
      <p>
        Install <code>@sentry/node</code> and run this Node.js module once on
        staging to send a test error.
      </p>
      <pre>
        <code>{`import * as Sentry from "@sentry/node";

Sentry.init({
  dsn: process.env.SENTRY_DSN,
  environment: "staging"
});

Sentry.captureException(
  new Error("Staging integration test")
);
await Sentry.flush(5000);`}</code>
      </pre>
    </div>
  );
}

export function IntegrationInstructions() {
  const [open, setOpen] = useState(false);
  const panel = useId();
  return (
    <div className="integration-disclosure">
      <Action
        intent="secondary"
        type="button"
        aria-expanded={open}
        aria-controls={panel}
        onClick={() => setOpen(!open)}
      >
        {open ? "Hide integration guide" : "View integration guide"}
      </Action>
      <div id={panel} hidden={!open}>
        {open ? <SdkInstructions /> : null}
      </div>
    </div>
  );
}

export function IntegrationGuide({
  project,
  api,
  onReceived,
}: {
  readonly project: ProjectEntry;
  readonly api: OperatorApi;
  readonly onReceived: () => void;
}) {
  const { state, check } = useIngestState(api, project.id);
  useEffect(() => {
    // Received is terminal for this receipt, even when another queue is open.
    if (state === "received") onReceived();
  }, [state, onReceived]);
  return (
    <>
      <SdkInstructions />
      <div className="integration-check">
        <p role={state === "failed" ? "alert" : "status"}>
          {state === "checking"
            ? "Checking integration…"
            : state === "failed"
              ? "Unable to verify integration"
              : state === "waiting"
                ? "Waiting for your first event"
                : state === "received"
                  ? "First event received"
                  : "Ingestion history is unknown"}
        </p>
        {state === "received" ? (
          <p>
            Open the project to confirm the event came from your staging
            backend.
          </p>
        ) : api.ingestState ? (
          <Action
            intent="refresh"
            type="button"
            disabled={state === "checking"}
            onClick={check}
          >
            {state === "failed" ? "Retry" : "Check again"}
          </Action>
        ) : null}
      </div>
    </>
  );
}
