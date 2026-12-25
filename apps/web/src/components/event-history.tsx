import { Action, IconButton } from "../design-system/controls.js";
import {
  useId,
  useLayoutEffect,
  useRef,
  useState,
  type KeyboardEvent,
} from "react";
import type { OccurrenceState } from "../use-occurrence.js";
import { TimeValue } from "./time-value.js";
import { Icon } from "./icons.js";

interface HistoryProps {
  readonly state: OccurrenceState;
  readonly select: (id: string, mode: "matching" | "all") => void;
  readonly close: () => void;
}

export function EventHistory({ state, select, close }: HistoryProps) {
  const page = state.page!;
  const id = useId();
  const dialog = useRef<HTMLDialogElement>(null);
  const list = useRef<HTMLDivElement>(null);
  const first = useRef<Element | null>(null);
  const alignedTop = useRef(0);
  const [active, setActive] = useState(page.selectedId);
  const index = page.items.findIndex((e) => e.id === active);
  const optionId = (i: number) => id + "-" + String(i);
  const busy = state.paging === "older" || state.paging === "newer";

  useLayoutEffect(() => {
    const el = dialog.current!;
    el.showModal();
    list.current?.focus();
    return () => el.close();
  }, []);
  useLayoutEffect(() => {
    const container = list.current!;
    const previous = first.current;
    const next = container.firstElementChild;
    // Keep the user's current viewport, including a scroll made during the request.
    if (previous?.parentElement === container && next && previous !== next) {
      const following = container.scrollTop === alignedTop.current;
      container.scrollTop +=
        previous.getBoundingClientRect().top - next.getBoundingClientRect().top;
      if (following) alignedTop.current = container.scrollTop;
    }
    first.current = next;
  }, [page.items]);
  useLayoutEffect(() => {
    const container = list.current!;
    // A prepend changes the index, not the keyed option or the user's scroll intent.
    const row = container.querySelector('[data-active="true"]');
    const align = () => {
      row?.scrollIntoView({ block: "nearest" });
      alignedTop.current = container.scrollTop;
    };
    align();
    const observer = new ResizeObserver((changes) => {
      // A growing footer resizes just the list. Don't undo a reader's scroll.
      if (
        container.scrollTop === alignedTop.current ||
        changes.some(({ target }) => target !== container)
      )
        align();
    });
    observer.observe(dialog.current!);
    observer.observe(container);
    if (row) observer.observe(row);
    return () => observer.disconnect();
  }, [active]);
  function load(direction: "older" | "newer") {
    // Both buttons become disabled. Move focus now, never over a later user choice.
    list.current?.focus({ preventScroll: true });
    void state.load(direction);
  }
  function move(e: KeyboardEvent<HTMLDivElement>) {
    if (e.altKey || e.ctrlKey || e.metaKey || e.nativeEvent.isComposing) return;
    let next = index;
    switch (e.key) {
      case "ArrowDown":
        next++;
        break;
      case "ArrowUp":
        next--;
        break;
      case "Home":
        next = 0;
        break;
      case "End":
        next = page.items.length - 1;
        break;
      case "Enter":
        if (active) select(active, page.mode);
        break;
      default:
        return;
    }
    e.preventDefault();
    const item = page.items[next];
    if (item) setActive(item.id);
  }
  return (
    <dialog
      ref={dialog}
      className="history-dialog"
      aria-labelledby={id}
      onCancel={(e) => {
        e.preventDefault();
        close();
      }}
    >
      <header>
        <div>
          <h2 id={id}>Event history</h2>
          <span role="status">
            {String(page.items.length)} loaded ·{" "}
            {page.mode === "all" ? "All retained events" : "Matching events"}
          </span>
        </div>
        <IconButton type="button" aria-label="Close history" onClick={close}>
          <Icon name="close" />
        </IconButton>
      </header>
      <div
        ref={list}
        role="listbox"
        aria-labelledby={id}
        tabIndex={0}
        aria-activedescendant={optionId(index)}
        onKeyDown={move}
      >
        {page.items.map((event, i) => (
          <div
            key={event.id}
            id={optionId(i)}
            role="option"
            data-active={event.id === active}
            aria-selected={event.id === page.selectedId}
            onClick={() => select(event.id, page.mode)}
          >
            <strong>
              <TimeValue value={event.occurredAt} />
              {event.id === page.selectedId ? (
                <Icon name="check" size={16} />
              ) : null}
            </strong>
            <span>
              {event.environment} · {event.service ?? "No service"} ·{" "}
              {event.release ?? "No release"}
            </span>
            <code>{event.id}</code>
          </div>
        ))}
      </div>
      <footer>
        {state.paging === "failed" ? (
          <span role="alert">Could not load more events. Try again.</span>
        ) : null}
        <Action
          intent="secondary"
          type="button"
          disabled={!page.newerCursor || busy}
          onClick={() => load("newer")}
        >
          Load newer
        </Action>
        <Action
          intent="secondary"
          type="button"
          disabled={!page.olderCursor || busy}
          onClick={() => load("older")}
        >
          Load older
        </Action>
      </footer>
    </dialog>
  );
}
