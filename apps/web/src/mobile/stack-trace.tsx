import { useState } from "react";
import type { NormalizedFrame } from "../api/client.js";
import { CodeContext, supplied } from "../components/stack-trace.js";
import { Glyph } from "./glyph.js";
import "./stack-trace.css";

type Frames = readonly NormalizedFrame[];

function Frame({
  frame,
  number,
  featured,
}: {
  frame: NormalizedFrame;
  number: number;
  featured: boolean;
}) {
  const [expanded, setExpanded] = useState(false);
  const fn = supplied(frame.function) ?? supplied(frame.module) ?? "anonymous";
  const filename = supplied(frame.filename);
  const path = supplied(frame.abs_path) ?? filename;
  const source = filename ?? path ?? "Unknown source";
  const basename = source.split(/[/\\]/u).pop() || source;
  const line = typeof frame.lineno === "number" ? ":" + frame.lineno : "";
  const column =
    typeof frame.colno === "number"
      ? (line ? ":" : " · col ") + frame.colno
      : "";
  const label = featured
    ? "Last app frame"
    : frame.in_app === false
      ? "Library"
      : frame.in_app !== true
        ? "Unclassified"
        : null;
  const row = (
    <>
      <span className="sb-frame-index">{String(number).padStart(2, "0")}</span>{" "}
      <span>
        {label && <small>{label}</small>} <b>{fn}</b>{" "}
        <code>
          {basename}
          <strong>
            {line}
            {column}
          </strong>
        </code>
      </span>
    </>
  );
  return (
    <div className="sb-frame" data-featured={featured}>
      {path && path !== basename ? (
        <>
          <button
            type="button"
            className="sb-frame-row"
            aria-expanded={expanded}
            onClick={() => setExpanded(!expanded)}
          >
            {row}
            <Glyph name="down" size={16} />
          </button>
          {expanded && <code className="sb-frame-path">{path}</code>}
        </>
      ) : (
        <div className="sb-frame-row">{row}</div>
      )}
      <CodeContext frame={frame} />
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
          <span>
            {count} library {count === 1 ? "frame" : "frames"}
          </span>
          <Glyph name="down" size={16} />
        </button>
      )}
      {(full || open) &&
        frames.map((frame, offset) => (
          <Frame
            key={offset}
            frame={frame}
            number={start + offset}
            featured={false}
          />
        ))}
    </>
  );
}

export function MobileStackTrace({ frames }: { frames: Frames }) {
  const [full, setFull] = useState(false);
  const lastApp = frames.findLastIndex((frame) => frame.in_app === true);
  const rows = [];
  let hasLibraries = false;
  for (let i = 0; i < frames.length;) {
    const start = i;
    const frame = frames[i++]!;
    if (frame.in_app === false) {
      // Only an explicit false marks a library. Missing SDK flags remain visible.
      hasLibraries = true;
      while (frames[i]?.in_app === false) i++;
      rows.push(
        <Libraries
          key={start}
          frames={frames.slice(start, i)}
          start={start + 1}
          full={full}
        />,
      );
    } else {
      rows.push(
        <Frame
          key={start}
          frame={frame}
          number={start + 1}
          featured={lastApp === start}
        />,
      );
    }
  }
  return (
    <section className="sb-card sb-trace" aria-label="Stack trace">
      <header>
        <h2>Stack trace</h2>
        {frames.length > 0 && (
          <span>
            {frames.length} {frames.length === 1 ? "frame" : "frames"}
          </span>
        )}
      </header>
      {!frames.length ? (
        <p>No stack frames supplied by the SDK.</p>
      ) : (
        lastApp === -1 && <p>The SDK did not mark an application frame.</p>
      )}
      {hasLibraries && (
        <div role="group" aria-label="Stack trace view">
          <button
            type="button"
            aria-pressed={!full}
            onClick={() => setFull(false)}
          >
            App frames
          </button>
          <button
            type="button"
            aria-pressed={full}
            onClick={() => setFull(true)}
          >
            Full stack
          </button>
        </div>
      )}
      {rows}
    </section>
  );
}
