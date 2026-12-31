import { IconButton } from "../design-system/controls.js";
import {
  useId,
  useLayoutEffect,
  useRef,
  type ReactNode,
  type Ref,
} from "react";
import { Glyph } from "./glyph.js";
import "./sheet.css";

interface SheetProps {
  title: ReactNode;
  children: ReactNode;
  onClose(): void;
  className?: string;
  footer?: ReactNode;
  open?: boolean;
  bodyRef?: Ref<HTMLDivElement>;
}

// Keep children mounted when actions have a request or an uncertain result in flight.
export function Sheet({
  title,
  children,
  onClose,
  className = "",
  footer,
  open = true,
  bodyRef,
}: SheetProps) {
  const id = useId();
  const modal = useRef<HTMLDialogElement>(null);
  useLayoutEffect(() => {
    if (!open) return;
    const node = modal.current!;
    const trigger = document.activeElement;
    if (node.showModal) node.showModal();
    else node.open = true;
    const first =
      node.querySelector<HTMLElement>("[data-initial-focus]") ??
      node.querySelector("h2");
    first?.focus({ preventScroll: true });

    // A keyboard can survive rotation. WebView keeps focus but can leave
    // the field below the new scroll boundary without another focus event.
    const revealField = () => {
      const field = document.activeElement;
      if (
        !(
          field instanceof HTMLInputElement ||
          field instanceof HTMLTextAreaElement
        ) ||
        field.closest("dialog") !== node
      )
        return;
      const rect = field.getBoundingClientRect();
      const bounds = node.getBoundingClientRect();
      if (rect.top < bounds.top || rect.bottom > bounds.bottom)
        field.scrollIntoView?.({
          block: "center",
          inline: "nearest",
          behavior: "instant",
        });
    };
    window.addEventListener("resize", revealField);
    window.visualViewport?.addEventListener("resize", revealField);
    return () => {
      window.removeEventListener("resize", revealField);
      window.visualViewport?.removeEventListener("resize", revealField);
      if (node.close) node.close();
      else node.open = false;
      if (trigger instanceof HTMLElement && trigger.isConnected)
        trigger.focus({ preventScroll: true });
    };
  }, [open]);
  return (
    <dialog
      ref={modal}
      className={"sb-sheet " + className}
      aria-labelledby={id}
      onCancel={(event) => {
        // React bubbles Cancel from the nested status confirmation.
        if (event.target !== event.currentTarget) return;
        event.preventDefault();
        onClose();
      }}
      onClick={(event) => {
        if (event.target !== event.currentTarget) return;
        const bounds = event.currentTarget.getBoundingClientRect();
        if (
          event.clientY < bounds.top ||
          event.clientX < bounds.left ||
          event.clientX > bounds.right
        )
          onClose();
      }}
    >
      <header className="sb-sheet-head">
        <h2 tabIndex={-1} id={id}>
          {title}
        </h2>
        <IconButton aria-label="Close" onClick={onClose}>
          <Glyph name="close" />
        </IconButton>
      </header>
      <div ref={bodyRef} className="sb-sheet-body">
        {children}
      </div>
      {footer && <footer className="sb-sheet-foot">{footer}</footer>}
    </dialog>
  );
}
