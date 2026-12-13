import type { ReactElement } from "react";

interface ActivityProps {
  readonly bins: readonly number[];
  readonly from: string;
  readonly to: string;
}

export function Activity({ bins, from, to }: ActivityProps): ReactElement {
  const max = Math.max(1, ...bins);
  const count = bins.reduce((sum, value) => sum + value, 0);
  const label =
    String(count) +
    (count === 1 ? " retained event" : " retained events") +
    " in 24 intervals from " +
    from +
    " to " +
    to +
    ". Empty intervals do not confirm coverage.";
  return (
    <span className="activity" role="img" title={label} aria-label={label}>
      {bins.map((value, index) => (
        <i
          key={index}
          aria-hidden="true"
          className={value ? "occupied" : undefined}
          style={{
            height: value
              ? String(Math.max(12, Math.sqrt(value / max) * 100)) + "%"
              : "2px",
          }}
        />
      ))}
    </span>
  );
}
