import { MaterialSymbol, type SymbolName } from "../design-system/symbols.js";

const glyphNames = {
  folder: "folder",
  up: "keyboard_arrow_up",
  prev: "chevron_left",
  plus: "add",
  external: "open_in_new",
  hide: "visibility_off",
  more: "more_horiz",
  filter: "tune",
  copy: "content_copy",
  sparkles: "auto_awesome",
  logout: "logout",
  box: "deployed_code",
  back: "arrow_back",
  down: "keyboard_arrow_down",
  next: "chevron_right",
  dashboard: "dashboard",
  issues: "error",
  views: "bookmark",
  refresh: "refresh",
  close: "close",
  star: "star",
  check: "check",
  search: "search",
  settings: "settings",
  trash: "delete",
} as const satisfies Record<string, SymbolName>;

export function Glyph({
  name,
  size = 21,
  filled = false,
}: {
  name: keyof typeof glyphNames;
  size?: number;
  filled?: boolean;
}) {
  return (
    <MaterialSymbol
      name={name === "star" && filled ? "star_filled" : glyphNames[name]}
      size={size}
    />
  );
}
