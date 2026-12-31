import {
  useId,
  type ComponentProps,
  type MouseEventHandler,
  type ReactNode,
} from "react";
import { Action, NativeButton } from "./controls.js";
import { BottomSheet, Dialog } from "./patterns.js";
import { MaterialSymbol } from "./symbols.js";
import "./templates.css";

type Content = { children: ReactNode };
type Heading = { title: ReactNode; description?: ReactNode };
type Screen = Content &
  Heading & {
    header?: ReactNode;
    actions?: ReactNode;
    status?: ReactNode;
    busy?: boolean;
  } & Pick<
    ComponentProps<"section">,
    | "aria-label"
    | "aria-labelledby"
    | "onTouchStart"
    | "onTouchCancel"
    | "onTouchEnd"
    | "onPointerDown"
    | "onPointerMove"
    | "onPointerCancel"
    | "onPointerUp"
  >;

type Frame = Screen & {
  kind:
    | "dashboard"
    | "collection"
    | "detail"
    | "settings"
    | "diagnostic"
    | "form"
    | "authentication";
  filters?: ReactNode;
  metrics?: ReactNode;
  aside?: ReactNode;
  navigation?: ReactNode;
};

// Each public template selects one fixed anatomy. Only the shell owns <main>.
function ScreenFrame({
  kind,
  title,
  description,
  header,
  actions,
  status,
  busy,
  filters,
  metrics,
  aside,
  navigation,
  children,
  ...events
}: Frame) {
  const titleId = useId();
  return (
    <section
      className="ds-screen"
      data-screen={kind}
      aria-busy={busy}
      aria-labelledby={
        events["aria-labelledby"] ??
        (title != null && !events["aria-label"] ? titleId : undefined)
      }
      aria-label={events["aria-label"]}
      onTouchStart={events.onTouchStart}
      onTouchCancel={events.onTouchCancel}
      onTouchEnd={events.onTouchEnd}
      onPointerDown={events.onPointerDown}
      onPointerMove={events.onPointerMove}
      onPointerCancel={events.onPointerCancel}
      onPointerUp={events.onPointerUp}
    >
      {(title != null || header || description || actions) && (
        <header data-slot="header">
          {header}
          {(title != null || description) && (
            <div data-slot="title">
              {title != null && <h1 id={titleId}>{title}</h1>}
              {description && <p>{description}</p>}
            </div>
          )}
          {actions && <div data-slot="actions">{actions}</div>}
        </header>
      )}
      {status && <div data-slot="status">{status}</div>}
      {metrics && <div data-slot="metrics">{metrics}</div>}
      {filters && <div data-slot="filters">{filters}</div>}
      {navigation && <div data-slot="navigation">{navigation}</div>}
      <div data-slot="content">{children}</div>
      {aside && <aside>{aside}</aside>}
    </section>
  );
}

export function DashboardScreen(props: Screen & { metrics?: ReactNode }) {
  return <ScreenFrame {...props} kind="dashboard" />;
}

/** A read-only count. Put the task's main count first in the metrics slot. */
export function DashboardMetric({
  value,
  label,
}: {
  value: number;
  label: string;
}) {
  return (
    <span>
      <strong>{value}</strong> {label}
    </span>
  );
}

export function CollectionScreen(props: Screen & { filters?: ReactNode }) {
  return <ScreenFrame {...props} kind="collection" />;
}
export function DetailScreen(props: Screen & { aside?: ReactNode }) {
  return <ScreenFrame {...props} kind="detail" />;
}
export function DiagnosticScreen(props: Screen & { aside?: ReactNode }) {
  return <ScreenFrame {...props} kind="diagnostic" />;
}
export function SettingsScreen(props: Screen & { navigation?: ReactNode }) {
  return <ScreenFrame {...props} kind="settings" />;
}
export function AuthenticationScreen({ children, actions, ...screen }: Screen) {
  return (
    <ScreenFrame {...screen} kind="authentication">
      {children}
      {actions && <FormActions>{actions}</FormActions>}
    </ScreenFrame>
  );
}
export function FormScreen({
  children,
  actions,
  onSubmit,
  ...screen
}: Screen & {
  onSubmit: NonNullable<ComponentProps<"form">["onSubmit"]>;
}) {
  return (
    <ScreenFrame {...screen} kind="form">
      <form
        onSubmit={(event) => {
          event.preventDefault();
          if (!screen.busy) onSubmit(event);
        }}
      >
        {children}
        {actions && <FormActions>{actions}</FormActions>}
      </form>
    </ScreenFrame>
  );
}

export function FormSection({
  title,
  description,
  children,
}: Heading & Content) {
  return (
    <fieldset className="ds-form-section">
      <legend>{title}</legend>
      {description && <p>{description}</p>}
      {children}
    </fieldset>
  );
}

export function FormActions({ children }: Content) {
  return <footer className="ds-form-actions">{children}</footer>;
}

export function SettingsSection({
  title,
  description,
  children,
}: Heading & Content) {
  const id = useId();
  return (
    <section aria-labelledby={id} className="ds-settings-section">
      <h2 id={id}>{title}</h2>
      {description && <p>{description}</p>}
      {children}
    </section>
  );
}

type Row = Heading & { icon?: ReactNode };
function RowLabel({ title, description, icon, id }: Row & { id?: string }) {
  return (
    <>
      {icon && <span aria-hidden="true">{icon}</span>}
      <span className="ds-setting-copy">
        <span className="ds-setting-name" id={id}>
          {title}
        </span>{" "}
        {description && (
          <span className="ds-setting-description" id={id && id + "-hint"}>
            {description}
          </span>
        )}
      </span>
    </>
  );
}

export function SettingsRow({
  children,
  ...row
}: Row & { children?: ReactNode }) {
  return (
    <div className="ds-settings-row">
      <RowLabel {...row} />
      {children}
    </div>
  );
}

export function SettingsSwitch({
  checked,
  onChange,
  disabled,
  ...row
}: Row & {
  title: string;
  checked: boolean;
  onChange(checked: boolean): void;
  disabled?: boolean;
}) {
  const id = useId();
  return (
    <label className="ds-settings-row ds-choice">
      <RowLabel {...row} id={id} />
      <span aria-hidden="true">{checked ? "On" : "Off"}</span>
      <input
        type="checkbox"
        role="switch"
        aria-checked={checked}
        aria-labelledby={id}
        aria-describedby={row.description ? id + "-hint" : undefined}
        checked={checked}
        disabled={disabled}
        onChange={(event) => onChange(event.currentTarget.checked)}
      />
    </label>
  );
}

export function SettingsNavigation({
  onClick,
  disabled,
  ...row
}: Row & {
  onClick: MouseEventHandler<HTMLButtonElement>;
  disabled?: boolean;
}) {
  return (
    <NativeButton
      type="button"
      className="ds-settings-row"
      onClick={onClick}
      disabled={disabled}
    >
      <RowLabel {...row} />
      <MaterialSymbol size={24} name="chevron_right" />
    </NativeButton>
  );
}

type Overlay = Content & { title: string; onClose(): void; status?: ReactNode };
type Sheet = Overlay & { actions?: ReactNode };
function SheetFrame({
  title,
  onClose,
  children,
  status,
  actions,
  kind,
}: Sheet & { kind: "selection" | "action" }) {
  return (
    <BottomSheet title={title} onClose={onClose}>
      <div className="ds-sheet-body" data-sheet={kind}>
        {status}
        {children}
        {actions && <FormActions>{actions}</FormActions>}
      </div>
    </BottomSheet>
  );
}

export function SelectionSheet(props: Sheet) {
  return <SheetFrame {...props} kind="selection" />;
}
export function ActionSheet(props: Sheet) {
  return <SheetFrame {...props} kind="action" />;
}

export function ConfirmationDialog({
  title,
  children,
  status,
  onClose,
  confirmLabel,
  onConfirm,
  busy = false,
  destructive = false,
  cancelLabel = "Cancel",
}: Overlay & {
  confirmLabel: string;
  onConfirm(): void;
  busy?: boolean;
  destructive?: boolean;
  cancelLabel?: string;
}) {
  const descriptionId = useId();
  return (
    <Dialog
      title={title}
      onClose={onClose}
      footerDismiss
      descriptionId={descriptionId}
    >
      <div id={descriptionId} className="ds-confirm-message" tabIndex={0}>
        {children}
        {status}
      </div>
      <FormActions>
        <Action intent="cancel" data-initial-focus onClick={onClose}>
          {cancelLabel}
        </Action>
        <Action
          intent={destructive ? "delete" : "confirm"}
          disabled={busy}
          aria-busy={busy}
          onClick={onConfirm}
        >
          {confirmLabel}
        </Action>
      </FormActions>
    </Dialog>
  );
}
