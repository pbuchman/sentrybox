import { TextField, Checkbox } from "../design-system/patterns.js";
import { FormScreen, FormSection } from "../design-system/templates.js";
import { Action, IconButton } from "../design-system/controls.js";
import { useLayoutEffect, useRef, useState, type ReactElement } from "react";
import { sameView } from "../api/use-library.js";
import { SavedViewRemoval } from "../screens/saved-view-removal.js";
import { type SavedView, usePreferences } from "../preferences.js";
import { viewParams } from "../issue-query.js";
import { Icon } from "./icons.js";

interface ViewsProps {
  readonly applied: URLSearchParams;
  readonly open: (params: URLSearchParams) => void;
}

export function SavedViews({ applied, open }: ViewsProps): ReactElement {
  const { prefs, change, library, legacyViews } = usePreferences();
  const trigger = useRef<HTMLButtonElement>(null);
  const panel = useRef<HTMLDialogElement>(null);
  const field = useRef<HTMLInputElement>(null);
  const [name, setName] = useState("");
  const [including, setIncluding] = useState(false);
  const [editing, setEditing] = useState<string | null>(null);
  const [message, setMessage] = useState("");
  const [legacyText, setLegacyText] = useState(false);
  const [removing, setRemoving] = useState<SavedView | null>(null);
  const focusAfterRemoval = useRef(false);
  const removalBlocked =
    library.enabled &&
    (!library.ready ||
      library.busy ||
      library.reading ||
      !!library.draft ||
      !!library.problem);
  const changedWarning = "This saved view changed. Review it before deleting.";
  useLayoutEffect(() => {
    if (removing && !prefs.views.some((view) => sameView(view, removing))) {
      setMessage(changedWarning);
      focusAfterRemoval.current = true;
      setRemoving(null);
    }
    if (!removing && focusAfterRemoval.current) {
      focusAfterRemoval.current = false;
      field.current?.focus();
    }
  }, [removing, prefs.views]);
  function remove() {
    if (!removing || removalBlocked) return;
    let problem = "View not removed. Check browser storage.";
    const accepted = change(({ views }) => {
      if (!views.some((view) => sameView(view, removing))) {
        problem = changedWarning;
        return null;
      }
      return { views: views.filter((view) => !sameView(view, removing)) };
    });
    if (!accepted) setMessage(problem);
    else if (editing === removing.name) reset();
    else setMessage("");
    focusAfterRemoval.current = true;
    setRemoving(null);
  }
  function importViews() {
    const existing = new Set(prefs.views.map((view) => view.name));
    const accepted = legacyViews
      .filter((view) => !existing.has(view.name))
      .map((view) => {
        const params = new URLSearchParams(view.params);
        if (!legacyText) params.delete("query");
        return {
          ...view,
          includeText: legacyText && view.includeText,
          params: params.toString(),
        };
      });
    if (!accepted.length) {
      setMessage("No new names to import. Existing views were kept.");
      return;
    }
    if (!change({ views: [...prefs.views, ...accepted] })) {
      setMessage("Finish the pending change before importing views.");
      return;
    }
    setMessage(
      accepted.length === legacyViews.length
        ? "Import requested."
        : "Non-conflicting views submitted. Existing names were skipped.",
    );
  }
  function reset() {
    setMessage("");
    setName("");
    setEditing(null);
    setIncluding(false);
    setLegacyText(false);
  }
  function close() {
    setRemoving(null);
    panel.current?.close?.();
    if (panel.current) panel.current.open = false;
    trigger.current?.focus();
  }
  function save() {
    const title = name.trim();
    if (!title || title.length > 80) {
      setMessage("Use a view name of 1–80 characters.");
      return;
    }
    let problem =
      "View not saved. Check browser storage and the project selection.";
    const saved = change(({ views }) => {
      if (views.some((v) => v.name === title && v.name !== editing)) {
        problem = "Choose a unique view name.";
        return null;
      }
      if (editing !== null && !views.some((v) => v.name === editing)) {
        problem = "This view was removed. Choose another view.";
        return null;
      }
      return {
        views:
          editing === null
            ? [
                ...views,
                {
                  name: title,
                  params: viewParams(applied, including).toString(),
                  includeText: including,
                },
              ]
            : views.map((view) =>
                view.name === editing ? { ...view, name: title } : view,
              ),
      };
    });
    if (!saved) {
      setMessage(problem);
      return;
    }
    reset();
    field.current?.focus();
  }
  return (
    <>
      <Action
        intent="secondary"
        type="button"
        ref={trigger}
        aria-haspopup="dialog"
        onClick={() => {
          reset();
          if (panel.current?.showModal) panel.current.showModal();
          else if (panel.current) panel.current.open = true;
          field.current?.focus();
        }}
      >
        Saved views
      </Action>
      <dialog
        className="preference-dialog saved-views"
        ref={panel}
        aria-labelledby="views-title"
        onCancel={(e) => {
          e.preventDefault();
          close();
        }}
      >
        <FormScreen
          title={<span id="views-title">Saved views</span>}
          onSubmit={save}
          actions={
            <>
              {editing !== null ? (
                <Action intent="cancel" type="button" onClick={reset}>
                  Cancel rename
                </Action>
              ) : null}
              <Action
                intent="save"
                type="submit"
                disabled={
                  library.enabled &&
                  (!library.ready || library.busy || !!library.draft)
                }
              >
                {editing === null ? "Save view" : "Save name"}
              </Action>
            </>
          }
          header={
            <IconButton
              aria-label="Close saved views"
              type="button"
              onClick={close}
            >
              <Icon name="close" />
            </IconButton>
          }
        >
          <TextField
            label="View name"
            ref={field}
            value={name}
            onChange={(e) => setName(e.target.value)}
            maxLength={80}
          />
          {editing === null ? (
            <>
              <p>
                {library.enabled
                  ? "Views are shared with your signed-in devices."
                  : "Views are shared in this browser profile."}{" "}
                Search text may be sensitive and is omitted by default.
              </p>
              {applied.has("query") ? (
                <Checkbox
                  label="Include search text"
                  checked={including}
                  onChange={(e) => setIncluding(e.target.checked)}
                />
              ) : null}
            </>
          ) : null}
        </FormScreen>
        {message ? <p role="alert">{message}</p> : null}
        {library.enabled && (
          <>
            {library.problem && <p role="alert">{library.problem}</p>}
            {library.draft && (
              <>
                <Action
                  intent="retry"
                  type="button"
                  disabled={library.busy}
                  onClick={library.retry}
                >
                  Retry draft
                </Action>
                <Action
                  intent="reset"
                  type="button"
                  disabled={library.busy}
                  onClick={library.discard}
                >
                  Discard draft
                </Action>
              </>
            )}
            <Action
              intent="refresh"
              type="button"
              disabled={library.busy}
              onClick={() => void library.refresh()}
            >
              Refresh shared views
            </Action>
            {legacyViews.length > 0 && (
              <FormSection title="Views from this browser">
                <Checkbox
                  label="Include search text from these views"
                  checked={legacyText}
                  onChange={(event) => setLegacyText(event.target.checked)}
                />
                <Action
                  intent="save"
                  type="button"
                  disabled={!library.ready || library.busy || !!library.draft}
                  onClick={importViews}
                >
                  Import non-conflicting browser views
                </Action>
              </FormSection>
            )}
          </>
        )}
        {prefs.views.length ? (
          <ul>
            {prefs.views.map((view) => (
              <li key={view.name}>
                <Action
                  intent="open"
                  type="button"
                  aria-label={"Open " + view.name}
                  onClick={() => {
                    close();
                    open(new URLSearchParams(view.params));
                  }}
                >
                  {view.name}
                </Action>
                <Action
                  intent="secondary"
                  type="button"
                  aria-label={"Rename " + view.name}
                  onClick={() => {
                    reset();
                    setName(view.name);
                    setEditing(view.name);
                    field.current?.focus();
                  }}
                >
                  Rename
                </Action>
                <Action
                  intent="delete"
                  type="button"
                  aria-label={"Delete view " + view.name}
                  aria-haspopup="dialog"
                  disabled={removalBlocked}
                  onClick={() => setRemoving(view)}
                >
                  Delete view
                </Action>
              </li>
            ))}
          </ul>
        ) : (
          <p>
            {library.enabled
              ? "No saved views on this account."
              : "No saved views in this browser."}
          </p>
        )}
      </dialog>
      {removing && (
        <SavedViewRemoval
          name={removing.name}
          scope={library.enabled ? "account" : "browser"}
          busy={removalBlocked}
          onClose={() => setRemoving(null)}
          onConfirm={remove}
        />
      )}
    </>
  );
}
