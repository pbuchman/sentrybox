import type { ComponentProps } from "react";
type ActionProps = ComponentProps<"button">;
export function Button({
  variant = "filled",
  className = "",
  type = "button",
  ...props
}: ActionProps & {
  variant?: "filled" | "tonal" | "text" | "outlined" | "danger";
}) {
  return (
    <button
      type={type}
      className={`ds-button ${className}`}
      data-variant={variant}
      {...props}
    />
  );
}
export function IconButton({
  className = "",
  type = "button",
  ...props
}: ActionProps) {
  return (
    <button type={type} className={`ds-icon-button ${className}`} {...props} />
  );
}
export function Chip({
  selected,
  className = "",
  type = "button",
  ...props
}: ActionProps & { selected?: boolean }) {
  return (
    <button
      type={type}
      className={`ds-chip ${className}`}
      aria-pressed={selected}
      {...props}
    />
  );
}
type BadgeProps = Omit<ComponentProps<"span">, "children">;
export function EnvironmentBadge({
  name,
  className = "",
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
      className={`ds-badge ds-environment ${className}`}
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
  className = "",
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
    <span
      className={`ds-badge ds-severity ${className}`}
      data-tone={tone}
      {...props}
    >
      {level}
    </span>
  );
}
type LabelProps = BadgeProps & { label: string };
export function IssueStatus({ label, className = "", ...props }: LabelProps) {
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
    <span
      className={`ds-badge ds-status ${className}`}
      data-tone={tone}
      {...props}
    >
      {label}
    </span>
  );
}
export function DotStatus({ label, className = "", ...props }: LabelProps) {
  return (
    <span className={`ds-badge ds-dot ${className}`} data-tone="dev" {...props}>
      {label}
    </span>
  );
}
