import type { ReactElement } from "react";

import { MaterialSymbol, type SymbolName } from "../design-system/symbols.js";

const iconNames = {
  back: "arrow_back",
  panel: "left_panel_open",
  "panel-close": "left_panel_close",
  appearance: "contrast",
  box: "deployed_code",
  check: "check",
  "check-circle": "check_circle",
  chevron: "keyboard_arrow_down",
  close: "close",
  copy: "content_copy",
  download: "download",
  error: "error",
  external: "open_in_new",
  filter: "tune",
  more: "more_vert",
  search: "search",
  sort: "swap_vert",
  warning: "warning",
} as const satisfies Record<string, SymbolName>;

interface IconProps {
  readonly name: keyof typeof iconNames;
  readonly size?: number;
  readonly className?: string;
}

export function Icon({ name, size = 20, className }: IconProps) {
  return (
    <MaterialSymbol
      className={className === undefined ? "icon" : `icon ${className}`}
      name={iconNames[name]}
      size={size}
    />
  );
}

type NamedIconProps = Omit<IconProps, "name">;

export function BoxIcon(props: NamedIconProps) {
  return <Icon {...props} name="box" />;
}

export function SearchIcon(props: NamedIconProps) {
  return <Icon {...props} name="search" />;
}

export function FilterIcon(props: NamedIconProps) {
  return <Icon {...props} name="filter" />;
}

export function CloseIcon(props: NamedIconProps) {
  return <Icon {...props} name="close" />;
}

export function MoreIcon(props: NamedIconProps) {
  return <Icon {...props} name="more" />;
}

export function ExternalIcon(props: NamedIconProps) {
  return <Icon {...props} name="external" />;
}

export function CopyIcon(props: NamedIconProps) {
  return <Icon {...props} name="copy" />;
}

export function CheckCircleIcon(props: NamedIconProps) {
  return <Icon {...props} name="check-circle" />;
}

export function ErrorIcon(props: NamedIconProps) {
  return <Icon {...props} name="error" />;
}

export function CubeMark({
  variant,
}: {
  variant: "light" | "dark" | "mono";
}): ReactElement {
  const left =
    variant === "dark"
      ? "var(--sys-color-inverse-primary)"
      : variant === "light"
        ? "var(--sys-color-primary)"
        : "currentColor";
  const top =
    variant === "mono"
      ? left
      : `color-mix(in srgb, ${left} 65%, var(--sys-color-inverse-on-surface))`;
  const right =
    variant === "mono"
      ? left
      : `color-mix(in srgb, ${left} 65%, var(--sys-color-inverse-surface))`;
  return (
    <svg
      className="brand-icon"
      width="28"
      height="28"
      viewBox="0 0 32 32"
      aria-hidden="true"
    >
      <path fill={top} d="M16 3 29 10 16 17 3 10Z" />
      <path fill={left} d="M3 12 15 19V30L3 23Z" />
      <path fill={right} d="M29 12 17 19V30L29 23Z" />
    </svg>
  );
}
