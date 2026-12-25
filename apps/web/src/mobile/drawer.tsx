import { useLayoutEffect, useRef, useState } from "react";
import type { ProjectEntry } from "../api/project-contract.js";
import type { Scope } from "../project-scope.js";
import { missingProjects, selection, type DeviceScope } from "./scope.js";
import { ProjectPicker } from "./project-picker.js";
import { Sheet } from "./sheet.js";

export type DrawerProps = {
  activeScope: Scope | null;
  device: DeviceScope;
  projects: readonly ProjectEntry[];
  favourites: readonly string[];
  canFavourite: boolean;
  favourite(slug: string): void;
  place(scope: Scope): void;
  close(): void;
  refreshing: boolean;
  refreshError: string | null;
  refreshDisabled: boolean;
  refresh(): void;
};

export function Drawer({
  close,
  refreshing,
  refreshDisabled,
  refreshError,
  refresh,
  ...picker
}: DrawerProps) {
  const body = useRef<HTMLDivElement>(null);
  const pullFrom = useRef<number | null>(null);
  const [multiple, setMultiple] = useState<readonly string[] | null>(
    picker.activeScope?.kind === "set" ? picker.activeScope.slugs : null,
  );
  const draft = multiple ? selection(multiple) : null;
  const missing = draft ? missingProjects(draft, picker.projects) : [];
  const valid = draft?.kind === "set" && missing.length === 0;
  function atTop() {
    return (
      body.current?.scrollTop === 0 && !body.current.parentElement?.scrollTop
    );
  }
  function toTop() {
    if (!body.current) return;
    body.current.scrollTop = 0;
    if (body.current.parentElement) body.current.parentElement.scrollTop = 0;
  }
  useLayoutEffect(() => {
    if (!refreshing && refreshError) toTop();
  }, [refreshing, refreshError]);
  function reload() {
    if (refreshDisabled) return;
    toTop();
    refresh();
  }
  return (
    <Sheet
      title="Select projects"
      className="sb-picker"
      bodyRef={body}
      onClose={close}
      footer={
        multiple && (
          <button
            type="button"
            className="sb-apply-projects"
            aria-label="Apply projects"
            disabled={!valid}
            onClick={() => valid && picker.place(draft)}
          >
            Apply ({multiple.length}{" "}
            {multiple.length === 1 ? "project" : "projects"})
          </button>
        )
      }
    >
      <section
        aria-label="Project scope"
        onTouchStart={(event) => {
          pullFrom.current =
            atTop() && event.touches.length === 1
              ? event.touches[0]!.clientY
              : null;
        }}
        onTouchCancel={() => {
          pullFrom.current = null;
        }}
        onTouchEnd={(event) => {
          const start = pullFrom.current;
          pullFrom.current = null;
          if (
            start !== null &&
            atTop() &&
            (event.changedTouches[0]?.clientY ?? 0) - start > 80
          )
            reload();
        }}
      >
        {refreshing && <p role="status">Refreshing…</p>}
        {refreshError && <p role="alert">{refreshError}</p>}
        <ProjectPicker
          {...picker}
          multiple={multiple}
          setMultiple={setMultiple}
          missing={missing}
        />
        <button
          type="button"
          className="sb-quiet sb-picker-refresh"
          disabled={refreshDisabled}
          onClick={reload}
        >
          Refresh projects and views
        </button>
      </section>
    </Sheet>
  );
}
