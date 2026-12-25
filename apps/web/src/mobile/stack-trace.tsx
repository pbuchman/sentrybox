import { useState } from "react";
import type { NormalizedFrame } from "../api/client.js";
import { supplied } from "../components/stack-trace.js";
import { Glyph } from "./glyph.js";
import "./stack-trace.css";

type Frames = readonly NormalizedFrame[];

function sourceLines(value: unknown): string[] {
  return Array.isArray(value)
    ? value.filter((line: unknown): line is string => typeof line === "string")
    : [];
}

function Frame({
  frame,
  number,
  featured,
  full,
}: {
  frame: NormalizedFrame;
  number: number;
  featured: boolean;
  full: boolean;
}) {
  const fn = supplied(frame.function) ?? supplied(frame.module) ?? "anonymous";
  const path =
    supplied(frame.abs_path) ?? supplied(frame.filename) ?? "Unknown source";
  const parts = path.split(/[/\\]/u);
  const basename = parts.pop() || path;
  const prefix = parts.length
    ? "…/" + (parts.at(-1) ? parts.at(-1) + "/" : "")
    : "";
  const line = typeof frame.lineno === "number" ? ":" + frame.lineno : "";
  const column =
    typeof frame.colno === "number"
      ? (line ? ":" : " · col ") + frame.colno
      : "";
  const before = sourceLines(frame.pre_context);
  const current = supplied(frame.context_line);
  const after = sourceLines(frame.post_context);
  const hasCode = current !== null || before.length > 0 || after.length > 0;
  const expandable = path !== basename || hasCode;
  const [expanded, setExpanded] = useState(featured && hasCode);
  const label = featured
    ? "Last app frame"
    : frame.in_app === false
      ? "Library"
      : frame.in_app !== true
        ? "Unclassified"
        : null;
  const row = (
    <span className="sb-frame-title">
      <span className="sb-frame-index sb-visually-hidden">
        {String(number).padStart(2, "0")}
      </span>{" "}
      {label && (
        <small className={featured ? "sb-visually-hidden" : undefined}>
          {label}
        </small>
      )}{" "}
      <b>{fn}</b>{" "}
      <code title={path}>
        <bdi dir="ltr">
          {!expanded || (hasCode && !full) ? (
            <>
              {prefix}
              <span>{basename}</span>
            </>
          ) : (
            <span>{path}</span>
          )}
          <strong>
            {line}
            {column}
          </strong>
        </bdi>
      </code>
    </span>
  );
  return (
    <div className="sb-frame">
      {expandable ? (
        <button
          type="button"
          className="sb-frame-row"
          aria-expanded={expanded}
          onClick={() => setExpanded(!expanded)}
        >
          {row}
          <Glyph name={expanded ? "up" : "down"} size={16} />
        </button>
      ) : (
        <div className="sb-frame-row">{row}</div>
      )}
      {expanded && hasCode && (
        <div className="sb-frame-lines" aria-label="Code context">
          {[...before, current, ...after].map((text, index) => {
            if (text === null) return null;
            const n =
              typeof frame.lineno === "number"
                ? frame.lineno + index - before.length
                : null;
            return (
              <code key={index} data-fault={index === before.length}>
                <span>{n !== null && n > 0 && n}</span>
                {text}
              </code>
            );
          })}
        </div>
      )}
    </div>
  );
}

function Libraries({
  frames,
  start,
  full,
}: {
  frames: Frames;
  start: number;
  full: boolean;
}) {
  const [open, setOpen] = useState(false);
  const count = frames.length;
  return (
    <>
      {!full && (
        <button
          className="sb-library-group"
          type="button"
          aria-expanded={open}
          onClick={() => setOpen(!open)}
        >
          <span className="sb-frame-index">
            {start}
            {count > 1 && "–" + (start + count - 1)}
          </span>{" "}
          {count} library {count === 1 ? "frame" : "frames"}
          <Glyph name={open ? "up" : "down"} size={16} />
        </button>
      )}
      {(full || open) &&
        frames.map((frame, offset) => (
          <Frame
            key={offset}
            frame={frame}
            number={start + offset}
            featured={false}
            full={full}
          />
        ))}
    </>
  );
}

export function MobileStackTrace({ frames }: { frames: Frames }) {
  const [full, setFull] = useState(false);
  const [showAll, setShowAll] = useState(false);
  const lastApp = frames.findLastIndex((frame) => frame.in_app === true);
  // Only an explicit false marks a library. Missing SDK flags remain visible.
  // All restores SDK order.
  const candidates = frames.flatMap((f, i) => (f.in_app === false ? [] : [i]));
  const remaining = candidates.length - 3;
  // Reserve one preview slot for the last confirmed app frame, even when
  // newer frames lack SDK flags. Keep the original frame numbers.
  const preview = candidates.slice(-3);
  if (lastApp >= 0 && !preview.includes(lastApp)) preview[0] = lastApp;
  const compact = !full && !showAll && remaining > 0;
  const start = compact ? preview[0]! : 0;
  const rows = [];
  for (let i = start; i < frames.length;) {
    const index = i;
    const frame = frames[i++]!;
    if (frame.in_app === false) {
      while (i < frames.length && frames[i]?.in_app === false) i++;
      rows.push(
        <Libraries
          key={index}
          frames={frames.slice(index, i)}
          start={index + 1}
          full={full}
        />,
      );
    } else {
      if (compact && !preview.includes(index)) continue;
      rows.push(
        <Frame
          key={index}
          frame={frame}
          number={index + 1}
          featured={lastApp === index}
          full={full}
        />,
      );
    }
  }
  return (
    <section className="sb-card sb-trace" aria-label="Stack trace">
      <header>
        <h2>Stack trace</h2>
        {frames.length > 0 && (
          <>
            <span>
              {frames.length} {frames.length === 1 ? "frame" : "frames"}
            </span>
            <div role="group" aria-label="Stack trace view">
              <button
                type="button"
                aria-pressed={!full}
                onClick={() => setFull(false)}
              >
                In-app
              </button>
              <button
                type="button"
                aria-pressed={full}
                onClick={() => setFull(true)}
              >
                All
              </button>
            </div>
          </>
        )}
      </header>
      {!frames.length ? (
        <p>No stack frames supplied by the SDK.</p>
      ) : (
        lastApp === -1 && <p>The SDK did not mark an application frame.</p>
      )}
      {full ? rows : rows.reverse()}
      {!full && remaining > 0 && (
        <button
          className="sb-more-frames"
          type="button"
          aria-expanded={showAll}
          onClick={() => setShowAll(!showAll)}
        >
          {showAll
            ? "Show fewer frames"
            : "Show remaining " +
              remaining +
              (remaining === 1 ? " frame" : " frames")}
          <Glyph name={showAll ? "up" : "down"} size={16} />
        </button>
      )}
    </section>
  );
}
