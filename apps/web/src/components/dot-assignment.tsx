import { DotStatus } from "../design-system/index.js";
import { useId, useLayoutEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import {
  DotmailError,
  type DotDetail,
  type DotSummary,
  type AssignInput,
  type DotmailApi,
} from "../api/dotmail.js";
import { useActiveMail, useDotmail } from "./dotmail-context.js";
import "./dotmail.css";

export interface DotTarget extends Omit<AssignInput, "id" | "instructions"> {
  projectName: string;
  issueId: number;
  validator: string;
}
interface Props {
  assignLabel?: React.ReactNode;
  assignedLabel?: React.ReactNode;
  target: DotTarget | null;
  detail: DotSummary | DotDetail | null;
  onChange: () => void;
  verifyProject?: (signal: AbortSignal) => Promise<boolean>;
}
const unknown = "Email status unknown. Check Sent in Gmail.";

export function DotAssignment(props: Props) {
  const mail = useActiveMail();
  if (!mail) return null;
  const { detail, target } = props;
  if (detail?.status === "unavailable")
    return <span className="dot-unknown">Dot · Unavailable</span>;
  if (detail)
    return (
      <>
        {detail.status === "assigned" ? (
          props.assignedLabel ? (
            <span className="dot-assigned">{props.assignedLabel}</span>
          ) : (
            <DotStatus label="Dot · Assigned" />
          )
        ) : (
          <span role="alert" className="dot-unknown">
            {unknown}
          </span>
        )}
        {"instructions" in detail && detail.instructions && (
          <div className="dot-note">
            <strong>Instructions for Dot</strong>
            <p>{detail.instructions}</p>
          </div>
        )}
      </>
    );
  if (!target || target.bindingVersion !== mail.connection.bindingVersion)
    return null;
  return (
    <Assignment
      key={JSON.stringify(target)}
      {...props}
      target={target}
      api={mail.api}
    />
  );
}

function Assignment({
  assignLabel,
  target,
  api,
  verifyProject,
  onChange,
}: Props & { target: DotTarget; api: DotmailApi }) {
  const trigger = useRef<HTMLButtonElement>(null);
  const modal = useRef<HTMLDialogElement>(null);
  const decline = useRef<HTMLButtonElement>(null);
  const check = useRef<AbortController | null>(null);
  const [open, setOpen] = useState(false);
  const [pending, setPending] = useState(false);
  const { notice, report, refresh } = useDotmail()!;
  const id = useId();
  useLayoutEffect(() => {
    if (!open) return;
    const dialog = modal.current!;
    const opener = trigger.current;
    // Give native showModal a safe initial focus without opening a soft keyboard.
    decline.current!.autofocus = true;
    if (typeof dialog.showModal === "function") dialog.showModal();
    else dialog.open = true;
    decline.current?.focus();
    // Keyboard focus can temporarily leave the dialog in a WebView.
    const escape = (event: KeyboardEvent) => {
      if (event.key !== "Escape") return;
      event.preventDefault();
      event.stopPropagation();
      cancel();
    };
    window.addEventListener("keydown", escape, true);
    return () => {
      window.removeEventListener("keydown", escape, true);
      check.current?.abort();
      dialog.close?.();
      opener?.focus({ preventScroll: true });
    };
  }, [open]);
  function cancel() {
    if (!check.current) setOpen(false);
  }
  async function submit(instructions: string) {
    if (check.current) return;
    const controller = new AbortController();
    check.current = controller;
    setPending(true);
    const {
      issueId,
      validator,
      projectId,
      eventId,
      environment,
      bindingVersion,
    } = target;
    let message: string | null = null;
    let submitted = false;
    let conflict = false;
    try {
      const permitted =
        !verifyProject || (await verifyProject(controller.signal));
      if (controller.signal.aborted) return;
      if (!permitted)
        message = "Project access changed. Check the current project.";
      else {
        const input = {
          id: crypto.randomUUID(),
          projectId,
          eventId,
          environment,
          bindingVersion,
          instructions: instructions.trim() || null,
        };
        submitted = true;
        const result = await api.assignDot(issueId, validator, input);
        if (result.outcome === "unknown") message = unknown;
        if (result.outcome === "rejected")
          message = "Email not sent. Review the issue and Dot settings.";
      }
    } catch (error) {
      if (
        error instanceof DotmailError &&
        error.status >= 400 &&
        error.status < 500
      ) {
        conflict = error.status === 409;
        message =
          error.status === 400
            ? "Email not sent. Review the selected occurrence and instructions."
            : "Issue or Dot settings changed. Review before assigning again.";
      } else
        message = submitted
          ? unknown
          : "Could not verify access to this project.";
    } finally {
      if (submitted || !controller.signal.aborted) {
        // The conflict itself is useful after a new recipient was saved.
        // Never keep a draft or an old address in the notice.
        report({
          issueId,
          validator,
          bindingVersion: conflict ? null : bindingVersion,
          message,
        });
        if (controller.signal.aborted || message) refresh();
        else onChange();
      }
      check.current = null;
      setOpen(false);
      setPending(false);
    }
  }
  const problem =
    notice?.issueId === target.issueId &&
    notice.validator === target.validator &&
    (notice.bindingVersion === null ||
      notice.bindingVersion === target.bindingVersion)
      ? notice.message
      : null;
  return (
    <>
      {problem !== unknown && (
        <button
          type="button"
          className="button dot-assign"
          aria-haspopup="dialog"
          ref={trigger}
          onClick={() => setOpen(true)}
        >
          {assignLabel ?? "Assign to Dot"}
        </button>
      )}
      {problem && (
        <span role="alert" className="dot-unknown">
          {problem}
        </span>
      )}
      {open &&
        createPortal(
          <dialog
            className="dot-confirm"
            ref={modal}
            aria-labelledby={id}
            onCancel={(event) => {
              event.preventDefault();
              cancel();
            }}
          >
            <h2 id={id}>
              Assign {target.projectName} #{target.issueId} to Dot by email?
            </h2>
            <form
              onSubmit={(event) => {
                event.preventDefault();
                void submit(
                  String(
                    new FormData(event.currentTarget).get("instructions") ?? "",
                  ),
                );
              }}
            >
              <label htmlFor={id + "-instructions"}>
                Instructions <span>(optional)</span>
              </label>
              <textarea
                id={id + "-instructions"}
                name="instructions"
                autoComplete="off"
                disabled={pending}
                rows={3}
                maxLength={2000}
              />
              <div className="dot-choices">
                <button
                  type="button"
                  className="button"
                  disabled={pending}
                  ref={decline}
                  onClick={cancel}
                >
                  No
                </button>
                <button
                  type="submit"
                  className="button button-primary"
                  disabled={pending}
                >
                  Yes
                </button>
              </div>
            </form>
          </dialog>,
          document.body,
        )}
    </>
  );
}
