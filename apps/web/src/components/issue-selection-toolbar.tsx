import { useLayoutEffect, useRef, useState, type ReactNode } from "react";
import { outsideFilterNotice } from "../issue-query.js";
import { agentResolutionNotice } from "../batch-issues.js";

interface IssueSelectionToolbarProps {
  readonly mobile: boolean;
  readonly refreshNotice?: ReactNode;
  readonly readOnly: boolean;
  readonly dateLabel: string;
  readonly displayed: number;
  readonly selected: number;
  readonly resolvable: number;
  readonly cancelsTasks: boolean;
  readonly sendable: number;
  readonly onSend: () => void;
  readonly reopenOutsideCount: number;
  readonly disabled: boolean;
  readonly onToggleAll: () => void;
  readonly onClear: () => void;
  readonly archivable: number;
  readonly restorable: number;
  readonly onArchive: (hide: boolean) => void;
  readonly matchingCount: number;
  readonly eventCount: number;
  readonly onReopen: () => void;
  readonly onResolve: () => void;
  readonly onDelete: () => void;
}

export function issueCount(count: number): string {
  return `${String(count)} ${count === 1 ? "issue" : "issues"}`;
}

// Bottom actions can wrap differently when status, selection or viewport changes.
function reserveActions(bar: HTMLDivElement | null) {
  const page = bar?.closest<HTMLElement>(".issues-page");
  if (!bar || !page || typeof ResizeObserver === "undefined") return;
  const measure = () =>
    page.style.setProperty(
      "--selection-height",
      String(bar.offsetHeight) + "px",
    );
  measure();
  const observer = new ResizeObserver(measure);
  observer.observe(bar, { box: "border-box" });
  return () => {
    observer.disconnect();
    page.style.removeProperty("--selection-height");
  };
}

export function IssueSelectionToolbar({
  mobile,
  refreshNotice,
  readOnly,
  dateLabel,
  displayed,
  selected,
  resolvable,
  cancelsTasks,
  sendable,
  onSend,
  reopenOutsideCount,
  disabled,
  onToggleAll,
  onClear,
  archivable,
  restorable,
  onArchive,
  eventCount,
  matchingCount,
  onReopen,
  onResolve,
  onDelete,
}: IssueSelectionToolbarProps) {
  const menu = useRef<HTMLDetailsElement>(null);
  useLayoutEffect(() => {
    const close = (e: Event) => {
      if (
        menu.current?.open &&
        e.target instanceof Node &&
        !menu.current.contains(e.target)
      )
        menu.current.open = false;
    };
    document.addEventListener("pointerdown", close);
    document.addEventListener("focusin", close);
    return () => {
      document.removeEventListener("pointerdown", close);
      document.removeEventListener("focusin", close);
    };
  }, []);
  const header = useRef<HTMLDivElement>(null);
  const [narrow, setNarrow] = useState(false);
  useLayoutEffect(() => {
    const el = header.current;
    if (!el || typeof ResizeObserver === "undefined") return;
    const measure = () =>
      setNarrow(el.clientWidth > 0 && el.clientWidth < (sendable ? 1060 : 940));
    measure();
    const observer = new ResizeObserver(measure);
    observer.observe(el);
    return () => observer.disconnect();
  }, [sendable]);
  const inMenu = !mobile && narrow;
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

  const archiveActions = (
    <>
      {sendable > 0 && (
        <button
          type="button"
          className="button"
          disabled={disabled}
          aria-label={"Send " + issueCount(sendable) + " to agent"}
          title="Send the matching occurrence of each open issue without an existing agent task"
          onKeyDown={(e) => {
            if (e.repeat) e.preventDefault();
          }}
          onClick={(e) => {
            if (e.detail > 1) return;
            if (menu.current) menu.current.open = false;
            onSend();
          }}
        >
          Send {sendable} to agent
        </button>
      )}
      {archivable > 0 ? (
        <button
          type="button"
          className="button"
          disabled={disabled}
          onClick={() => toggleArchive(true)}
        >
          Archive here
        </button>
      ) : null}
      {restorable > 0 ? (
        <button
          type="button"
          className="button"
          disabled={disabled}
          onClick={() => toggleArchive(false)}
        >
          Unarchive
        </button>
      ) : null}
    </>
  );
  function toggleArchive(hide: boolean) {
    if (menu.current) menu.current.open = false;
    onArchive(hide);
  }
  const heading = mobile ? undefined : "columnheader";
  const compactCounts = selected > 9;
  const splitCounts = !compactCounts && selected !== resolvable;
  return (
    <div
      ref={header}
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
          ref={mobile ? reserveActions : undefined}
          className="issue-selection-actions"
          role={mobile ? "group" : "columnheader"}
          aria-label="Issue selection"
        >
          <span
            className={
              splitCounts ? "selection-impact split-counts" : "selection-impact"
            }
          >
            <span>
              <span>
                {compactCounts ? String(selected) : issueCount(selected)}{" "}
                selected
              </span>
              {selected !== resolvable ? (
                <small>
                  {compactCounts
                    ? String(selected - resolvable)
                    : issueCount(selected - resolvable)}{" "}
                  already resolved
                </small>
              ) : null}
            </span>
            <span>
              {eventCount === matchingCount
                ? (selected === 1 ? "Full group · " : "Full groups · ") +
                  String(eventCount) +
                  (eventCount === 1 ? " event" : " events")
                : "All " +
                  String(eventCount) +
                  " events · " +
                  String(matchingCount) +
                  " match"}
            </span>
          </span>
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
          {inMenu ? null : archiveActions}
          <button
            type="button"
            className="button button-primary"
            disabled={disabled || resolvable === 0}
            onKeyDown={(e) => {
              if (e.repeat) e.preventDefault();
            }}
            onClick={(e) => {
              if (e.detail < 2) onResolve();
            }}
            aria-label={"Resolve " + issueCount(resolvable)}
            aria-describedby={
              cancelsTasks ? "agent-resolution-impact" : undefined
            }
          >
            Resolve {String(resolvable)}
            <span className="issue-suffix">
              {resolvable === 1 ? "issue" : "issues"}
            </span>
          </button>
          {selected > resolvable || inMenu ? (
            <details
              ref={menu}
              className="selection-more"
              onKeyDown={(e) => {
                if (e.key === "Escape") {
                  e.preventDefault();
                  e.currentTarget.open = false;
                  e.currentTarget.querySelector("summary")?.focus();
                }
              }}
            >
              <summary className="button" aria-label="More group actions">
                More
              </summary>
              <div>
                {inMenu ? (
                  <div className="secondary-archive">{archiveActions}</div>
                ) : null}
                {selected > resolvable ? (
                  <>
                    <p>
                      {selected - resolvable === 1
                        ? "Reopen the whole group."
                        : "Reopen whole groups."}{" "}
                      {outsideFilterNotice(reopenOutsideCount)}{" "}
                      {String(resolvable)} already open will be skipped.
                    </p>
                    <button
                      className="button"
                      type="button"
                      disabled={disabled}
                      onKeyDown={(e) => {
                        if (e.repeat) e.preventDefault();
                      }}
                      onClick={(e) => {
                        if (e.detail > 1) return;
                        if (menu.current) menu.current.open = false;
                        onReopen();
                      }}
                    >
                      Reopen {issueCount(selected - resolvable)}
                    </button>
                  </>
                ) : null}
              </div>
            </details>
          ) : null}
          <button
            type="button"
            aria-label={"Delete " + issueCount(selected)}
            className="button button-danger"
            disabled={disabled}
            onClick={onDelete}
            data-issue-delete
          >
            Delete {String(selected)}
            <span className="issue-suffix">
              {selected === 1 ? "issue" : "issues"}
            </span>
          </button>
          {refreshNotice}
          {cancelsTasks && (
            <span id="agent-resolution-impact" role="status">
              {agentResolutionNotice}
            </span>
          )}
        </div>
      ) : null}
    </div>
  );
}
