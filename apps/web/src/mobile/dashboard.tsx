import { ProjectName } from "./project-name.js";
import { Environment } from "./environment.js";
import { Glyph } from "./glyph.js";
import { useCallback, useEffect } from "react";
import { archiveKey } from "../local-archive.js";
import type { IngestState, OperatorApi } from "../api/client.js";
import "./dashboard.css";
import type {
  Dashboard,
  DashboardBucket,
  DashboardIssue,
} from "../api/dashboard.js";
import type { ProjectEntry } from "../api/project-contract.js";
import { scopeParams, scopeSlugs, type Scope } from "../project-scope.js";
import type { MobileRoute } from "./navigation.js";
import { useMobileResource, usePullRefresh } from "./resource.js";

type Metric = "open" | "created" | "regressed" | "events";
const metrics: readonly [Metric, string][] = [
  ["open", "Open groups"],
  ["created", "New groups"],
  ["regressed", "Regressions"],
  ["events", "Occurrences"],
];
export function drilldown(
  scope: Scope,
  board: Dashboard,
  metric: Metric,
  bucket?: DashboardBucket,
  order?: "events-desc",
): MobileRoute {
  const params = scopeParams(
    bucket ? { kind: "single", slug: bucket.project } : scope,
  );
  if (bucket) params.set("environment", bucket.environment);
  params.set("asOf", board.asOf);
  params.set("window", metric === "open" ? "all" : "24h");
  params.set("status", metric === "events" ? "all" : "unresolved");
  if (metric === "events") params.set("activity", "received");
  if (order) params.set("sort", order);
  if (metric === "open") params.set("dashboardOpen", "1");
  if (metric === "created" || metric === "regressed")
    params.set("attention", metric);
  return { kind: "issues", params: params.toString() };
}
function comparison(current: number, rows: readonly DashboardBucket[]) {
  if (!rows.length || rows.some((row) => row.previousEvents === undefined))
    return null;
  const previous = rows.reduce(
    (sum, row) => sum + (row.previousEvents ?? 0),
    0,
  );
  const delta = current - previous;
  return previous === 0
    ? "vs 0"
    : delta === 0
      ? "Unchanged"
      : (delta > 0 ? "+" : "−") + Math.abs(delta) + " vs " + previous;
}

type Highlight = DashboardIssue & { cause?: "regressed" | "created" };
function RankedIssues({
  asOf,
  items,
  projects,
  archive,
  navigate,
  empty,
}: {
  asOf: string;
  items: readonly Highlight[] | undefined;
  projects: readonly ProjectEntry[];
  archive: readonly string[];
  navigate(route: MobileRoute): void;
  empty: string;
}) {
  if (!items?.length)
    return (
      <p className="sb-subtle">
        {items ? empty : "Ranking unavailable on this server."}
      </p>
    );
  const list = (issues: readonly Highlight[]) => (
    <ul className="sb-recent">
      {issues.map((issue) => {
        const project = projects.find((p) => p.slug === issue.project);
        const hidden =
          project && archive.includes(archiveKey({ ...issue, project }));
        const label =
          issue.cause === "regressed"
            ? "Returned"
            : issue.cause === "created"
              ? "New"
              : issue.status === "resolved"
                ? "Resolved"
                : "Open";
        return (
          <li key={issue.id} data-cause={issue.cause}>
            <button
              className="sb-quiet"
              type="button"
              onClick={() =>
                navigate({
                  kind: "detail",
                  issueId: issue.id,
                  project: issue.project,
                  eventId: issue.matchingEventId,
                })
              }
            >
              <span className="sb-recent-meta">
                <span>
                  <b>{label}</b> · <Environment name={issue.environment} />
                </span>
                <time dateTime={issue.lastMatchingAt}>
                  {issue.lastMatchingAt.slice(0, 10) !== asOf.slice(0, 10) &&
                    "Yesterday "}
                  {issue.lastMatchingAt.slice(11, 16)} UTC
                </time>
              </span>
              <strong>
                <span className="sb-level" data-level={issue.matchingLevel}>
                  {issue.matchingLevel}
                </span>
                {" · "}
                {issue.title || "Untitled error"}
              </strong>
              <span className="sb-rank-project">
                <ProjectName compact name={project?.name ?? issue.project} />
              </span>
              <span className="sb-recent-meta">
                <span>
                  #{issue.id}
                  {issue.service && " · " + issue.service}
                  {hidden && " · Hidden here"}
                </span>
                <b>{issue.matchingCount}×</b>
              </span>
            </button>
          </li>
        );
      })}
    </ul>
  );
  return (
    <div className="sb-ranking">
      {list(items.slice(0, 1))}
      {items.length > 1 && (
        <details>
          <summary>
            <span className="sb-more">Show {items.length - 1} more</span>
            <span className="sb-less">Show less</span>
            <Glyph name="down" size={16} />
          </summary>
          {list(items.slice(1))}
        </details>
      )}
    </div>
  );
}

export function DashboardScreen({
  scope,
  projects,
  api,
  navigate,
  onLoaded,
  archive = [],
}: {
  scope: Scope;
  projects: readonly ProjectEntry[];
  api: Pick<OperatorApi, "getDashboard" | "getSystemStatus" | "ingestState">;
  navigate(route: MobileRoute): void;
  onLoaded?(): void;
  archive?: readonly string[];
}) {
  const key = scopeParams(scope).toString();
  const load = useCallback(
    async (signal: AbortSignal) => {
      const board = await api.getDashboard(new URLSearchParams(key), signal);
      signal.throwIfAborted();
      const chosen = new URLSearchParams(key);
      const active = projects.filter(
        (project) =>
          chosen.get("scope") === "all" ||
          chosen.getAll("project").includes(project.slug),
      );
      const [health, states] = await Promise.all([
        api.getSystemStatus().catch(() => null),
        Promise.all(
          active
            .filter(
              (project) =>
                !board.rows.some(
                  (row) => row.project === project.slug && row.events > 0,
                ),
            )
            .map(
              async (project) =>
                [
                  project.slug,
                  (await api
                    .ingestState?.(project.id, signal)
                    .catch((): IngestState => "unknown")) ?? "unknown",
                ] as const,
            ),
        ),
      ]);
      return { board, health, states: new Map<string, IngestState>(states) };
    },
    [api, key, projects],
  );
  const result = useMobileResource(key, load);
  const interaction = usePullRefresh(() => void result.refresh());
  useEffect(() => {
    if (result.value) onLoaded?.();
  }, [result.value, onLoaded]);
  const data = result.value;
  if (!data)
    return (
      <section {...interaction}>
        <h1>Dashboard</h1>
        {result.failed ? (
          <div role="alert">
            <p>Dashboard unavailable. No numbers could be verified.</p>
            <button type="button" onClick={() => void result.refresh()}>
              Retry
            </button>
          </div>
        ) : (
          <p role="status">Loading dashboard…</p>
        )}
      </section>
    );
  const { board, health, states } = data;
  const chosen = projects.filter(
    (project) =>
      scope.kind === "all" || scopeSlugs(scope).includes(project.slug),
  );
  const total = Object.fromEntries(
    metrics.map(([key]) => [
      key,
      board.rows.reduce((sum, row) => sum + row[key], 0),
    ]),
  ) as Record<Metric, number>;
  const max = Math.max(1, ...board.bins);
  const recent = board.recent.map((row): DashboardIssue => ({
    id: row.id,
    project: row.project.slug,
    generation: row.generation,
    createdAt: row.createdAt,
    title: row.source.title || row.title,
    service: row.source.service,
    environment: row.source.environment,
    status: row.status,
    matchingLevel: row.matchingLevel,
    matchingCount: row.matchingCount,
    matchingEventId: row.matchingEventId,
    lastMatchingAt: row.lastMatchingAt,
  }));
  const common = { asOf: board.asOf, projects: chosen, archive, navigate };
  const summaries = chosen
    .map((project) => {
      const rows = board.rows.filter((row) => row.project === project.slug);
      const sum = (metric: Metric) =>
        rows.reduce((count, row) => count + row[metric], 0);
      return {
        project,
        rows,
        open: sum("open"),
        events: sum("events"),
        returned: sum("regressed"),
      };
    })
    .sort(
      (a, b) =>
        b.returned - a.returned ||
        b.open - a.open ||
        b.events - a.events ||
        a.project.name.localeCompare(b.project.name),
    );
  const summary = ({
    project,
    rows,
    open,
    events,
  }: (typeof summaries)[number]) => {
    const state = states.get(project.slug);
    const change = comparison(events, rows);
    return (
      <details className="sb-project-summary" key={project.id}>
        <summary>
          <span>
            <strong>
              <ProjectName compact name={project.name} />
            </strong>
            <span className="sb-project-numbers">
              <b>{open} open</b> · {events} {events === 1 ? "event" : "events"}{" "}
              {change && <span>({change})</span>}
            </span>
            {state && (
              <span className="sb-project-numbers">
                {state === "waiting"
                  ? "Waiting for the first event"
                  : state === "received"
                    ? "No matching errors received in this period"
                    : "First-event status unknown"}
              </span>
            )}
          </span>
          <Glyph name="down" size={17} />
        </summary>
        {rows.length === 0 && <p>No environments available.</p>}
        {rows.map((bucket) => (
          <section className="sb-env" key={bucket.environment}>
            <h4>
              <Environment name={bucket.environment} />
            </h4>
            <div>
              {metrics.map(([metric, label]) => (
                <button
                  type="button"
                  className="sb-quiet"
                  key={metric}
                  aria-label={`${bucket.project} ${bucket.environment} ${label} ${bucket[metric]}`}
                  onClick={() =>
                    navigate(drilldown(scope, board, metric, bucket))
                  }
                >
                  <b>{bucket[metric]}</b>
                  {labels[metric]}
                </button>
              ))}
            </div>
          </section>
        ))}
      </details>
    );
  };
  const labels = {
    created: "New",
    regressed: "Returned",
    open: "Open",
    events: "Events",
  };
  const ordered = ["created", "regressed", "open"] as const;
  const time = (stamp: string) => stamp.slice(11, 16);
  return (
    <section {...interaction} className="sb-dashboard">
      <div className="sb-section-heading">
        <h1>Dashboard</h1>
        <button
          type="button"
          className="sb-quiet sb-icon"
          aria-label="Refresh"
          disabled={result.busy}
          onClick={() => void result.refresh()}
        >
          <Glyph name="refresh" />
        </button>
      </div>
      {result.failed && (
        <p role="alert">
          Connection unavailable. Showing data from {board.asOf}.
        </p>
      )}
      {!health ? (
        <p role="status">Ingest status unknown.</p>
      ) : !health.ingest.accepting ? (
        <p role="alert">SentryBox is not accepting new events.</p>
      ) : null}
      <div className="sb-overview">
        <div className="sb-period">
          <span>Last 24 hours</span>
          <time dateTime={board.asOf}>
            {result.busy ? "Updating…" : time(board.asOf) + " UTC"}
          </time>
        </div>
        <div className="sb-totals" aria-label="Scope totals">
          {ordered.map((metric) => (
            <button
              type="button"
              key={metric}
              data-metric={metric}
              data-zero={total[metric] === 0}
              onClick={() => navigate(drilldown(scope, board, metric))}
            >
              <b>{total[metric]}</b>{" "}
              <span>
                {metric === "open" ? "Open now" : labels[metric]}
                <Glyph name="next" size={14} />
              </span>
            </button>
          ))}
        </div>
      </div>
      <section aria-label="Needs attention">
        <h2>Needs attention</h2>
        <RankedIssues
          {...common}
          items={board.priority}
          empty="No new or returned groups still open."
        />
      </section>
      <section aria-label="Projects">
        <h2>Projects</h2>
        <div className="sb-projects-overview">
          {summaries.slice(0, 3).map(summary)}
          {summaries.length > 3 && (
            <details>
              <summary>
                <span className="sb-more">
                  Show {summaries.length - 3} more{" "}
                  {summaries.length === 4 ? "project" : "projects"}
                </span>
                <span className="sb-less">Show fewer projects</span>
                <Glyph name="down" size={16} />
              </summary>
              {summaries.slice(3).map(summary)}
            </details>
          )}
        </div>
      </section>
      <section aria-label="Most frequent">
        <div className="sb-section-heading">
          <h2>Most frequent</h2>
          <button
            className="sb-quiet"
            type="button"
            onClick={() =>
              navigate(
                drilldown(scope, board, "events", undefined, "events-desc"),
              )
            }
          >
            All by count <Glyph name="next" size={16} />
          </button>
        </div>
        <RankedIssues
          {...common}
          items={board.frequent}
          empty="No events received in the last 24 hours."
        />
      </section>
      <section aria-label="Event trend">
        <h2>Event trend</h2>
        <p className="sb-compare-period">Last 24 hours vs previous 24 hours</p>
        <button
          type="button"
          className="sb-quiet sb-event-trend"
          onClick={() => navigate(drilldown(scope, board, "events"))}
        >
          <span className="sb-trend-heading">
            <b>
              {total.events} {total.events === 1 ? "event" : "events"}
            </b>
            <span>
              {comparison(total.events, board.rows) ??
                "No comparison available"}
            </span>
            <Glyph name="next" size={16} />
          </span>
          <span
            className="sb-bars"
            role="img"
            aria-label={"Occurrences by hour: " + board.bins.join(", ")}
          >
            {board.bins.map((n, i) => (
              <i
                key={i}
                style={{ height: (n ? Math.max(6, (n / max) * 100) : 0) + "%" }}
              />
            ))}
          </span>
          <span className="sb-trend-heading">
            <span>24h ago</span>
            <span>{time(board.asOf)} UTC</span>
          </span>
        </button>
      </section>
      <section aria-label="Recent activity">
        <div className="sb-section-heading">
          <h2>Recent activity</h2>
          <button
            className="sb-quiet"
            type="button"
            onClick={() => navigate(drilldown(scope, board, "events"))}
          >
            Activity <Glyph name="next" size={16} />
          </button>
        </div>
        <RankedIssues
          {...common}
          items={recent}
          empty="No recent matching errors."
        />
      </section>
      <details>
        <summary>
          About these numbers <Glyph name="down" size={16} />
        </summary>
        <p>
          Open counts unresolved groups across all time. New and returned groups
          are still open. Events include resolved groups. No events does not
          prove a service is healthy. Counts compare events received in the last
          24 hours with the previous 24 hours. Priority shows up to five new or
          returned groups, production first, then returns, then volume.
        </p>
        <p>Through {board.asOf.replace("T", " ").slice(0, 16)} UTC</p>
      </details>
    </section>
  );
}
