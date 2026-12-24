import type { ReactNode } from "react";
import "./settings.css";

const paths = {
  mail: "M3 5h18v14H3ZM3 6l9 7 9-7",
  alerts:
    "M5 10a7 7 0 0 1 14 0c0 5 2 5 2 7H3c0-2 2-2 2-7ZM10 20a2.5 2.5 0 0 0 4 0",
  updates: "M12 3v12m-5-5 5 5 5-5M4 15v4a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2v-4",
  account: "M16 8a4 4 0 1 1-8 0 4 4 0 0 1 8 0ZM4 21a8 7 0 0 1 16 0",
  theme: "M12 3a9 9 0 1 0 0 18 9 9 0 0 0 0-18ZM12 3v18M15 5v14m3-12v10",
};
export function SettingTitle({
  icon,
  title,
  description,
}: {
  icon: keyof typeof paths;
  title: string;
  description?: ReactNode;
}) {
  return (
    <span className="sb-setting-title">
      <svg
        width="22"
        height="22"
        viewBox="0 0 24 24"
        fill="none"
        stroke="currentColor"
        strokeLinecap="round"
        strokeLinejoin="round"
        strokeWidth="1.8"
        aria-hidden="true"
      >
        <path d={paths[icon]} />
      </svg>
      <span>
        {title}
        {description && <small>{description}</small>}
      </span>
    </span>
  );
}
