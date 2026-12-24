const paths = {
  menu: "M3 6h18M3 12h14M3 18h18",
  back: "M20 12H4m7-7-7 7 7 7",
  down: "m6 9 6 6 6-6",
  next: "m9 6 6 6-6 6",
  dashboard: "M3 3h7v10H3zM14 3h7v6h-7zM3 17h7v4H3zM14 13h7v8h-7z",
  issues: "M21 12a9 9 0 1 1-18 0 9 9 0 0 1 18 0M12 7v6m0 3v.2",
  views: "M5 4q0-1 1-1h12q1 0 1 1v17l-7-5-7 5z",
  queue: "M9 5h12M9 12h12M9 19h12M3 5h1M3 12h1M3 19h1",
  refresh: "M20 10a8 8 0 1 0-.8 6M20 4v6h-6",
  close: "m6 6 12 12M6 18 18 6",
  star: "m12 2 3 6.5 7 .9-5.2 5 1.4 7-6.2-3.5-6.2 3.5 1.4-7-5.2-5 7-.9Z",
  check: "m5 12 4 4L19 6",
  search: "M16.5 10a6.5 6.5 0 1 1-13 0 6.5 6.5 0 1 1 13 0Zm-1.9 4.6L21 21",
  settings:
    "M10 3h4l.7 2.5 2 .9 2.3-1.2 2 3.5-1.8 1.8v3l1.8 1.8-2 3.5-2.3-1.2-2 .9L14 21h-4l-.7-2.5-2-.9L5 18.8l-2-3.5 1.8-1.8v-3L3 8.7l2-3.5 2.3 1.2 2-.9L10 3Zm5 9a3 3 0 1 1-6 0 3 3 0 1 1 6 0Z",
  trash: "M4 6h16M9 6V3h6v3m-9 0 1 15h10l1-15m-8 4v7m4-7v7",
};
export function Glyph({
  name,
  size = 21,
}: {
  name: keyof typeof paths;
  size?: number;
}) {
  return (
    <svg
      aria-hidden="true"
      width={size}
      height={size}
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.9"
      strokeLinecap="round"
      strokeLinejoin="round"
    >
      <path d={paths[name]} />
    </svg>
  );
}
