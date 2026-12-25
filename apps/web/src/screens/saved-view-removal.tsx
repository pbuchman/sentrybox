import { ConfirmationDialog } from "../design-system/templates.js";

interface RemovalProps {
  name: string;
  scope: "account" | "browser";
  busy: boolean;
  onClose(): void;
  onConfirm(): void;
}

export function SavedViewRemoval({
  name,
  scope,
  busy,
  onClose,
  onConfirm,
}: RemovalProps) {
  return (
    <ConfirmationDialog
      title="Delete saved view?"
      confirmLabel="Confirm deletion"
      destructive
      busy={busy}
      onClose={onClose}
      onConfirm={onConfirm}
    >
      <p>
        Remove this view from{" "}
        {scope === "account" ? "all devices" : "this browser profile"}?
      </p>
      <p>
        <strong>“{name}”</strong>
      </p>
    </ConfirmationDialog>
  );
}
