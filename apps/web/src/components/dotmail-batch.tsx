import { useLayoutEffect, useRef } from "react";
import type { OperatorRow } from "../api/operator-contract.js";
import { canEnqueue } from "../batch-issues.js";
import type { MailOwner } from "./dotmail-context.js";
import { EnqueueMail, type Approvals } from "./dotmail-review.js";

export function BatchMailDialog({
  owner,
  rows,
  disabled,
  close,
  submit,
}: {
  owner: MailOwner;
  rows: readonly OperatorRow[];
  disabled: boolean;
  close: () => void;
  submit: (approvals?: Approvals) => void;
}) {
  const ref = useRef<HTMLDialogElement>(null);
  useLayoutEffect(() => {
    const dialog = ref.current!;
    if (typeof dialog.showModal === "function") dialog.showModal();
    else dialog.open = true;
    return () => dialog.close?.();
  }, []);
  const count = rows.filter(canEnqueue).length;
  return (
    <dialog
      ref={ref}
      aria-labelledby="mail-title"
      className="preference-dialog mail-dialog"
      onCancel={close}
      onKeyDown={(e) => {
        if (e.repeat && (e.key === "Enter" || e.key === " "))
          e.preventDefault();
      }}
    >
      <div className="dialog-heading">
        <h2 id="mail-title">Send to agent</h2>
        <button type="button" className="button" onClick={close}>
          Cancel
        </button>
      </div>
      <p>
        {rows.length} selected · {count} possible{" "}
        {count === 1 ? "email" : "emails"}.{" "}
        {count < rows.length && "Resolved or assigned issues will be skipped."}
      </p>
      {rows.length === 1 && (
        <p>
          Issue #{rows[0]!.id} · <bdi>{rows[0]!.title}</bdi>
        </p>
      )}
      <EnqueueMail
        owner={owner}
        disabled={disabled}
        onSubmit={submit}
        items={rows.map((row) => ({
          issueId: row.id,
          validator: row.validator,
          target: canEnqueue(row)
            ? { issueId: row.id, eventId: row.matchingEventId }
            : null,
        }))}
      />
      <p>
        Queue only adds all eligible issues without email. If you notify Django,
        only reviewed issues are queued.
      </p>
    </dialog>
  );
}
