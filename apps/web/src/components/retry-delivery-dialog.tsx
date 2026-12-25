import { Action } from "../design-system/controls.js";
import { useId, useLayoutEffect, useRef, type ReactElement } from "react";
import type { IssueDetail, WebhookDelivery } from "../api/client.js";

export function eligibleDelivery(item: WebhookDelivery): boolean {
  return (
    Number.isSafeInteger(item.id) &&
    item.id > 0 &&
    typeof item.deliveryId === "string" &&
    item.deliveryId.length > 0 &&
    item.state === "dead_letter" &&
    Array.isArray(item.redrives) &&
    item.redrives.every(
      (row) =>
        row.originalOutboxId === item.id &&
        (row.state === "delivered" || row.state === "dead_letter"),
    )
  );
}

export function unchangedDelivery(
  expected: WebhookDelivery,
  latest: IssueDetail,
): boolean {
  const entries = latest.deliveries.filter((item) => item.id === expected.id);
  const actual = entries[0];
  if (entries.length !== 1 || !actual || !eligibleDelivery(actual))
    return false;
  return (
    actual.deliveryId === expected.deliveryId &&
    actual.generation === expected.generation &&
    actual.cause === expected.cause &&
    actual.state === expected.state &&
    actual.attempts === expected.attempts &&
    actual.nextAttempt === expected.nextAttempt &&
    actual.lastError === expected.lastError &&
    actual.createdAt === expected.createdAt &&
    actual.deliveredAt === expected.deliveredAt &&
    actual.redrives.length === expected.redrives.length &&
    actual.redrives.every((row, index) => {
      const previous = expected.redrives[index];
      return (
        previous &&
        row.id === previous.id &&
        row.originalOutboxId === previous.originalOutboxId &&
        row.deliveryId === previous.deliveryId &&
        row.state === previous.state &&
        row.attempts === previous.attempts &&
        row.requestedAt === previous.requestedAt &&
        row.attemptedAt === previous.attemptedAt &&
        row.lastError === previous.lastError
      );
    })
  );
}

interface RetryProps {
  readonly issue: IssueDetail;
  readonly delivery: WebhookDelivery;
  readonly cancel: () => void;
  readonly confirm: () => void;
  readonly pending?: boolean;
}

export function RetryDeliveryDialog({
  issue,
  delivery,
  cancel,
  confirm,
  pending = false,
}: RetryProps): ReactElement {
  const title = useId();
  const description = useId();
  const dialog = useRef<HTMLDialogElement>(null);
  const safe = useRef<HTMLButtonElement>(null);
  const submit = useRef<HTMLButtonElement>(null);
  useLayoutEffect(() => {
    const modal = dialog.current!;
    if (typeof modal.showModal === "function") modal.showModal();
    else modal.open = true;
    safe.current?.focus();
    return () => modal.close?.();
  }, []);
  useLayoutEffect(() => {
    if (pending) dialog.current?.focus();
  }, [pending]);
  return (
    <dialog
      ref={dialog}
      className="confirm-dialog retry-dialog"
      aria-modal="true"
      aria-labelledby={title}
      aria-describedby={description}
      aria-busy={pending}
      onCancel={(event) => {
        event.preventDefault();
        if (!pending) cancel();
      }}
      onKeyDown={(event) => {
        if (event.key === "Escape") {
          event.preventDefault();
          if (!pending) cancel();
        }
        if (event.key === "Tab") {
          event.preventDefault();
          if (!pending)
            (document.activeElement === safe.current
              ? submit.current
              : safe.current
            )?.focus();
        }
        if (event.repeat && event.key === "Enter") event.preventDefault();
      }}
    >
      <p className="eyebrow">External delivery</p>
      <h2 id={title}>Retry delivery?</h2>
      <div id={description}>
        <p>
          <strong>{issue.project.name}</strong> ({issue.project.slug}) · Issue #
          {issue.id}
        </p>
        <p>{issue.title}</p>
        <p>
          Delivery #{delivery.id} · <code>{delivery.deliveryId}</code>
        </p>
        <p>
          This queues one more attempt to send the original notification. It may
          start external automation, even if an earlier attempt already reached
          the receiver.
        </p>
      </div>
      <div className="dialog-actions">
        <Action
          intent="cancel"
          type="button"
          ref={safe}
          disabled={pending}
          onClick={cancel}
        >
          Cancel
        </Action>
        <Action
          intent="confirm"
          type="button"
          ref={submit}
          disabled={pending}
          onClick={(e) => {
            if (e.detail < 2) confirm();
          }}
        >
          {pending ? "Checking and queueing…" : "Queue retry"}
        </Action>
      </div>
    </dialog>
  );
}
