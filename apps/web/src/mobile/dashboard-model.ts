import type { DashboardBucket, DashboardIssue } from "../api/dashboard.js";

export function summarize(rows: readonly DashboardBucket[]) {
  return rows.reduce(
    (total, row) => ({
      open: total.open + row.open,
      created: total.created + row.created,
      regressed: total.regressed + row.regressed,
      events: total.events + row.events,
      previousEvents:
        total.previousEvents === null || row.previousEvents === undefined
          ? null
          : total.previousEvents + row.previousEvents,
    }),
    {
      open: 0,
      created: 0,
      regressed: 0,
      events: 0,
      previousEvents: rows.length ? 0 : null,
    },
  );
}

export function comparisonText(previous: number | null): string {
  return previous === null
    ? "Previous 24h unavailable"
    : previous + " in previous 24h";
}

export function openIssueText(open: number): string {
  return open + (open === 1 ? " open issue" : " open issues");
}

export function eventPeriodText(events: number): string {
  return events + (events === 1 ? " event" : " events") + " in last 24h";
}

export function utcText(iso: string): string {
  return new Date(iso).toISOString().slice(0, 16).replace("T", " ") + " UTC";
}

export function ageText(iso: string, nowMs: number): string {
  const elapsed = nowMs - Date.parse(iso);
  if (elapsed < 0) return utcText(iso);
  const minutes = Math.floor(elapsed / 60_000);
  if (minutes === 0) return "just now";
  if (minutes < 60) return minutes + "m ago";
  if (minutes < 1440)
    return Math.floor(minutes / 60) + "h " + (minutes % 60) + "m ago";
  return Math.floor(minutes / 1440) + "d ago";
}

export type Highlight = DashboardIssue & { cause?: "created" | "regressed" };

export function cardTitle(title: string): string {
  return title.trim()
    ? title.replace(/\b(connection failed) — connection failure$/iu, "$1")
    : "Untitled error";
}
