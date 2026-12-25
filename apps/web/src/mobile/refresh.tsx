import { createContext, useContext } from "react";
import { createPortal } from "react-dom";
import { Glyph } from "./glyph.js";

// The screen owns the request, while the shell provides a stable toolbar slot.
export const RefreshSlot = createContext<HTMLElement | null>(null);
export function RefreshButton({
  busy,
  refresh,
}: {
  busy: boolean;
  refresh(): void;
}) {
  const slot = useContext(RefreshSlot);
  const button = (
    <button
      type="button"
      className="sb-quiet sb-icon"
      aria-label="Refresh"
      aria-busy={busy}
      disabled={busy}
      onClick={refresh}
    >
      <Glyph name="refresh" />
    </button>
  );
  return slot ? createPortal(button, slot) : button;
}

export const WebSlot = createContext<HTMLElement | null>(null);
export function WebButton({ open }: { open(): void }) {
  const slot = useContext(WebSlot);
  const button = (
    <button
      type="button"
      className="sb-quiet sb-icon sb-web"
      onClick={open}
      aria-label="Open in web"
    >
      <Glyph name="external" />
    </button>
  );
  return slot ? createPortal(button, slot) : button;
}
