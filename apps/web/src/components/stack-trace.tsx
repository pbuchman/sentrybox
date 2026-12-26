import type { NormalizedFrame } from "../api/client.js";

export function supplied(value: unknown): string | null {
  return typeof value === "string" && value.trim() ? value : null;
}
export function contextLines(value: unknown): string[] {
  return Array.isArray(value)
    ? value.filter((line: unknown): line is string => typeof line === "string")
    : [];
}
export function CodeContext({ frame }: { frame: NormalizedFrame }) {
  const before = contextLines(frame.pre_context);
  const line = supplied(frame.context_line);
  const after = contextLines(frame.post_context);
  if (!line && !before.length && !after.length) return null;
  return (
    <details className="frame-code">
      <summary>Code context</summary>
      <pre>
        <code>
          {before.length ? before.join("\n") + "\n" : null}
          {line ? <mark>{line}</mark> : null}
          {after.length ? "\n" + after.join("\n") : null}
        </code>
      </pre>
    </details>
  );
}
function FrameList({
  frames,
  label,
}: {
  frames: readonly NormalizedFrame[];
  label: string;
}) {
  return (
    <ol className="frame-list" aria-label={label}>
      {frames.map((frame, index) => {
        const file =
          supplied(frame.filename) ??
          supplied(frame.abs_path) ??
          "Unknown source";
        const cut = Math.max(file.lastIndexOf("/"), file.lastIndexOf("\\")) + 1;
        const line =
          typeof frame.lineno === "number" ? ":" + String(frame.lineno) : "";
        const column =
          typeof frame.colno === "number"
            ? (line ? ":" : " · col ") + String(frame.colno)
            : "";
        return (
          <li key={index}>
            <span className="frame-index" aria-hidden="true">
              {String(index + 1).padStart(2, "0")}
            </span>
            <span className="frame-function">
              {supplied(frame.function) ??
                supplied(frame.module) ??
                "anonymous"}
            </span>
            <span className="frame-location">
              {file.slice(0, cut)}
              <span className="source-tail">
                {file.slice(cut)}
                {line}
                {column}
              </span>
            </span>
            <CodeContext frame={frame} />
          </li>
        );
      })}
    </ol>
  );
}
export function StackTrace({ frames }: { frames: readonly NormalizedFrame[] }) {
  const application = frames.filter((frame) => frame.in_app === true);
  const libraries = frames.filter((frame) => frame.in_app !== true);
  return (
    <>
      {application.length ? (
        <FrameList frames={application} label="Application stack frames" />
      ) : (
        <p className="empty-inline">
          The SDK did not mark an application frame.{" "}
          {libraries.length
            ? "Inspect the library frames below."
            : "Review the available event evidence below."}
        </p>
      )}
      {libraries.length ? (
        <details className="compact-disclosure">
          <summary>
            Library frames <span>{String(libraries.length)}</span>
          </summary>
          <FrameList frames={libraries} label="Library stack frames" />
        </details>
      ) : null}
    </>
  );
}
