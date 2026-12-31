import type { ComponentProps, ReactNode } from "react";
type ActionProps = ComponentProps<"button">;
type ControlProps = Omit<ActionProps, "className" | "style">;

const actionVariants = {
  save: "filled",
  "apply-filters": "filled",
  confirm: "filled",
  retry: "filled",
  open: "outlined",
  secondary: "tonal",
  cancel: "text",
  close: "text",
  reset: "text",
  refresh: "text",
  delete: "danger",
} as const;

export type ActionIntent = keyof typeof actionVariants;
export function Action({
  intent,
  children,
  ...props
}: Omit<ControlProps, "children"> & {
  intent: ActionIntent;
  children: ReactNode;
}) {
  return (
    <NativeButton
      {...props}
      className="ds-button"
      data-variant={actionVariants[intent]}
      data-intent={intent}
    >
      {children}
    </NativeButton>
  );
}

/** Internal press target for composite controls with their own interaction model. */
export function NativeButton({ type = "button", ...props }: ActionProps) {
  return <button type={type} {...props} />;
}

export function IconButton({
  type = "button",
  intent,
  ...props
}: ControlProps & { "aria-label": string; intent?: "refresh" }) {
  return (
    <button
      type={type}
      className="ds-icon-button"
      data-intent={intent}
      {...props}
    />
  );
}
export function Chip({
  selected,
  type = "button",
  ...props
}: ControlProps & { selected?: boolean }) {
  return (
    <button
      type={type}
      className="ds-chip"
      aria-pressed={selected}
      {...props}
    />
  );
}
type BadgeProps = Omit<
  ComponentProps<"span">,
  "children" | "style" | "className"
>;
export function ProjectSuffix({ text }: { text: string }) {
  return (
    <span className="ds-badge ds-project-suffix" data-tone="neutral">
      {text}
    </span>
  );
}

export function EnvironmentBadge({
  name,
  ...props
}: BadgeProps & { name: string }) {
  const value = name.toLowerCase();
  const tone =
    value === "prod" || value === "production"
      ? "production"
      : value === "dev" || value === "development"
        ? "dev"
        : value === "staging" || value === "stage"
          ? "info"
          : "neutral";
  return (
    <span
      className="ds-badge ds-environment"
      data-tone={tone}
      title={name}
      {...props}
    >
      {name}
    </span>
  );
}
export function SeverityBadge({
  level,
  ...props
}: BadgeProps & { level: string | undefined | null }) {
  if (!level) return null;
  const value = level.toLowerCase();
  const tone =
    value === "warn" || value === "warning"
      ? "warning"
      : value === "error" || value === "fatal"
        ? value
        : "neutral";
  return (
    <span className="ds-badge ds-severity" data-tone={tone} {...props}>
      {level}
    </span>
  );
}
type LabelProps = BadgeProps & { label: string };
export function IssueStatus({ label, ...props }: LabelProps) {
  const value = label.toLowerCase();
  const tone =
    value === "resolved"
      ? "success"
      : value === "regressed" || value === "reopened"
        ? "warning"
        : value === "new"
          ? "info"
          : value === "open"
            ? "primary"
            : "neutral";
  return (
    <span className="ds-badge ds-status" data-tone={tone} {...props}>
      {label}
    </span>
  );
}
export function DotStatus({ label, ...props }: LabelProps) {
  return (
    <span className="ds-badge ds-dot" data-tone="dev" {...props}>
      {label}
    </span>
  );
}
