import { useId, useRef } from "react";
import type { OperatorRow } from "../api/operator-contract.js";
import { ageText, cardTitle } from "./dashboard-model.js";
import { MobileDot } from "./dot.js";
import { Environment } from "./environment.js";
import { Glyph } from "./glyph.js";

export type Swipe = "resolve" | "hide";
type Props = {
  row: OperatorRow;
  now: number;
  single: boolean;
  hidden: boolean;
  state: string;
  period: string;
  refreshDot?: (() => void) | undefined;
  revealed: Swipe | null;
  reveal(action: Swipe | null): void;
  open(action?: Swipe): void;
};

export function IssueListCard({
  row,
  now,
  single,
  hidden,
  state,
  period,
  refreshDot,
  revealed,
  reveal,
  open,
}: Props) {
  const foot = useId();
  const start = useRef<{ id: number; x: number; y: number } | null>(null);
  const dragged = useRef(false);
  const canSwipe = row.status === "unresolved";
  const environment = row.source.environment.toLowerCase();
  const projectName = row.project.name;
  // Suppress a duplicate suffix only when the adjacent badge says exactly
  // the same thing. Staging and mismatched environments must remain visible.
  const suffix = /\s+(prod|dev)$/iu.exec(projectName);
  const label =
    suffix?.index && suffix[1]?.toLowerCase() === environment
      ? projectName.slice(0, suffix.index)
      : projectName;
  const action = canSwipe && !(hidden && revealed === "hide") ? revealed : null;
  // A swipe only exposes a shortcut. The detail screen rechecks the exact
  // occurrence before offering the existing action and its confirmation.
  return (
    <li
      className="sb-list-row"
      data-reveal={action ?? undefined}
      onKeyDown={(event) => {
        if (event.key === "Escape") reveal(null);
      }}
    >
      {action && (
        <button
          type="button"
          className="sb-list-shortcut"
          onClick={() => open(action)}
        >
          <Glyph name={action === "resolve" ? "check" : "hide"} size={23} />
          {action === "resolve" ? "Resolve" : "Hide"}
        </button>
      )}
      <div className="sb-list-surface">
        <button
          type="button"
          className="sb-quiet sb-list-main"
          aria-describedby={foot}
          onPointerDown={(event) => {
            if (!event.isPrimary || event.button !== 0) return;
            dragged.current = false;
            start.current = {
              id: event.pointerId,
              x: event.clientX,
              y: event.clientY,
            };
            event.currentTarget.setPointerCapture?.(event.pointerId);
          }}
          onPointerCancel={() => {
            start.current = null;
            dragged.current = true;
          }}
          onPointerUp={(event) => {
            const origin = start.current;
            if (!origin || event.pointerId !== origin.id) return;
            start.current = null;
            const dx = event.clientX - origin.x,
              dy = event.clientY - origin.y;
            dragged.current = Math.abs(dx) > 10 || Math.abs(dy) > 10;
            if (
              !canSwipe ||
              Math.abs(dx) < 48 ||
              Math.abs(dx) < Math.abs(dy) * 1.5
            )
              return;
            if (action) reveal(null);
            else if (dx > 0) reveal("resolve");
            else if (!hidden) reveal("hide");
          }}
          onClick={(event) => {
            if (event.detail && dragged.current) return;
            if (action) reveal(null);
            else open();
          }}
        >
          <span className="sb-list-meta">
            <span className="sb-list-level" data-level={row.matchingLevel}>
              {row.matchingLevel}
            </span>
            <span>·</span>
            <span className="sb-list-id">#{row.id}</span>
            {!single && (
              <>
                <span>·</span>
                <bdi title={projectName}>
                  {label}
                  {label !== projectName && (
                    <span className="sb-visually-hidden">
                      {projectName.slice(label.length)}
                    </span>
                  )}
                </bdi>
              </>
            )}
            <span
              className="sb-list-env"
              data-env={environment}
              title={row.source.environment}
            >
              <Environment name={row.source.environment} />
            </span>
            <time
              dateTime={row.lastMatchingAt}
              aria-label={
                "Last received " + ageText(row.lastMatchingAt, now, "spoken")
              }
            >
              {ageText(row.lastMatchingAt, now)}
            </time>
          </span>
          <strong>{cardTitle(row.source.title || row.title)}</strong>
        </button>
        <span className="sb-list-stats" id={foot}>
          <span>{row.source.service ?? "Unknown service"}</span>
          {" · "}
          <b>
            {row.matchingCount === row.occurrenceCount
              ? row.matchingCount
              : row.matchingCount + " of " + row.occurrenceCount}{" "}
            {row.occurrenceCount === 1 ? "event" : "events"}
          </b>
          {period && " · " + period}
          {state && " · "}
          {state && <b>{state}</b>}
          {hidden && " · Hidden here"}
        </span>
        {refreshDot && (
          <div className="sb-list-dot" inert={!!action}>
            <MobileDot
              project={row.project}
              issueId={row.id}
              detail={row.dot}
              selection={
                canSwipe
                  ? {
                      eventId: row.matchingEventId,
                      validator: row.validator,
                      environment: row.source.environment,
                    }
                  : null
              }
              onChange={refreshDot}
            />
          </div>
        )}
      </div>
    </li>
  );
}
