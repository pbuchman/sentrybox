import { MaterialSymbol } from "../design-system/symbols.js";
import type { ReactNode } from "react";
import "./settings.css";

const icons = {
  mail: "mail",
  alerts: "notifications",
  updates: "download",
  theme: "contrast",
} as const;
export function SettingTitle({
  icon,
  title,
  description,
}: {
  icon: keyof typeof icons;
  title: string;
  description?: ReactNode;
}) {
  return (
    <span className="sb-setting-title">
      <MaterialSymbol name={icons[icon]} size={22} />
      <span>
        {title}
        {description && <small>{description}</small>}
      </span>
    </span>
  );
}
