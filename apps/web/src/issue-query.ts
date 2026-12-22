export const windows = [
  ["all", "All retained events"],
  ["15m", "Last 15 minutes"],
  ["1h", "Last hour"],
  ["6h", "Last 6 hours"],
  ["12h", "Last 12 hours"],
  ["24h", "Last 24 hours"],
  ["48h", "Last 48 hours"],
  ["7d", "Last 7 days"],
  ["14d", "Last 14 days"],
  ["30d", "Last 30 days"],
  ["custom", "Custom UTC"],
] as const;
export const statusOptions = [
  ["unresolved", "Open"],
  ["resolved", "Resolved"],
  ["all", "All"],
  ["archived", "Hidden on this browser"],
] as const;
export function outsideFilterNotice(count: number): string {
  if (count === 0) return "";
  return count === 1
    ? "1 event is outside the current filters."
    : String(count) + " events are outside the current filters.";
}

export function statusProblem(params: URLSearchParams): string | null {
  const statuses = params.getAll("status");
  if (
    statuses.length > 1 ||
    statuses.some(
      (status) => !statusOptions.some(([value]) => value === status),
    )
  )
    return "Choose one issue status to continue.";
  return null;
}
export const fields = ["service", "environment", "release", "level"] as const;
export type Field = (typeof fields)[number];
const allowed = new Set([
  "project",
  "scope",
  "status",
  "issueId",
  "query",
  "from",
  "to",
  "window",
  "sort",
  ...fields,
]);
const dashboardKeys = ["attention", "activity", "dashboardOpen"] as const;
export function dashboardFilter(params: URLSearchParams) {
  const attention = params.get("attention");
  if (attention === "created" || attention === "regressed") return attention;
  if (params.get("activity") === "received") return "received";
  if (params.get("dashboardOpen") === "1") return "open";
  return null;
}
export function preserveDashboardWindow(params: URLSearchParams) {
  const dashboard = dashboardFilter(params);
  if (!dashboard) return params;
  params.set("window", dashboard === "open" ? "all" : "24h");
  params.set("status", dashboard === "received" ? "all" : "unresolved");
  params.delete("from");
  params.delete("to");
  return params;
}
export function leaveDashboard(params: URLSearchParams) {
  const next = new URLSearchParams(params);
  for (const key of [...dashboardKeys, "asOf", "window", "from", "to"])
    next.delete(key);
  next.set("status", "unresolved");
  return next;
}
export function viewParams(applied: URLSearchParams, includeText: boolean) {
  const next = new URLSearchParams();
  for (const [key, value] of applied) {
    const savedDashboard =
      dashboardFilter(applied) &&
      (key === "asOf" || dashboardKeys.some((field) => field === key));
    if (
      (!savedDashboard && !allowed.has(key)) ||
      (key === "query" && !includeText)
    )
      continue;
    next.append(key, value);
  }
  return next;
}

// Console destinations allow literal slashes in filters but reject escaped
// delimiters. Format only the generated query, leaving nested escapes intact.
export function consoleQuery(
  params: URLSearchParams,
  originalSearch = "",
): string {
  const query = params.toString();
  // Canonicalizing a signed-in list must not turn a rejected incoming
  // delimiter into an allowed one. Ignore discarded callback fields.
  if (/%2f/iu.test(originalSearch)) {
    for (const field of originalSearch.slice(1).split("&")) {
      if (!/%2f/iu.test(field)) continue;
      const pair = new URLSearchParams(field).entries().next().value;
      if (pair && params.has(...pair)) return query;
    }
  }
  return query.replaceAll("%2F", "/");
}

export function operatorParams(applied: URLSearchParams, asOf?: string) {
  const next = preserveDashboardWindow(viewParams(applied, true));
  next.delete("dashboardOpen");
  // Never turn a repeated status into an unfiltered or single-status request.
  const statuses = next.getAll("status");
  if (statuses.length === 1) {
    if (statuses[0] === "all") next.delete("status");
    if (statuses[0] === "archived") next.set("status", "unresolved");
  }
  // Interpret older two-ended links as custom without rewriting the browser URL.
  if (!next.has("window") && next.has("from") && next.has("to"))
    next.set("window", "custom");
  if (asOf && !next.has("asOf")) next.set("asOf", asOf);
  return next;
}
export function dateProblem(params: URLSearchParams): string | null {
  const key = params.get("window"),
    from = params.get("from"),
    to = params.get("to");
  if (key !== null && !windows.some(([value]) => key === value))
    return "Choose a supported time range.";
  if (key === "custom" && (!from || !to)) return "Set both UTC endpoints.";
  if (key && key !== "custom" && (from !== null || to !== null))
    return "Choose one period or explicit UTC endpoints.";
  for (const value of [from, to]) {
    if (
      value !== null &&
      (!Number.isFinite(Date.parse(value)) ||
        new Date(value).toISOString() !== value)
    )
      return "Enter a valid UTC date and time.";
  }
  return from && to && from > to
    ? "Start time must not follow end time."
    : null;
}

export function facetToken(value: string | null): string {
  if (value === null) return "~v1:n";
  return (
    "~v1:s:" +
    btoa(String.fromCharCode(...new TextEncoder().encode(value)))
      .replaceAll("+", "-")
      .replaceAll("/", "_")
      .replace(/=+$/u, "")
  );
}
export function facetText(token: string): string {
  if (token === "~v1:n") return "Unknown";
  if (!token.startsWith("~v1:s:")) return token;
  try {
    const bytes = Uint8Array.from(
      atob(token.slice(6).replaceAll("-", "+").replaceAll("_", "/")),
      (c) => c.charCodeAt(0),
    );
    return new TextDecoder("utf8", { fatal: true }).decode(bytes);
  } catch {
    return token;
  }
}

export type SearchResult =
  { ok: true; params: URLSearchParams } | { ok: false; message: string };
function problem(message: string): SearchResult {
  return { ok: false, message };
}
export function parseSearch(
  text: string,
  applied: URLSearchParams,
): SearchResult {
  if (text.length > 1024)
    return problem("Search is limited to 1,024 characters.");
  const next = viewParams(applied, false);
  let status: string | null = null,
    issue: string | null = null;
  // Only recognized fields at word boundaries consume syntax. Other terms stay literal.
  const token =
    /(?:^|\s)(is|service|environment|release|level|issue):("(?:[^"\\]|\\.)*"(?=\s|$)|\S*)/gu;
  let end = 0;
  const plain: string[] = [];
  for (const match of text.matchAll(token)) {
    const raw = match[2]!,
      key = match[1]!,
      quoted = raw.startsWith('"');
    plain.push(text.slice(end, match.index).trim());
    end = match.index + match[0].length;
    if (quoted && !/^"(?:[^"\\]|\\.)*"$/u.test(raw))
      return problem("Close the quoted " + key + " value.");
    const value = quoted ? raw.slice(1, -1).replace(/\\(["\\])/gu, "$1") : raw;
    if (!value.trim()) return problem("Enter a value for " + key + ".");
    if (key === "is") {
      const choice = value === "open" ? "unresolved" : value;
      if (
        !["unresolved", "resolved", "all"].includes(choice) ||
        (status && status !== choice)
      )
        return problem("Choose one status: open, resolved or all.");
      status = choice;
      next.set("status", choice);
    } else if (key === "issue") {
      if (
        !/^[1-9]\d*$/u.test(value) ||
        !Number.isSafeInteger(Number(value)) ||
        (issue && issue !== value)
      )
        return problem("Use a single positive issue number.");
      issue = value;
      next.set("issueId", value);
    } else {
      if (key === "level" && !["warn", "error", "fatal"].includes(value))
        return problem("Choose a level: warn, error or fatal.");
      const encoded =
        key === "service" || key === "release"
          ? facetToken(
              !quoted && (value === "unknown" || value === "~v1:n")
                ? null
                : value,
            )
          : value;
      if (!next.getAll(key).includes(encoded)) next.append(key, encoded);
      if (next.getAll(key).length > 20)
        return problem("Choose up to 20 values for " + key + ".");
    }
  }
  plain.push(text.slice(end).trim());
  const query = plain.filter(Boolean).join(" ");
  if (query) next.set("query", query);
  return { ok: true, params: next };
}
