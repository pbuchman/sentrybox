import { useRef, useState, type ReactElement } from "react";
import { usePreferences } from "../preferences.js";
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
      <button
        type="button"
        ref={trigger}
        className="button views-trigger"
        aria-haspopup="dialog"
        onClick={() => {
          reset();
          if (panel.current?.showModal) panel.current.showModal();
          else if (panel.current) panel.current.open = true;
          field.current?.focus();
        }}
      >
        Saved views
      </button>
      <dialog
        className="preference-dialog saved-views"
        ref={panel}
        aria-labelledby="views-title"
        onCancel={(e) => {
          e.preventDefault();
          close();
        }}
      >
        <div className="dialog-heading">
          <h2 id="views-title">Saved views</h2>
          <button
            className="button"
            aria-label="Close saved views"
            type="button"
            onClick={close}
          >
            <Icon name="close" />
          </button>
        </div>
        <form
          onSubmit={(e) => {
            e.preventDefault();
            save();
          }}
        >
          <label>
            View name
            <input
              ref={field}
              value={name}
              onChange={(e) => setName(e.target.value)}
              maxLength={80}
            />
          </label>
          {editing === null ? (
            <>
              <p>
                {library.enabled
                  ? "Views are shared with your signed-in devices."
                  : "Views are shared in this browser profile."}{" "}
                Search text may be sensitive and is omitted by default.
              </p>
              {applied.has("query") ? (
                <label>
                  <input
                    type="checkbox"
                    checked={including}
                    onChange={(e) => setIncluding(e.target.checked)}
                  />{" "}
                  Include search text
                </label>
              ) : null}
            </>
          ) : null}
          <button
            className="button button-primary"
            type="submit"
            disabled={
              library.enabled &&
              (!library.ready || library.busy || !!library.draft)
            }
          >
            {editing === null ? "Save view" : "Save name"}
          </button>
          {editing !== null ? (
            <button type="button" className="button" onClick={reset}>
              Cancel rename
            </button>
          ) : null}
        </form>
        {message ? <p role="alert">{message}</p> : null}
        {library.enabled && (
          <>
            {library.problem && <p role="alert">{library.problem}</p>}
            {library.draft && (
              <>
                <button
                  type="button"
                  disabled={library.busy}
                  onClick={library.retry}
                >
                  Retry draft
                </button>
                <button
                  type="button"
                  disabled={library.busy}
                  onClick={library.discard}
                >
                  Discard draft
                </button>
              </>
            )}
            <button
              type="button"
              disabled={library.busy}
              onClick={() => void library.refresh()}
            >
              Refresh shared views
            </button>
            {legacyViews.length > 0 && (
              <fieldset>
                <legend>Views from this browser</legend>
                <label>
                  <input
                    type="checkbox"
                    checked={legacyText}
                    onChange={(event) => setLegacyText(event.target.checked)}
                  />{" "}
                  Include search text from these views
                </label>
                <button
                  type="button"
                  disabled={!library.ready || library.busy || !!library.draft}
                  onClick={importViews}
                >
                  Import non-conflicting browser views
                </button>
              </fieldset>
            )}
          </>
        )}
        {prefs.views.length ? (
          <ul>
            {prefs.views.map((view) => (
              <li key={view.name}>
                <button
                  type="button"
                  aria-label={"Open " + view.name}
                  onClick={() => {
                    close();
                    open(new URLSearchParams(view.params));
                  }}
                >
                  {view.name}
                </button>
                <button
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
                </button>
                <button
                  type="button"
                  aria-label={"Remove " + view.name}
                  onClick={() => {
                    if (
                      !change(({ views }) => ({
                        views: views.filter((v) => v.name !== view.name),
                      }))
                    ) {
                      setMessage("View not removed. Check browser storage.");
                      return;
                    }
                    reset();
                    field.current?.focus();
                  }}
                >
                  Remove
                </button>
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
    </>
  );
}
