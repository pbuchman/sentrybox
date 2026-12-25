import { Checkbox } from "../design-system/patterns.js";
import { Action, NativeButton } from "../design-system/controls.js";
import { useEffect, useRef, type RefObject } from "react";
import { usePreferences } from "../preferences.js";

export function ignoresShortcut(event: KeyboardEvent) {
  const el = event.target;
  return (
    event.defaultPrevented ||
    event.altKey ||
    event.ctrlKey ||
    event.metaKey ||
    event.isComposing ||
    event.keyCode === 229 ||
    !!document.querySelector("dialog[open],[role=dialog][aria-modal=true]") ||
    (el instanceof HTMLElement &&
      Boolean(
        el.isContentEditable ||
        el.closest(
          "input,textarea,select,[role=textbox],[contenteditable=true]",
        ),
      ))
  );
}

export function ShortcutHelp({
  dialogRef,
}: {
  dialogRef?: RefObject<HTMLDialogElement | null>;
}) {
  const { prefs, change } = usePreferences();
  const localRef = useRef<HTMLDialogElement>(null);
  const ref = dialogRef ?? localRef;
  useEffect(() => {
    function open(e: KeyboardEvent) {
      if (prefs.shortcuts && e.key === "?" && !ignoresShortcut(e)) {
        e.preventDefault();
        ref.current?.showModal();
      }
    }
    window.addEventListener("keydown", open);
    return () => window.removeEventListener("keydown", open);
  }, [prefs.shortcuts, ref]);
  return (
    <>
      {dialogRef ? null : (
        <NativeButton
          type="button"
          className="rail-tool shortcuts-trigger"
          aria-label="Keyboard shortcuts"
          title="Keyboard shortcuts"
          aria-haspopup="dialog"
          onClick={() => ref.current?.showModal()}
        >
          <kbd aria-hidden="true">?</kbd>
          <span>Keyboard shortcuts</span>
        </NativeButton>
      )}
      <dialog
        ref={ref}
        className="preference-dialog shortcut-dialog"
        aria-labelledby="shortcuts-title"
      >
        <div className="dialog-heading">
          <h2 id="shortcuts-title">Keyboard shortcuts</h2>
          <Action
            intent="close"
            type="button"
            onClick={() => ref.current?.close()}
          >
            Close
          </Action>
        </div>
        <dl>
          {[
            ["J / K", "Next or previous loaded issue"],
            ["Enter", "Open the focused link or control"],
            ["Space", "Select a focused issue or toggle a checkbox"],
            ["Shift + click", "Select a range of visible issues"],
            ["/", "Focus issue search"],
            ["Escape", "Close a preview, menu or dialog"],
            ["?", "Show keyboard shortcuts"],
          ].map(([key, label]) => (
            <div key={key}>
              <dt>
                <kbd>{key}</kbd>
              </dt>
              <dd>{label}</dd>
            </div>
          ))}
        </dl>
        <Checkbox
          label="Enable single-key shortcuts"
          checked={prefs.shortcuts}
          onChange={(e) => change({ shortcuts: e.target.checked })}
        />
      </dialog>
    </>
  );
}
