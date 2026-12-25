const paths = {
  folder:
    "M2 7V5a2 2 0 0 1 2-2h5l3 3h8a2 2 0 0 1 2 2v10a2 2 0 0 1-2 2H4a2 2 0 0 1-2-2Z",
  up: "m6 15 6-6 6 6",
  prev: "m15 6-6 6 6 6",
  plus: "M12 5v14M5 12h14",
  external: "M5 19 19 5M6 5h13v13",
  hide: "M3 3l18 18M10.5 5.2Q17 4 22 12l-2.6 3.8M6 6.7Q3 9 2 12q6 10 15.3 5.7M9 10a3.5 3.5 0 0 0 5 5",
  more: "M4 12h.2M12 12h.2M20 12h.2",
  filter: "M3 5h5m5 0h8M3 12h12m4 0h2M3 19h2m4 0h12M10 3v4m7 3v4M7 17v4",
  copy: "M10 9h9q2 0 2 2v8q0 2-2 2h-8q-2 0-2-2v-8q0-2 2-2M5 15H4q-1 0-1-2V5q0-2 2-2h8q2 0 2 2v1",
  sparkles:
    "M10 3q1 8 9 9-8 1-9 9-1-8-8-9 7-1 8-9ZM19 2v6m-3-3h6M4 18v4m-2-2h4",
  logout: "M10 3H4v18h6m-1-9h12m-5-5 5 5-5 5",
  box: "M12 2 3 7v10l9 5 9-5V7L12 2ZM3 7l9 5 9-5m-9 5v10M7.5 4.5l9 5 .01 4",
  back: "M20 12H4m7-7-7 7 7 7",
  down: "m6 9 6 6 6-6",
  next: "m9 6 6 6-6 6",
  dashboard: "M3 3h7v7H3zM14 3h7v7h-7zM3 14h7v7H3zM14 14h7v7h-7z",
  issues: "M21 12a9 9 0 1 1-18 0 9 9 0 0 1 18 0M12 7v6m0 3v.2",
  views: "M5 4q0-1 1-1h12q1 0 1 1v17l-7-5-7 5z",
  refresh:
    "M21 3v6h-6M3 21v-6h6M4.6 8a9 9 0 0 1 16-0.1M19.4 16a9 9 0 0 1-16 .1",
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
      strokeWidth={name === "more" ? 3.5 : 1.9}
      strokeLinecap="round"
      strokeLinejoin="round"
    >
      <path d={paths[name]} />
    </svg>
  );
}
