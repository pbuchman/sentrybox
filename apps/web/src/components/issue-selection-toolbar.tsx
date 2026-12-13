import { useLayoutEffect, useRef } from "react";

interface IssueSelectionToolbarProps {
  readonly mobile: boolean;
  readonly readOnly: boolean;
  readonly dateLabel: string;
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
  mobile,
  readOnly,
  dateLabel,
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

  const heading = mobile ? undefined : "columnheader";
  return (
    <div
      className={"queue-header" + (selected > 0 ? " has-selection" : "")}
      role={mobile ? "group" : "row"}
      aria-label={mobile ? "Issue selection" : undefined}
    >
      {!readOnly ? (
        <div role={heading} className="queue-selection">
          <label className="issue-select-displayed">
            <input
              ref={masterRef}
              type="checkbox"
              checked={displayed > 0 && selected === displayed}
              onChange={onToggleAll}
              disabled={disabled || displayed === 0}
            />
            <span className="sr-only">
              Select displayed issues ({displayed})
            </span>
          </label>
        </div>
      ) : null}
      <span className="queue-identity" role={heading}>
        {mobile && !readOnly ? "Select displayed issues" : "Issue"}
      </span>
      <span className="queue-chart" role={heading}>
        Activity
      </span>
      <span className="queue-count" role={heading}>
        Events
      </span>
      <span className="queue-date" role={heading}>
        {dateLabel}
      </span>
      <span className="queue-actions" role={heading}>
        <span className="sr-only">Actions</span>
      </span>
      {selected > 0 && !readOnly ? (
        <div
          className="issue-selection-actions"
          role={mobile ? "group" : "columnheader"}
          aria-label="Issue selection"
        >
          <span>{issueCount(selected)} selected</span>
          <button
            type="button"
            className="button issue-clear-selection"
            aria-label="Clear selection"
            title="Clear selection"
            disabled={disabled}
            onClick={() => {
              returnToMaster.current = true;
              onClear();
            }}
          >
            <span aria-hidden="true">×</span> <span>Clear selection</span>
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
