import { Glyph } from "./glyph.js";
import { SignalMark } from "./mark.js";
import { useId, useLayoutEffect, useRef } from "react";
import type { ProjectEntry } from "../api/project-contract.js";
import type { Scope } from "../project-scope.js";
import type { MobileRoute } from "./navigation.js";
import type { DeviceScope } from "./scope.js";
import type { Panel } from "./shell.js";
import { ProjectPicker } from "./project-picker.js";

export type DrawerProps = {
  panel: Exclude<Panel, null>;
  currentRoute?: MobileRoute["kind"];
  hasQueue?: boolean;
  activeScope: Scope | null;
  device: DeviceScope;
  projects: readonly ProjectEntry[];
  email: string;
  favourites: readonly string[];
  canFavourite: boolean;
  favourite(slug: string): void;
  place(scope: Scope): void;
  navigate(route: MobileRoute): void;
  openProjects(): void;
  back(): void;
  close(): void;
  refreshing: boolean;
  refreshError: string | null;
  refreshDisabled: boolean;
  refresh(): void;
};

export function Drawer({
  panel,
  currentRoute,
  hasQueue,
  email,
  navigate,
  openProjects,
  back,
  close,
  refreshDisabled,
  refresh,
  ...picker
}: DrawerProps) {
  const dialog = useRef<HTMLDialogElement>(null);
  const title = useRef<HTMLHeadingElement>(null);
  const projectScroll = useRef<HTMLDivElement>(null);
  const projectsButton = useRef<HTMLButtonElement>(null);
  const previous = useRef<Panel>(null);
  const titleId = useId();
  const isMenu = panel === "menu";
  useLayoutEffect(() => {
    const target = dialog.current;
    title.current?.focus();
    if (target?.showModal) target.showModal();
    else if (target) target.open = true;
    return () => {
      if (target?.open && target.close) target.close();
    };
  }, []);
  useLayoutEffect(() => {
    if (panel === "menu" && previous.current === "menu-projects") {
      projectsButton.current?.focus();
    } else {
      title.current?.focus();
    }
    previous.current = panel;
  }, [panel]);
  const { refreshing, refreshError } = picker;
  useLayoutEffect(() => {
    const scroll = projectScroll.current;
    if (
      scroll &&
      !refreshing &&
      refreshError &&
      !scroll.contains(document.activeElement)
    ) {
      scroll.scrollTop = 0;
    }
  }, [refreshing, refreshError]);
  return (
    <dialog
      ref={dialog}
      className="sb-drawer"
      data-panel={isMenu ? "menu" : "projects"}
      aria-labelledby={titleId}
      onCancel={(event) => {
        event.preventDefault();
        back();
      }}
      onClick={(event) => {
        if (!isMenu || event.target !== event.currentTarget) return;
        const bounds = event.currentTarget.getBoundingClientRect();
        if (event.clientX >= bounds.right) close();
      }}
    >
      <header className="sb-drawer-title">
        {panel === "menu-projects" && (
          <button
            type="button"
            className="sb-quiet"
            onClick={back}
            aria-label="Back to menu"
          >
            <Glyph name="back" />
          </button>
        )}
        <h2 id={titleId} ref={title} tabIndex={-1} autoFocus>
          {isMenu ? (
            <>
              <SignalMark /> SentryBox menu
            </>
          ) : (
            "Projects"
          )}
        </h2>
        {!isMenu && (
          <button
            type="button"
            className="sb-quiet"
            onClick={() => {
              if (projectScroll.current) projectScroll.current.scrollTop = 0;
              refresh();
            }}
            disabled={refreshDisabled}
            aria-label="Refresh projects and views"
          >
            <Glyph name="refresh" />
          </button>
        )}
        <button
          type="button"
          className="sb-quiet sb-drawer-close"
          onClick={close}
          aria-label={isMenu ? "Close menu" : "Close projects"}
        >
          <Glyph name="close" />
        </button>
      </header>
      {isMenu ? (
        <div className="sb-drawer-scroll">
          <nav aria-label="Screens" className="sb-drawer-links">
            <button
              type="button"
              aria-current={currentRoute === "dashboard" ? "page" : undefined}
              onClick={() => navigate({ kind: "dashboard" })}
            >
              <Glyph name="dashboard" />
              Dashboard
            </button>
            <button
              type="button"
              aria-current={currentRoute === "issues" ? "page" : undefined}
              onClick={() => navigate({ kind: "issues" })}
            >
              <Glyph name="issues" />
              Issues
            </button>
            {hasQueue && (
              <button type="button" onClick={() => navigate({ kind: "queue" })}>
                <Glyph name="queue" />
                Agent queue
              </button>
            )}
            <button
              type="button"
              aria-current={currentRoute === "views" ? "page" : undefined}
              onClick={() => navigate({ kind: "views" })}
            >
              <Glyph name="views" />
              Views
            </button>
            <button type="button" ref={projectsButton} onClick={openProjects}>
              Projects
            </button>
          </nav>
          <footer className="sb-drawer-account">
            <small>{email}</small>
            <button
              type="button"
              onClick={() => navigate({ kind: "settings" })}
            >
              <Glyph name="settings" />
              Account and settings
            </button>
          </footer>
        </div>
      ) : (
        <ProjectPicker {...picker} close={close} scrollRef={projectScroll} />
      )}
    </dialog>
  );
}
