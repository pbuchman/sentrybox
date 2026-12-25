import { IconButton } from "../design-system/controls.js";
import {
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
  type ReactElement,
} from "react";
import { createPortal } from "react-dom";
import type { OperatorApi, EventDetail } from "../api/client.js";
import type { OperatorRow } from "../api/operator-contract.js";
import { Icon } from "./icons.js";

interface PreviewProps {
  readonly api: OperatorApi;
  readonly row: OperatorRow;
  readonly dismiss: () => void;
  readonly anchor: HTMLElement;
  readonly hold: () => void;
  readonly leave: () => void;
}

function firstFrame(event: EventDetail) {
  const frames = event.normalized.exception?.frames;
  if (!Array.isArray(frames)) return null;
  const frame = frames.find((item) => item?.in_app === true);
  if (!frame) return null;
  const location = [frame.filename, frame.lineno, frame.colno]
    .filter((value) => typeof value === "number" || typeof value === "string")
    .join(":");
  return (
    [typeof frame.function === "string" ? frame.function : "", location]
      .filter(Boolean)
      .join(" · ") || null
  );
}
export function QuickLook({
  api,
  row,
  dismiss,
  anchor,
  hold,
  leave,
}: PreviewProps): ReactElement {
  const panel = useRef<HTMLElement>(null);
  const [event, setEvent] = useState<EventDetail | null>();
  const [failed, setFailed] = useState(false);
  useEffect(() => {
    const controller = new AbortController();
    const signal = controller.signal;
    void api
      .getIssueEvent(row.id, row.matchingEventId, signal)
      .then((value) => {
        if (signal.aborted) return;
        setEvent(
          value &&
            value.issueId === row.id &&
            value.projectId === Number(row.project.id) &&
            value.eventId === row.matchingEventId
            ? value
            : null,
        );
      })
      .catch(() => {
        if (!signal.aborted) setFailed(true);
      });
    return () => controller.abort();
  }, [api, row]);
  useLayoutEffect(() => {
    const target = panel.current;
    if (!target) return;
    function position() {
      if (!target) return;
      const box = anchor.getBoundingClientRect();
      const gap = 8;
      const above = box.top - gap - target.offsetHeight;
      const below = box.bottom + gap;
      const y =
        below + target.offsetHeight <= innerHeight - gap
          ? below
          : above >= gap
            ? above
            : Math.max(gap, innerHeight - target.offsetHeight - gap);
      target.style.top = String(y) + "px";
      target.style.left =
        String(
          Math.max(
            gap,
            Math.min(box.left, innerWidth - gap - target.offsetWidth),
          ),
        ) + "px";
    }
    position();
    window.addEventListener("resize", position);
    window.addEventListener("scroll", position, true);
    return () => {
      window.removeEventListener("resize", position);
      window.removeEventListener("scroll", position, true);
    };
  }, [anchor, event, failed]);
  useEffect(() => {
    function escape(e: KeyboardEvent) {
      if (e.key === "Escape") {
        e.stopPropagation();
        e.preventDefault();
        dismiss();
      }
    }
    function outside(e: Event) {
      if (
        e.target instanceof Node &&
        !panel.current?.contains(e.target) &&
        !anchor.contains(e.target)
      )
        dismiss();
    }
    document.addEventListener("keydown", escape, true);
    document.addEventListener("pointerdown", outside, true);
    // Dismiss before the next row's focus handler schedules its own preview.
    document.addEventListener("focusin", outside, true);
    return () => {
      document.removeEventListener("keydown", escape, true);
      document.removeEventListener("pointerdown", outside, true);
      document.removeEventListener("focusin", outside, true);
    };
  }, [anchor, dismiss]);
  const { source } = row;
  return createPortal(
    <section
      ref={panel}
      className="quick-look"
      aria-label="Quick look"
      onPointerEnter={hold}
      onPointerLeave={leave}
      onFocus={hold}
    >
      <header>
        <strong>
          {row.project.slug}#{row.id}
        </strong>
        <IconButton
          type="button"
          aria-label="Close quick look"
          onClick={dismiss}
        >
          <Icon name="close" size={16} />
        </IconButton>
      </header>
      <p>
        {source.exceptionType && !source.title.startsWith(source.exceptionType)
          ? source.exceptionType + ": "
          : ""}
        {source.title}
      </p>
      <dl>
        <dt>Service</dt>
        <dd>{source.service ?? "Unknown service"}</dd>
        <dt>Environment</dt>
        <dd>{source.environment}</dd>
        <dt>Release</dt>
        <dd>{source.release ?? "Unknown release"}</dd>
        <dt>Occurred</dt>
        <dd>{row.lastMatchingAt}</dd>
      </dl>
      <strong>First application frame</strong>
      <p className="preview-frame" role="status">
        {failed
          ? "Preview could not be loaded."
          : event === undefined
            ? "Loading frame…"
            : event === null
              ? "Occurrence unavailable."
              : (firstFrame(event) ?? "No application frame recorded.")}
      </p>
    </section>,
    document.body,
  );
}
