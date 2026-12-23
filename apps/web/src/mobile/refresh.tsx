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
      disabled={busy}
      onClick={refresh}
    >
      <Glyph name="refresh" />
    </button>
  );
  return slot ? createPortal(button, slot) : button;
}
