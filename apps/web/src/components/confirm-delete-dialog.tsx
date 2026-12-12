import { useId, useLayoutEffect, useRef } from "react";
import type { KeyboardEvent as ReactKeyboardEvent } from "react";

interface ConfirmDeleteDialogProps {
  readonly eventCount: number;
  readonly batch?: { readonly count: number; readonly project: string };

  readonly pending: boolean;
  readonly onCancel: () => void;
  readonly onConfirm: () => void;
}

export function ConfirmDeleteDialog({
  eventCount,
  batch,
  pending,
  onCancel,
  onConfirm,
}: ConfirmDeleteDialogProps) {
  const titleId = useId();
  const descriptionId = useId();
  const cancel = useRef<HTMLButtonElement>(null);
  const dialog = useRef<HTMLElement>(null);

  useLayoutEffect(() => {
    const focusInside = (): void =>
      (pending ? dialog.current : cancel.current)?.focus();
    focusInside();
    const escape = (event: KeyboardEvent): void => {
      if (event.key === "Escape" && !pending) onCancel();
    };
    const contain = (event: FocusEvent): void => {
      if (
        event.target instanceof Node &&
        !dialog.current?.contains(event.target)
      )
        focusInside();
    };
    document.addEventListener("keydown", escape);
    document.addEventListener("focusin", contain);
    return () => {
      document.removeEventListener("keydown", escape);
      document.removeEventListener("focusin", contain);
    };
  }, [onCancel, pending]);

  const issueLabel =
    batch === undefined
      ? "issue"
      : `${String(batch.count)} ${batch.count === 1 ? "issue" : "issues"}`;

  return (
    <div className="dialog-backdrop">
      <section
        ref={dialog}
        className="confirm-dialog"
        role="dialog"
        tabIndex={-1}
        aria-modal="true"
        aria-labelledby={titleId}
        aria-describedby={descriptionId}
        onKeyDown={trapFocus}
      >
        <p className="eyebrow">Destructive action</p>
        <h2 id={titleId}>Delete {issueLabel} permanently?</h2>
        <p id={descriptionId}>
          {batch === undefined ? (
            <>
              This removes {String(eventCount)}{" "}
              {eventCount === 1 ? "event" : "events"}, every facet, and pending
              delivery evidence. This operation has no undo.
            </>
          ) : (
            <>
              This permanently removes the selected {issueLabel} in{" "}
              {batch.project}, all their events (including events outside the
              current filters), facets and pending delivery evidence. This
              operation has no undo.
            </>
          )}
        </p>
        <div className="dialog-actions">
          <button
            ref={cancel}
            className="button"
            type="button"
            disabled={pending}
            onClick={onCancel}
          >
            Cancel
          </button>
          <button
            className="button button-danger"
            type="button"
            disabled={pending}
            onClick={onConfirm}
          >
            {pending
              ? "Deleting…"
              : batch !== undefined
                ? `Delete ${issueLabel} permanently`
                : `Delete ${String(eventCount)} ${eventCount === 1 ? "event" : "events"} permanently`}
          </button>
        </div>
      </section>
    </div>
  );
}

function trapFocus(event: ReactKeyboardEvent<HTMLElement>): void {
  if (event.key !== "Tab") return;
  const controls = Array.from(
    event.currentTarget.querySelectorAll<HTMLElement>(
      'button:not([disabled]), a[href], input:not([disabled]), select:not([disabled]), [tabindex]:not([tabindex="-1"])',
    ),
  );
  const first = controls[0];
  const last = controls.at(-1);
  if (first === undefined || last === undefined) {
    event.preventDefault();
    event.currentTarget.focus();
    return;
  }
  if (event.shiftKey && document.activeElement === first) {
    event.preventDefault();
    last.focus();
  } else if (!event.shiftKey && document.activeElement === last) {
    event.preventDefault();
    first.focus();
  }
}
