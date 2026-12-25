import type { OperatorRow } from "../api/operator-contract.js";
import type {
  Dashboard,
  DashboardBucket,
  DashboardIssue,
} from "../api/dashboard.js";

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

export function ageText(
  iso: string,
  nowMs: number,
  format: "short" | "spoken" = "short",
): string {
  const elapsed = nowMs - Date.parse(iso);
  if (elapsed < 0) return utcText(iso);
  const minutes = Math.floor(elapsed / 60_000);
  if (minutes === 0) return "just now";
  if (format === "spoken") {
    const unit = (value: number, name: string) =>
      value + " " + name + (value === 1 ? "" : "s");
    if (minutes >= 1440)
      return unit(Math.floor(minutes / 1440), "day") + " ago";
    const hours = Math.floor(minutes / 60);
    return [
      hours && unit(hours, "hour"),
      minutes % 60 && unit(minutes % 60, "minute"),
      "ago",
    ]
      .filter(Boolean)
      .join(" ");
  }
  if (minutes < 60) return minutes + "m ago";
  if (minutes < 1440)
    return Math.floor(minutes / 60) + "h " + (minutes % 60) + "m ago";
  return Math.floor(minutes / 1440) + "d ago";
}

export type Highlight = DashboardIssue & {
  row?: OperatorRow;
  cause?: "created" | "regressed";
};

export function cardTitle(title: string): string {
  return title.trim()
    ? title.replace(/\b(connection failed) — connection failure$/iu, "$1")
    : "Untitled error";
}

export function issueGroupKey(issue: Highlight): string {
  return JSON.stringify([issue.project, issue.id, issue.generation]);
}

export function rankSections(board: Dashboard): {
  priority: readonly Highlight[] | null;
  frequent: readonly Highlight[] | null;
  recent: readonly Highlight[];
} {
  const claimed = new Set<string>();
  const claim = (items: readonly Highlight[]) =>
    items.filter((issue) => {
      const key = issueGroupKey(issue);
      if (claimed.has(key)) return false;
      claimed.add(key);
      return true;
    });

  const priority = board.priority ? claim(board.priority) : null;
  const candidates = board.frequent
    ? board.frequent.filter((issue) => !claimed.has(issueGroupKey(issue)))
    : null;
  const frequent = candidates
    ? candidates.length >= 2 && candidates[0]!.matchingCount > 1
      ? claim(candidates)
      : []
    : null;
  const recent = claim(
    board.recent.map((row): Highlight => ({
      row,
      id: row.id,
      project: row.project.slug,
      generation: row.generation,
      createdAt: row.createdAt,
      title: row.source.title || row.title,
      service: row.source.service,
      environment: row.source.environment,
      status: row.status,
      ...(row.dot && { dot: row.dot }),
      matchingLevel: row.matchingLevel,
      matchingCount: row.matchingCount,
      matchingEventId: row.matchingEventId,
      lastMatchingAt: row.lastMatchingAt,
    })),
  );
  return { priority, frequent, recent };
}
