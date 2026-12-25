export function SignalMark({ size = 32 }: { size?: number }) {
  return (
    <svg
      aria-hidden="true"
      width={size}
      height={size}
      viewBox="-1.5 -1.5 27 27"
    >
      <rect
        x="-1.5"
        y="-1.5"
        width="27"
        height="27"
        rx="6.4"
        fill="var(--sys-color-inverse-surface)"
      />
      <path
        d="M2.5 13.5H6L9.5 4.5 14 20 17 12H21.5"
        stroke="var(--sys-color-inverse-primary)"
        strokeWidth="3.3"
        strokeLinecap="round"
        strokeLinejoin="round"
        fill="none"
      />
      <circle
        cx="18.5"
        cy="5"
        r="2.25"
        fill="var(--sys-color-inverse-on-surface)"
      />
    </svg>
  );
}
