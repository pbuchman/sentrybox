import { Button } from "../design-system/index.js";
import { Glyph } from "./glyph.js";
import { useEffect, useRef, useState } from "react";
import type { IssueMutationResult, OperatorApi } from "../api/client.js";
import {
  validValidator,
  type OperatorIssue,
} from "../api/operator-contract.js";
import type { Occurrence } from "./targets.js";

export type Action = "resolve" | "reopen";
export type StatusResult = IssueMutationResult | "verified-after-uncertain";
export async function changeStatus(
  api: Pick<OperatorApi, "mutateIssue" | "getOperatorIssue">,
  action: Action,
  group: OperatorIssue,
  signal: AbortSignal,
): Promise<StatusResult> {
  signal.throwIfAborted();
  if (
    !validValidator(group.groupValidator) ||
    group.issue.status !== (action === "resolve" ? "unresolved" : "resolved")
  )
    return "rejected";
  const result = await api
    .mutateIssue(action, group.issue.id, group.groupValidator)
    .catch(() => "unknown" as const);
  signal.throwIfAborted();
  if (result !== "unknown") return result;
  try {
    const after = await api.getOperatorIssue(group.issue.id, signal);
    signal.throwIfAborted();
    const before = group.issue;
    if (
      after.issue.id === before.id &&
      after.issue.project.id === before.project.id &&
      after.issue.project.slug === before.project.slug &&
      after.issue.generation === before.generation &&
      after.issue.createdAt === before.createdAt &&
      after.issue.status === (action === "resolve" ? "resolved" : "unresolved")
    )
      return "verified-after-uncertain";
  } catch {
    signal.throwIfAborted();
  }
  return "unknown";
}

export function verifiedOccurrence({ group, history, event }: Occurrence) {
  const environments = group.issue.facets.environment;
  return (
    event !== null &&
    validValidator(group.groupValidator) &&
    history.validator === group.groupValidator &&
    environments.length === 1 &&
    environments[0]?.value === event.environment
  );
}

export function IssueActions({
  api,
  data,
  online,
  open = true,
  canChange,
  hidden,
  archive,
  onStatusRequest,
  refresh,
}: {
  api: Pick<OperatorApi, "mutateIssue" | "getOperatorIssue">;
  data: Occurrence;
  online: boolean;
  open?: boolean;
  canChange: boolean;
  hidden: boolean;
  archive(hidden: boolean): boolean;
  onStatusRequest?(): void;
  refresh(): void;
}) {
  const { group, event } = data;
  const [dialog, setDialog] = useState<{
    action: Action;
    validator: string;
  } | null>(null);
  const [message, setMessage] = useState("");
  const [busy, setBusy] = useState(false);
  const [blocked, setBlocked] = useState<string | null>(null);
  const [uncertain, setUncertain] = useState(false);
  const checking = useRef(false);
  const lifetime = useRef<AbortController | null>(null);
  const issue = group.issue;
  const action: Action = issue.status === "unresolved" ? "resolve" : "reopen";
  const allowed = online && canChange && verifiedOccurrence(data);
  const disabled =
    !allowed || busy || blocked === group.groupValidator || uncertain;
  useEffect(() => {
    const controller = new AbortController();
    lifetime.current = controller;
    return () => controller.abort();
  }, []);
  // Do not reopen an old confirmation when the sheet is dismissed.
  // Keep the submission guard and any recovery state across close/reopen.
  useEffect(() => {
    if (!open) setDialog(null);
  }, [open]);
  async function send() {
    const session = lifetime.current;
    if (!session || checking.current || disabled || !dialog) return;
    if (dialog.validator !== group.groupValidator || dialog.action !== action) {
      setDialog(null);
      setMessage("The group changed. Review it before confirming again.");
      refresh();
      return;
    }
    checking.current = true;
    setBusy(true);
    setDialog(null);
    setMessage("");
    try {
      onStatusRequest?.();
      const result = await changeStatus(
        api,
        dialog.action,
        group,
        session.signal,
      );
      if (session.signal.aborted) return;
      // A subsequent occurrence read can fail. The status confirmation
      // already establishes that this exact generation left the open list.
      if (
        (result === "confirmed" || result === "verified-after-uncertain") &&
        dialog.action === "resolve" &&
        hidden &&
        !archive(false)
      ) {
        setMessage(
          "Status confirmed. This device could not clear the hidden state.",
        );
        setBlocked(group.groupValidator);
        refresh();
        return;
      }
      if (result === "confirmed") {
        setMessage("Status change confirmed.");
        setBlocked(group.groupValidator);
        refresh();
      } else if (result === "verified-after-uncertain") {
        setMessage(
          "Current status verified by a new read. The original response was lost.",
        );
        setBlocked(group.groupValidator);
        refresh();
      } else if (result === "stale") {
        setMessage(
          "The group changed. Review the refreshed group and confirm again.",
        );
        setBlocked(group.groupValidator);
        refresh();
      } else if (result === "unknown") {
        setMessage(
          "Status change not confirmed. Check the current group; the change was not sent again.",
        );
        setUncertain(true);
      } else {
        setMessage("The change was not applied.");
        refresh();
      }
    } catch {
      if (!session.signal.aborted) {
        setMessage("Status change not confirmed.");
        setUncertain(true);
      }
    } finally {
      if (!session.signal.aborted) {
        checking.current = false;
        setBusy(false);
      }
    }
  }
  async function checkStatus() {
    if (!online || checking.current || !lifetime.current) return;
    const owner = lifetime.current;
    checking.current = true;
    setBusy(true);
    try {
      const checked = await api.getOperatorIssue(issue.id, owner.signal);
      if (owner.signal.aborted) return;
      if (
        checked.issue.project.id !== issue.project.id ||
        checked.issue.project.slug !== issue.project.slug ||
        checked.issue.id !== issue.id
      )
        throw new Error("Changed target");
      setUncertain(false);
      setBlocked(
        group.groupValidator === checked.groupValidator
          ? null
          : group.groupValidator,
      );
      const clearFailed =
        hidden && checked.issue.status === "resolved" && !archive(false);
      setMessage(
        clearFailed
          ? "Status verified. This device could not clear the hidden state."
          : `Current status verified: ${checked.issue.status === "resolved" ? "resolved" : "open"}.`,
      );
      refresh();
    } catch {
      if (!owner.signal.aborted)
        setMessage("Cannot verify the current status. No change was sent.");
    } finally {
      if (!owner.signal.aborted) {
        checking.current = false;
        setBusy(false);
      }
    }
  }
  return (
    <section className="sb-management" aria-label="Issue management">
      <div className="sb-action-list">
        <button
          type="button"
          className="sb-quiet"
          disabled={disabled || !!dialog}
          onClick={() => {
            setMessage("");
            setDialog({ action, validator: group.groupValidator });
          }}
        >
          <Glyph name={action === "resolve" ? "check" : "refresh"} />
          {action === "resolve" ? "Mark as Resolved" : "Reopen"}
        </button>
        <button
          type="button"
          className="sb-quiet"
          disabled={
            busy ||
            !!dialog ||
            blocked === group.groupValidator ||
            (!hidden && issue.status !== "unresolved")
          }
          onClick={() =>
            setMessage(
              archive(!hidden)
                ? hidden
                  ? "Visible on this device again."
                  : "Hidden on this device only."
                : "This device could not save the hidden state.",
            )
          }
        >
          <Glyph name={hidden ? "refresh" : "hide"} />
          {hidden ? "Restore on this device" : "Hide on this device"}
        </button>
        {uncertain && (
          <button
            type="button"
            className="sb-quiet"
            disabled={!online || busy}
            onClick={() => void checkStatus()}
          >
            Check current status
          </button>
        )}
      </div>
      {online && !allowed && (
        <p className="sb-subtle">
          {!canChange
            ? "Project unavailable or disabled."
            : issue.facets.environment.length > 1
              ? "Shared changes require a single environment."
              : "A verified occurrence is required to change status."}
        </p>
      )}
      {!online && <p>No connection: shared status cannot be changed.</p>}
      {dialog && (
        <div role="alertdialog" aria-label="Confirm shared status change">
          <p>
            {dialog.action === "resolve" ? "Resolve" : "Reopen"} the entire
            group #{issue.id} in {issue.project.name} · {event?.environment}?
            All {issue.occurrenceCount} occurrences are included.
          </p>
          <div className="sb-actions">
            <Button
              type="button"
              disabled={disabled}
              onClick={() => void send()}
            >
              Confirm {dialog.action}
            </Button>
            <Button
              variant="outlined"
              type="button"
              onClick={() => setDialog(null)}
            >
              Cancel
            </Button>
          </div>
        </div>
      )}
      {message && <p aria-live="polite">{message}</p>}
    </section>
  );
}
