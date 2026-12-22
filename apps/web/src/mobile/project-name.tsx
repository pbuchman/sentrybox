import { scopeLabel, type Scope } from "../project-scope.js";
import type { ProjectEntry } from "../api/project-contract.js";
import { Glyph } from "./glyph.js";

export function ProjectName({
  name,
  disabled,
  compact = false,
}: {
  name: string;
  disabled?: boolean;
  compact?: boolean;
}) {
  // Keep the distinguishing suffix in view when several names share a prefix.
  const separator = Math.max(
    ...[" · ", " / ", " - ", " — "].map((part) => name.lastIndexOf(part)),
  );
  const split = separator > 0 && separator + 3 < name.length;
  let start = split ? separator + 3 : 0;
  if (compact && !split && name.length > 18) {
    const chars = Array.from(name);
    const middle = chars.slice(0, Math.ceil(chars.length / 2)).join("").length;
    const space = name.indexOf(" ", middle);
    start = space > 0 && space < name.length - 5 ? space + 1 : middle;
  }
  return (
    <span className="sb-project-name" data-compact={compact || undefined}>
      {start > 0 && <small>{name.slice(0, start)}</small>}
      <span className="sb-project-tail">
        <bdi>{name.slice(start)}</bdi>
      </span>
      {disabled && <small>Disabled · read only</small>}
    </span>
  );
}

export function ScopeButton({
  scope,
  items,
  open,
}: {
  scope: Scope | null;
  items: readonly ProjectEntry[];
  open(): void;
}) {
  const name = !scope
    ? "Choose projects"
    : scope.kind === "set"
      ? scope.slugs.length + " projects"
      : scopeLabel({ scope, items, owner: null, reason: null });
  return (
    <button
      type="button"
      className="sb-quiet sb-scope-label"
      aria-haspopup="dialog"
      aria-label={name}
      onClick={open}
    >
      <ProjectName name={name} compact />
      <Glyph name="down" size={16} />
    </button>
  );
}
