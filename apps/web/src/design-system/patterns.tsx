import {
  useId,
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
  type ComponentProps,
  type ReactNode,
} from "react";
import { Action } from "./controls.js";
import "./patterns.css";

type Field = Omit<
  ComponentProps<"input">,
  "type" | "children" | "style" | "className"
> & {
  label: string;
};

export function TextField({
  label,
  hint,
  error,
  id,
  ...props
}: Field & {
  type?: "text" | "email" | "search" | "url" | "password";
  hint?: string;
  error?: string;
}) {
  const generated = useId();
  const control = id ?? generated;
  const message = error || hint;
  const description = [
    props["aria-describedby"],
    message && generated + "-note",
  ]
    .filter(Boolean)
    .join(" ");
  return (
    <div className="ds-field">
      <label htmlFor={control}>{label}</label>
      <input
        {...props}
        id={control}
        aria-invalid={error ? true : props["aria-invalid"]}
        aria-describedby={description || undefined}
      />
      {message && <small id={generated + "-note"}>{message}</small>}
    </div>
  );
}

type ChoiceProps = Omit<Field, "label"> & {
  label: NonNullable<ReactNode>;
  trailing?: ReactNode;
};
function Choice({
  label,
  trailing,
  ...props
}: ChoiceProps & { type: "checkbox" | "radio" }) {
  return (
    <label className="ds-choice">
      <input {...props} />
      <span>{label}</span> {trailing}
    </label>
  );
}

export function Checkbox(props: ChoiceProps) {
  return <Choice {...props} type="checkbox" />;
}

export function Switch(props: Field) {
  return <Choice {...props} type="checkbox" role="switch" />;
}

export function Radio(props: ChoiceProps & { name: string }) {
  return <Choice {...props} type="radio" />;
}

// Native radios keep arrow navigation, form submission and the focus stop together.
export function SegmentedButton({
  label,
  options,
  value,
  onChange,
  name,
}: {
  label: string;
  options: readonly { label: string; value: string; disabled?: boolean }[];
  value: string;
  onChange(value: string): void;
  name?: string;
}) {
  const group = useId();
  return (
    <div className="ds-segments" role="radiogroup" aria-label={label}>
      {options.map((option) => (
        <Radio
          key={option.value}
          {...option}
          name={name ?? group}
          checked={value === option.value}
          onChange={() => onChange(option.value)}
        />
      ))}
    </div>
  );
}

type Content = { children: ReactNode };
type Panel = Content & { title: string; onClose(): void };

// Mount while open. Native modal behavior owns focus containment and Escape.
// In-flight actions that must remain mounted use the operator's stateful sheet.
export function Dialog({
  title,
  onClose,
  children,
  placement = "center",
  footerDismiss = false,
  descriptionId,
}: Panel & {
  placement?: "center" | "bottom";
  footerDismiss?: boolean;
  descriptionId?: string;
}) {
  const titleId = useId();
  const dialog = useRef<HTMLDialogElement>(null);
  useLayoutEffect(() => {
    const node = dialog.current!;
    const trigger = document.activeElement;
    if (node.showModal) node.showModal();
    else node.open = true;
    node
      .querySelector<HTMLElement>("[data-initial-focus]")
      ?.focus({ preventScroll: true });
    return () => {
      node.close?.();
      if (trigger instanceof HTMLElement && trigger.isConnected)
        trigger.focus({ preventScroll: true });
    };
  }, []);
  return (
    <dialog
      className="ds-dialog"
      data-placement={placement}
      aria-labelledby={titleId}
      aria-describedby={descriptionId}
      ref={dialog}
      onCancel={(event) => {
        event.preventDefault();
        onClose();
      }}
    >
      <header>
        <h2 id={titleId}>{title}</h2>
        {!footerDismiss && (
          <Action intent="close" onClick={onClose}>
            Close
          </Action>
        )}
      </header>
      {children}
    </dialog>
  );
}

export function BottomSheet(props: Panel) {
  return <Dialog {...props} placement="bottom" />;
}

// Disclosure with ordinary tab stops. The children are links or buttons.
export function Menu({ label, children }: Content & { label: string }) {
  return (
    <details
      className="ds-menu"
      onBlur={(event) => {
        if (!event.currentTarget.contains(event.relatedTarget))
          event.currentTarget.open = false;
      }}
      onKeyDown={(event) => {
        if (event.key === "Escape" && event.currentTarget.open) {
          event.stopPropagation();
          event.preventDefault();
          event.currentTarget.open = false;
          event.currentTarget.querySelector("summary")?.focus();
        }
      }}
    >
      <summary>{label}</summary>
      <div
        onClick={(event) => {
          if (
            event.target instanceof Element &&
            event.target.closest("button, a")
          ) {
            const menu = event.currentTarget.closest("details")!;
            menu.open = false;
            if (menu.contains(document.activeElement))
              menu.querySelector("summary")?.focus();
          }
        }}
      >
        {children}
      </div>
    </details>
  );
}

export function TooltipButton({
  tip,
  ...props
}: ComponentProps<typeof Action> & { tip: string }) {
  const id = useId();
  const [open, show] = useState(false);
  useEffect(() => {
    if (!open) return;
    // The trigger need not have focus when the pointer reveals the tooltip.
    function dismiss(event: KeyboardEvent) {
      if (event.key !== "Escape") return;
      event.stopPropagation();
      event.preventDefault();
      show(false);
    }
    document.addEventListener("keydown", dismiss, true);
    return () => document.removeEventListener("keydown", dismiss, true);
  }, [open]);
  return (
    <span
      className="ds-tooltip"
      onPointerEnter={() => show(true)}
      onPointerLeave={(event) => {
        if (!event.currentTarget.contains(document.activeElement)) show(false);
      }}
      onFocus={() => show(true)}
      onBlur={(event) => {
        if (!event.currentTarget.matches(":hover")) show(false);
      }}
    >
      <Action
        {...props}
        aria-describedby={[props["aria-describedby"], id]
          .filter(Boolean)
          .join(" ")}
      />
      <span role="tooltip" id={id} hidden={!open}>
        {tip}
      </span>
    </span>
  );
}

export function Navigation({
  label,
  children,
  layout,
}: Content & { label: string; layout: "bar" | "rail" | "drawer" | "top" }) {
  return (
    <nav className="ds-navigation" data-layout={layout} aria-label={label}>
      {children}
    </nav>
  );
}

export function ProgressIndicator({
  label,
  value,
}: {
  label: string;
  value?: number;
}) {
  return (
    <progress
      className="ds-progress"
      aria-label={label}
      value={value}
      max={100}
    />
  );
}

export function Snackbar({ children }: Content) {
  return (
    <div className="ds-snackbar" role="status">
      {children}
    </div>
  );
}

export function EmptyState({ children }: Content) {
  return (
    <div className="ds-empty" role="status">
      {children}
    </div>
  );
}

export function ErrorState({ children }: Content) {
  return (
    <div className="ds-error" role="alert">
      {children}
    </div>
  );
}
