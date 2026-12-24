import type {
  EventSummary,
  Facets,
  IssueListItem,
  OperatorApi,
  IngestState,
  Project,
} from "./client.js";
import {
  historyPage,
  issuePage,
  type OperatorRow,
} from "./operator-contract.js";

export const demoClock = () => new Date("2026-07-30T12:00:00.000Z");
type Match = { readonly issue: IssueListItem; readonly event: EventSummary };
interface Data {
  ingestStates?: ReadonlyMap<string, IngestState>;
  projects: readonly Project[];
  issues: () => readonly IssueListItem[];
  events: (id: number) => readonly EventSummary[];
  filter: (
    issues: readonly IssueListItem[],
    params: URLSearchParams,
  ) => readonly Match[];
  facets: (matches: readonly Match[]) => Facets;
  clock: () => Date;
}
const severity = { warn: 1, error: 2, fatal: 3 };
const minuteRanges: Record<string, number> = {
  "15m": 15,
  "1h": 60,
  "6h": 360,
  "12h": 720,
  "24h": 1440,
  "48h": 2880,
  "7d": 10080,
  "14d": 20160,
  "30d": 43200,
};
function order(sort: string) {
  const direction = sort.endsWith("-asc") ? 1 : -1;
  if (
    ![
      "last-asc",
      "last-desc",
      "first-asc",
      "first-desc",
      "events-asc",
      "events-desc",
      "severity-desc",
    ].includes(sort)
  )
    throw new Error("Invalid order");
  return (a: OperatorRow, b: OperatorRow) => {
    if (sort.startsWith("first-"))
      return (
        direction * a.firstMatchingAt.localeCompare(b.firstMatchingAt) ||
        b.id - a.id
      );
    const primary = sort.startsWith("events-")
      ? a.matchingCount - b.matchingCount
      : sort === "severity-desc"
        ? severity[a.matchingLevel] - severity[b.matchingLevel]
        : a.lastMatchingAt.localeCompare(b.lastMatchingAt);
    return (
      primary * direction ||
      b.lastMatchingAt.localeCompare(a.lastMatchingAt) ||
      b.id - a.id
    );
  };
}

function resolve(params: URLSearchParams, data: Data, history = false) {
  const allowed = [
    "scope",
    "sort",
    "issueId",
    "status",
    "query",
    "from",
    "to",
    "window",
    "asOf",
    "limit",
    "cursor",
  ];
  if (history) allowed.push("mode", "anchor", "direction");
  for (const [key, value] of params) {
    const repeated = [
      "project",
      "release",
      "service",
      "environment",
      "level",
    ].includes(key);
    if (
      repeated
        ? params.getAll(key).length > 20
        : !allowed.includes(key) || params.getAll(key).length !== 1
    )
      throw new Error("Unexpected parameter");
    if (
      (["asOf", "from", "to"].includes(key) &&
        (!Number.isFinite(Date.parse(value)) ||
          new Date(value).toISOString() !== value)) ||
      (["issueId", "limit"].includes(key) &&
        (!/^[1-9]\d*$/u.test(value) || !Number.isSafeInteger(Number(value)))) ||
      (key === "status" && value !== "unresolved" && value !== "resolved") ||
      (key === "level" && !Object.hasOwn(severity, value)) ||
      (key === "cursor" && (!value || value.length > 2048)) ||
      (key === "query" && value.length > 1024) ||
      (key === "mode" && value !== "matching" && value !== "all") ||
      (key === "anchor" && (!value.trim() || value.length > 1024))
    )
      throw new Error("Invalid parameter");
  }

  const projects = params.getAll("project");
  const scope = params.get("scope");
  const limit = Number(params.get("limit") ?? 50);
  const window = params.get("window");
  const filters = new URLSearchParams(params);
  const serverTime = data.clock().toISOString();
  const asOf = params.get("asOf") ?? serverTime;
  const before = (end: string, minutes: number) =>
    new Date(Date.parse(end) - minutes * 60000).toISOString();
  if (
    !Number.isInteger(limit) ||
    limit < 1 ||
    limit > 100 ||
    params.getAll("scope").length > 1 ||
    (scope === null
      ? projects.length !== 1
      : scope === "all"
        ? projects.length !== 0
        : scope !== "set" || projects.length < 2 || projects.length > 20) ||
    new Set(projects).size !== projects.length ||
    projects.some((slug) => !data.projects.some((p) => p.slug === slug))
  )
    throw new Error("Invalid project selection or limit");
  if (window === "custom" && (!params.get("to") || !params.get("from")))
    throw new Error("Incomplete UTC range");
  if (window !== null && window !== "custom") {
    if (filters.has("from") || filters.has("to"))
      throw new Error("Conflicting time bounds");
    if (window !== "all") {
      if (!Object.hasOwn(minuteRanges, window))
        throw new Error("Invalid window");
      filters.set("from", before(asOf, minuteRanges[window]!));
      filters.set("to", asOf);
    }
  }
  const from = filters.get("from"),
    to = filters.get("to");
  if (from && to && from > to) throw new Error("Invalid time order");
  const chartTo = to ?? (from && from > asOf ? from : asOf);
  const chartFrom = from ?? before(chartTo, 43200);
  const issues = data
    .issues()
    .filter(
      (i) => !params.has("issueId") || String(i.id) === params.get("issueId"),
    );
  return {
    filters,
    issues,
    limit,
    clock: { serverTime, asOf, from, to, chartFrom, chartTo },
  };
}
async function digest(value: unknown) {
  const buffer = await crypto.subtle.digest(
    "SHA-256",
    new TextEncoder().encode(JSON.stringify(value)),
  );
  return btoa(String.fromCharCode(...new Uint8Array(buffer)))
    .replaceAll("+", "-")
    .replaceAll("/", "_")
    .replace(/=+$/u, "");
}
export async function fixtureValidator(
  i: Pick<
    IssueListItem,
    "project" | "id" | "generation" | "status" | "updatedAt" | "occurrenceCount"
  >,
  events: readonly EventSummary[],
) {
  return (
    '"' +
    (await digest([
      Number(i.project.id),
      i.id,
      i.generation,
      i.status,
      i.updatedAt,
      i.occurrenceCount,
      Math.max(...events.map((e) => e.rowId)),
    ])) +
    '"'
  );
}

function issueKey(i: OperatorRow) {
  return JSON.stringify([
    i.firstMatchingAt,
    i.lastMatchingAt,
    i.matchingCount,
    i.matchingLevel,
    i.id,
  ]);
}
function eventKey(e: EventSummary) {
  return JSON.stringify([e.occurredAt, e.id]);
}

// Opaque demo cursors bind an edge to the original scope and evaluation instant.
async function cursor(
  params: URLSearchParams,
  asOf: string,
  id: string,
  history?: { mode: string; direction: string; issue: number },
) {
  const query = new URLSearchParams(params);
  for (const key of ["cursor", "direction", "mode", "limit"]) query.delete(key);
  query.set("asOf", asOf);
  return digest([1, [...query].sort(), history, id]);
}
async function boundary(
  keys: readonly string[],
  params: URLSearchParams,
  asOf: string,
  history?: { mode: string; direction: string; issue: number },
) {
  const token = params.get("cursor");
  if (!token) return -1;
  const index = (
    await Promise.all(keys.map((key) => cursor(params, asOf, key, history)))
  ).indexOf(token);
  if (index < 0)
    throw new Error("Invalid or expired cursor. Refresh to restart.");
  return index;
}
function activity(events: readonly EventSummary[], from: string, to: string) {
  const bins = Array<number>(24).fill(0);
  const start = Date.parse(from),
    end = Date.parse(to);
  for (const event of events) {
    const time = Date.parse(event.occurredAt);
    if (time < start || time > end) continue;
    const index =
      time === end ? 23 : Math.floor(((time - start) * 24) / (end - start));
    bins[index] = bins[index]! + 1;
  }
  return bins;
}
function facetCounts(
  data: Data,
  issues: readonly IssueListItem[],
  filters: URLSearchParams,
): Facets {
  function dimension(key: keyof Facets) {
    const query = new URLSearchParams(filters);
    if (key !== "project") query.delete(key);
    return data.facets(data.filter(issues, query))[key];
  }
  return {
    project: dimension("project"),
    release: dimension("release"),
    service: dimension("service"),
    environment: dimension("environment"),
    level: dimension("level"),
    status: dimension("status"),
  };
}
function byTime(a: EventSummary, b: EventSummary) {
  return b.occurredAt.localeCompare(a.occurredAt) || b.id.localeCompare(a.id);
}

export function fixtureReads(
  data: Data,
): Pick<
  OperatorApi,
  "operatorIssues" | "operatorHistory" | "projectCounts" | "ingestState"
> {
  return {
    async ingestState(id, signal) {
      signal.throwIfAborted();
      return data.ingestStates?.get(id) ?? "unknown";
    },
    async projectCounts(signal) {
      signal.throwIfAborted();
      return Object.fromEntries(
        data.projects.map(({ slug }) => [
          slug,
          data
            .issues()
            .filter((i) => i.project.slug === slug && i.status === "unresolved")
            .length,
        ]),
      );
    },
    async operatorIssues(input, signal) {
      signal.throwIfAborted();
      const params = new URLSearchParams(input);
      const { filters, issues, limit, clock } = resolve(params, data);
      const matches = data.filter(issues, filters);
      const byIssue = new Map<IssueListItem, EventSummary[]>();
      for (const { issue, event } of matches) {
        const events = byIssue.get(issue) ?? [];
        events.push(event);
        byIssue.set(issue, events);
      }
      const rows = await Promise.all(
        [...byIssue].map(async ([issue, events]): Promise<OperatorRow> => {
          events.sort(byTime);
          const latest = events[0]!;
          const {
            service,
            release,
            environment,
            exceptionType,
            culprit,
            title,
          } = latest;
          return {
            ...issue,
            source: {
              service,
              release,
              environment,
              exceptionType,
              culprit,
              title,
            },
            matchingCount: events.length,
            matchingEventId: latest.id,
            firstMatchingAt: events.at(-1)!.occurredAt,
            lastMatchingAt: latest.occurredAt,
            matchingLevel: events.reduce(
              (level, e) =>
                severity[e.level] > severity[level] ? e.level : level,
              latest.level,
            ),
            validator: await fixtureValidator(issue, data.events(issue.id)),
            bins: activity(events, clock.chartFrom, clock.chartTo),
          };
        }),
      );
      rows.sort(order(params.get("sort") ?? "last-desc"));
      const start =
        1 + (await boundary(rows.map(issueKey), params, clock.asOf));
      const items = rows.slice(start, start + limit);
      const nextCursor =
        start + limit < rows.length
          ? await cursor(params, clock.asOf, issueKey(items.at(-1)!))
          : null;
      const revision = await digest(
        items.map((i) => [
          i.id,
          i.validator,
          i.matchingEventId,
          i.agentStatus,
          i.matchingCount,
          i.matchingLevel,
          i.firstMatchingAt,
          i.lastMatchingAt,
        ]),
      );
      signal.throwIfAborted();
      return issuePage(
        {
          v: 1,
          ...clock,
          items,
          nextCursor,
          revision,
          facets: start === 0 ? facetCounts(data, issues, filters) : null,
        },
        params,
      );
    },
    async operatorHistory(id, input, signal) {
      signal.throwIfAborted();
      const params = new URLSearchParams(input);
      const {
        filters,
        issues,
        limit,
        clock: { asOf },
      } = resolve(params, data, true);
      const issue = issues.find(
        (i) => i.id === id && i.project.slug === params.get("project"),
      );
      if (!issue || params.has("scope")) throw new Error("Issue not found");
      filters.delete("status");
      const retained = data.events(id).toSorted(byTime);
      const matches = new Set(
        data.filter([issue], filters).map(({ event }) => event.id),
      );
      const anchor = params.get("anchor");
      const mode =
        params.get("mode") === "all" ||
        (anchor !== null && !matches.has(anchor))
          ? "all"
          : "matching";
      const eligible = retained.filter(
        (e) => mode === "all" || matches.has(e.id),
      );
      const index =
        anchor === null ? 0 : eligible.findIndex((e) => e.id === anchor);
      const selected = eligible[index];
      const common = {
        v: 1,
        mode,
        asOf,
        validator: await fixtureValidator(issue, retained),
        retainedCount: retained.length,
        matchingCount: matches.size,
        latestId: eligible[0]?.id ?? null,
        firstId: eligible.at(-1)?.id ?? null,
      };
      signal.throwIfAborted();
      if (!selected)
        return historyPage(
          {
            ...common,
            items: [],
            membership: anchor === null ? "empty" : "missing",
            selectedId: null,
            olderCursor: null,
            newerCursor: null,
            olderId: null,
            newerId: null,
          },
          id,
          params,
        );
      const context = (direction: string) => ({ mode, direction, issue: id });
      const direction = params.get("direction");
      if (
        params.has("cursor") !== (direction !== null) ||
        (direction !== null && !["older", "newer"].includes(direction))
      )
        throw new Error("Invalid history direction");
      const edge = await boundary(
        eligible.map(eventKey),
        params,
        asOf,
        context(direction ?? ""),
      );
      const start =
        direction === "older"
          ? edge + 1
          : direction === "newer"
            ? Math.max(0, edge - limit)
            : Math.max(
                0,
                Math.min(
                  index - Math.floor(limit / 2),
                  eligible.length - limit,
                ),
              );
      const items = eligible.slice(
        start,
        direction === "newer" ? edge : start + limit,
      );
      const newerCursor =
        start > 0 && items.length
          ? await cursor(params, asOf, eventKey(items[0]!), context("newer"))
          : null;
      const olderCursor =
        start + items.length < eligible.length && items.length
          ? await cursor(
              params,
              asOf,
              eventKey(items.at(-1)!),
              context("older"),
            )
          : null;
      signal.throwIfAborted();
      return historyPage(
        {
          ...common,
          items,
          membership: matches.has(selected.id) ? "matching" : "outside",
          selectedId: selected.id,
          olderId: eligible[index + 1]?.id ?? null,
          newerId: eligible[index - 1]?.id ?? null,
          newerCursor,
          olderCursor,
        },
        id,
        params,
      );
    },
  };
}
