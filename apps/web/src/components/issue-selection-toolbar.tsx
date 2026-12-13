import { useLayoutEffect, useRef } from "react";

interface IssueSelectionToolbarProps {
  readonly displayed: number;
  readonly selected: number;
  readonly resolvable: number;
  readonly disabled: boolean;
  readonly onToggleAll: () => void;
  readonly onClear: () => void;
  readonly archivable: number;
  readonly restorable: number;
  readonly onArchive: (hide: boolean) => void;
  readonly onResolve: () => void;
  readonly onDelete: () => void;
}

export function issueCount(count: number): string {
  return `${String(count)} ${count === 1 ? "issue" : "issues"}`;
}

export function IssueSelectionToolbar({
  displayed,
  selected,
  resolvable,
  disabled,
  onToggleAll,
  onClear,
  archivable,
  restorable,
  onArchive,
  onResolve,
  onDelete,
}: IssueSelectionToolbarProps) {
  const masterRef = useRef<HTMLInputElement>(null);
  const returnToMaster = useRef(false);
  useLayoutEffect(() => {
    if (masterRef.current !== null)
      masterRef.current.indeterminate = selected > 0 && selected < displayed;
    if (returnToMaster.current && selected === 0) {
      returnToMaster.current = false;
      masterRef.current?.focus();
    }
  }, [displayed, selected]);

  return (
    <div
      className={`issue-selection-toolbar${selected > 0 ? " issue-selection-toolbar-active" : ""}`}
      role="group"
      aria-label="Issue selection"
    >
      <label className="issue-select-displayed">
        <input
          ref={masterRef}
          type="checkbox"
          checked={displayed > 0 && selected === displayed}
          onChange={onToggleAll}
          disabled={disabled || displayed === 0}
        />
        <span>Select displayed issues ({displayed})</span>
      </label>
      {selected > 0 ? (
        <div className="issue-selection-actions">
          <span>{issueCount(selected)} selected</span>
          <button
            type="button"
            className="button issue-clear-selection"
            disabled={disabled}
            onClick={() => {
              returnToMaster.current = true;
              onClear();
            }}
          >
            Clear selection
          </button>
          {archivable > 0 ? (
            <button
              type="button"
              className="button"
              disabled={disabled}
              onClick={() => onArchive(true)}
            >
              Archive here
            </button>
          ) : null}
          {restorable > 0 ? (
            <button
              type="button"
              className="button"
              disabled={disabled}
              onClick={() => onArchive(false)}
            >
              Unarchive
            </button>
          ) : null}
          <button
            type="button"
            className="button button-primary"
            disabled={disabled || resolvable === 0}
            onClick={onResolve}
          >
            Resolve {issueCount(resolvable)}
          </button>
          <button
            type="button"
            className="button button-danger"
            disabled={disabled}
            onClick={onDelete}
            data-issue-delete
          >
            Delete {issueCount(selected)}
          </button>
          {selected !== resolvable ? (
            <small>{issueCount(selected - resolvable)} already resolved</small>
          ) : null}
        </div>
      ) : null}
    </div>
  );
}
