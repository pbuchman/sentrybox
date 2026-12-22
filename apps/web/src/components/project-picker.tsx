import {
  useId,
  useLayoutEffect,
  useRef,
  useState,
  type ReactElement,
} from "react";
import { usePreferences } from "../preferences.js";
import { scopeSlugs, type Scope } from "../project-scope.js";
import {
  allProjectCount,
  projectCount,
  type ProjectNavigation,
} from "../use-project-catalogue.js";
import { Icon } from "./icons.js";

export function countDescription(count: number | undefined): string {
  if (count === undefined) return "Count unavailable";
  const label =
    count === 1
      ? "1 retained open issue"
      : String(count) + " retained open issues";
  return label + ", including those hidden on this browser";
}

interface PickerProps {
  readonly variant?: "rail" | "primary";
  readonly navigation: ProjectNavigation;
  readonly scope: Scope | null;
  readonly apply: (scope: Scope) => void;
}

export function ProjectPicker(props: PickerProps): ReactElement {
  const [open, setOpen] = useState(false);
  const trigger = useRef<HTMLButtonElement>(null);
  function close() {
    setOpen(false);
    trigger.current?.focus({ preventScroll: true });
  }
  return (
    <>
      <button
        className={
          props.variant === "primary"
            ? "button button-primary"
            : "rail-tool choose-projects"
        }
        ref={trigger}
        title="Choose projects"
        aria-label="Choose projects"
        aria-haspopup="dialog"
        aria-expanded={open}
        type="button"
        onClick={() => setOpen(true)}
      >
        <Icon name="search" size={18} />
        <span>Choose projects</span>
      </button>
      {open ? <Chooser {...props} close={close} /> : null}
    </>
  );
}
function Chooser({
  navigation,
  scope,
  apply,
  close,
}: PickerProps & { close: () => void }) {
  const { prefs, change, library } = usePreferences();
  const { counts, items } = navigation;
  const total = allProjectCount(items, counts);
  const modal = useRef<HTMLDialogElement>(null);
  const heading = useId();
  const [text, setText] = useState("");
  const [selected, setSelected] = useState<readonly string[]>(() =>
    scope ? scopeSlugs(scope) : [],
  );
  const [all, setAll] = useState(scope?.kind === "all");
  useLayoutEffect(() => {
    const panel = modal.current!;
    if (typeof panel.showModal === "function") panel.showModal();
    else panel.open = true;
    panel.querySelector("input")?.focus();
    return () => panel.close?.();
  }, []);
  const search = text.toLowerCase().trim();
  const options = (items ?? []).filter((p) =>
    [p.slug, p.name].some((value) => value.toLowerCase().includes(search)),
  );
  const rank = (slug: string) =>
    prefs.favourites.includes(slug) ? 0 : prefs.recent.includes(slug) ? 1 : 2;
  const removed = selected.some((slug) => !items?.some((p) => p.slug === slug));
  function submit() {
    if (!all && (removed || !selected.length || selected.length > 20)) return;
    close();
    apply(
      all
        ? { kind: "all" }
        : selected.length === 1
          ? { kind: "single", slug: selected[0]! }
          : { kind: "set", slugs: selected },
    );
  }
  return (
    <dialog
      className="project-picker"
      aria-labelledby={heading}
      ref={modal}
      onCancel={(event) => {
        event.preventDefault();
        close();
      }}
      onKeyDown={(e) => {
        if (e.key === "Escape" && !e.nativeEvent.isComposing) {
          e.preventDefault();
          close();
        }
      }}
    >
      <div className="dialog-heading">
        <h2 id={heading}>Choose projects</h2>
        <button
          className="button"
          type="button"
          aria-label="Close project chooser"
          onClick={close}
        >
          <Icon name="close" />
        </button>
      </div>
      <input
        type="search"
        aria-label="Find projects"
        value={text}
        onChange={(e) => setText(e.target.value)}
        placeholder="Search by name or slug"
      />
      <label className="project-all">
        <input
          type="checkbox"
          aria-label="All projects"
          aria-description={countDescription(total)}
          checked={all}
          onChange={(e) => {
            setAll(e.target.checked);
            setSelected([]);
          }}
        />{" "}
        All projects
        <span className="project-count">{total ?? "—"}</span>
      </label>
      <p>
        Counts show retained open issues, including those hidden on this
        browser.{" "}
        {counts === null
          ? "Counts unavailable."
          : counts && total === undefined
            ? "Some counts unavailable."
            : null}
      </p>
      <div className="project-options">
        {!options.length ? <p>No projects found</p> : null}
        {options
          .toSorted((a, b) => rank(a.slug) - rank(b.slug))
          .map((p) => {
            const count = projectCount(counts, p.slug);
            const favourite = prefs.favourites.includes(p.slug);
            const active = selected.includes(p.slug);
            return (
              <div className="project-option" key={p.id}>
                <label>
                  <input
                    type="checkbox"
                    aria-label={p.name}
                    aria-description={
                      p.slug +
                      (p.enabled ? "" : " · Disabled") +
                      " · " +
                      countDescription(count)
                    }
                    checked={active}
                    disabled={!active && selected.length >= 20}
                    onChange={() => {
                      setAll(false);
                      setSelected(
                        active
                          ? selected.filter((s) => s !== p.slug)
                          : [...selected, p.slug],
                      );
                    }}
                  />
                  <span>
                    {p.name}
                    <small>
                      {p.slug}
                      {p.enabled ? "" : " · Disabled"}
                      {prefs.recent.includes(p.slug) ? " · Recent" : ""}
                    </small>
                  </span>
                  <span className="project-count">{count ?? "—"}</span>
                </label>
                <button
                  type="button"
                  className="button"
                  aria-label={"Favourite " + p.name}
                  aria-pressed={favourite}
                  disabled={
                    library.enabled &&
                    (!library.ready || library.busy || !!library.draft)
                  }
                  onClick={() =>
                    change(({ favourites }) => ({
                      favourites: favourite
                        ? favourites.filter((s) => s !== p.slug)
                        : [...new Set([...favourites, p.slug])],
                    }))
                  }
                >
                  <svg
                    aria-hidden="true"
                    viewBox="0 0 24 24"
                    width="18"
                    height="18"
                    stroke="currentColor"
                    strokeWidth="1.75"
                    strokeLinejoin="round"
                    fill={favourite ? "currentColor" : "none"}
                  >
                    <path d="m12 2 3 6.5 7 .9-5 5 1.2 7-6.2-3.3-6.2 3.3 1.2-7-5-5 7-.9Z" />
                  </svg>
                </button>
              </div>
            );
          })}
      </div>
      {removed ? (
        <p role="alert">
          A selected project is unavailable. Clear the selection and choose
          again.
        </p>
      ) : null}
      <footer>
        <button
          type="button"
          className="button"
          onClick={() => {
            setAll(false);
            setSelected([]);
          }}
        >
          Clear
        </button>
        <span>{all ? "All" : String(selected.length) + " / 20"}</span>
        <button type="button" className="button" onClick={close}>
          Cancel
        </button>
        <button
          type="button"
          className="button button-primary"
          disabled={!all && (removed || selected.length === 0)}
          onClick={submit}
        >
          Apply
        </button>
      </footer>
    </dialog>
  );
}
