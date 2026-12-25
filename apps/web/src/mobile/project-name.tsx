import type { MouseEvent } from "react";
import { scopeLabel, type Scope } from "../project-scope.js";
import type { ProjectEntry } from "../api/project-contract.js";
import { Glyph } from "./glyph.js";

function splitProjectName(name: string): {
  base: string;
  suffix: string | null;
} {
  const match = /\s+(DEV|PROD)$/iu.exec(name);
  if (!match || match.index === 0) return { base: name, suffix: null };
  return { base: name.slice(0, match.index), suffix: match[1]! };
}

export function ProjectName({
  name,
  disabled,
  compact = false,
}: {
  name: string;
  disabled?: boolean;
  compact?: boolean;
}) {
  const { base, suffix } = splitProjectName(name);
  return (
    <span className="sb-project-name" data-compact={compact || undefined}>
      <span>
        <bdi>{base}</bdi>
        {suffix && (
          <>
            {" "}
            <bdi
              className="sb-project-suffix"
              data-suffix={suffix.toUpperCase()}
            >
              {suffix}
            </bdi>
          </>
        )}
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
  open(event: MouseEvent<HTMLButtonElement>): void;
}) {
  const name = !scope
    ? "Choose projects"
    : scope.kind === "set"
      ? scope.slugs.length + " projects"
      : scopeLabel({ scope, items, owner: null, reason: null });
  const visibleName =
    scope?.kind === "all"
      ? items.length + (items.length === 1 ? " project" : " projects")
      : name;
  return (
    <button
      type="button"
      className="sb-quiet sb-scope-label"
      aria-haspopup="dialog"
      aria-label={scope?.kind === "all" ? name + ", " + visibleName : name}
      title={name}
      onClick={open}
    >
      <span className="sb-scope-pill">
        <Glyph name="folder" size={18} />
        <ProjectName name={visibleName} compact />
        <Glyph name="down" size={16} />
      </span>
    </button>
  );
}
