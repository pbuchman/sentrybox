import { ProjectName } from "./project-name.js";
import { Environment } from "./environment.js";
import { Glyph } from "./glyph.js";
import { useCallback, useEffect, useEffectEvent, useState } from "react";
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
import {
  ageText,
  comparisonText,
  eventPeriodText,
  openIssueText,
  summarize,
  utcText,
} from "./dashboard-model.js";
import { useMobileResource, usePullRefresh } from "./resource.js";

type Metric = "open" | "created" | "regressed" | "events";
const metrics: readonly [Metric, string][] = [
  ["open", "Open issues"],
  ["created", "New"],
  ["regressed", "Reopened"],
  ["events", "Events"],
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
type Highlight = DashboardIssue & { cause?: "regressed" | "created" };
function RankedIssues({
  nowMs,
  items,
  projects,
  archive,
  navigate,
  empty,
}: {
  nowMs: number;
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
            ? "Reopened"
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
                  Last received {ageText(issue.lastMatchingAt, nowMs)}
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
  const [clock, setClock] = useState(() => ({
    nowMs: Date.now(),
    lastChecked: result.lastChecked,
  }));
  const sampleTime = useEffectEvent(() =>
    setClock({ nowMs: Date.now(), lastChecked: result.lastChecked }),
  );
  useEffect(() => {
    const tick = () => sampleTime();
    const timer = window.setInterval(tick, 30_000);
    document.addEventListener("visibilitychange", tick);
    return () => {
      window.clearInterval(timer);
      document.removeEventListener("visibilitychange", tick);
    };
  }, []);
  useEffect(() => {
    if (result.value) onLoaded?.();
  }, [result.value, onLoaded]);
  const nowMs =
    clock.lastChecked === result.lastChecked
      ? clock.nowMs
      : (result.lastChecked ?? clock.nowMs);
  const data = result.value;
  if (!data)
    return (
      <section {...interaction}>
        <h1>Dashboard</h1>
        {result.failed && !result.busy ? (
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
  const total = summarize(board.rows);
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
  const common = { nowMs, projects: chosen, archive, navigate };
  const exactReceipts = new Map(
    [...(board.priority ?? []), ...(board.frequent ?? []), ...recent].map(
      (issue) => [issue.project + "#" + issue.id, issue] as const,
    ),
  );
  const summaries = chosen
    .map((project) => {
      const rows = board.rows.filter((row) => row.project === project.slug);
      return { project, rows, ...summarize(rows) };
    })
    .sort(
      (a, b) =>
        b.regressed - a.regressed ||
        b.open - a.open ||
        b.events - a.events ||
        a.project.name.localeCompare(b.project.name),
    );
  const summary = ({
    project,
    rows,
    open,
    events,
    previousEvents,
  }: (typeof summaries)[number]) => {
    const state = states.get(project.slug);
    return (
      <details className="sb-project-summary" key={project.id}>
        <summary>
          <span>
            <strong>
              <ProjectName compact name={project.name} />
            </strong>
            <span className="sb-project-numbers">
              <b>{openIssueText(open)}</b> · {eventPeriodText(events)}
            </span>
            <span className="sb-project-numbers">
              {comparisonText(previousEvents)}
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
                  {label}
                </button>
              ))}
            </div>
          </section>
        ))}
      </details>
    );
  };
  const dailyMetrics = metrics.filter(([metric]) => metric !== "open");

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
          Connection unavailable. Showing data from {utcText(board.asOf)}.
        </p>
      )}
      {!result.failed &&
        (!health ? (
          <p role="status">Ingest status unknown.</p>
        ) : !health.ingest.accepting ? (
          <p role="alert">SentryBox is not accepting new events.</p>
        ) : null)}
      <div className="sb-overview">
        <div className="sb-period sb-open-period">
          <button
            className="sb-open-total"
            type="button"
            onClick={() => navigate(drilldown(scope, board, "open"))}
          >
            {openIssueText(total.open)} <Glyph name="next" size={14} />
          </button>
          <span className="sb-freshness" role="status">
            {result.busy ? (
              "Updating…"
            ) : result.failed ? null : (
              <time dateTime={board.asOf}>
                Updated {ageText(board.asOf, nowMs)}
              </time>
            )}
          </span>
        </div>
        <div className="sb-daily">
          <div className="sb-period">
            <span>Last 24 hours</span>
          </div>
          <div className="sb-totals" aria-label="Last 24 hours">
            {dailyMetrics.map(([metric, label]) => (
              <button
                type="button"
                key={metric}
                data-metric={metric}
                data-zero={total[metric] === 0}
                onClick={() => navigate(drilldown(scope, board, metric))}
              >
                <b>{total[metric]}</b> <span>{label}</span>
              </button>
            ))}
          </div>
          <p>New and reopened issues are still open.</p>
        </div>
      </div>
      <section aria-label="Needs attention">
        <h2>Needs attention</h2>
        <RankedIssues
          {...common}
          items={board.priority}
          empty="No new or reopened issues still open."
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
            All issues by frequency <Glyph name="next" size={16} />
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
        <button
          type="button"
          className="sb-quiet sb-event-trend"
          onClick={() => navigate(drilldown(scope, board, "events"))}
        >
          <span className="sb-trend-heading">
            <b>{eventPeriodText(total.events)}</b>{" "}
            <span>{comparisonText(total.previousEvents)}</span>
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
            <span>{utcText(board.asOf).slice(11)}</span>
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
      <details className="sb-exact-times">
        <summary>
          Exact times (UTC) <Glyph name="down" size={16} />
        </summary>
        <dl>
          <div>
            <dt>Dashboard as of</dt>
            <dd>
              <time dateTime={board.asOf}>{utcText(board.asOf)}</time>
            </dd>
          </div>
          {Array.from(exactReceipts, ([key, issue]) => (
            <div key={key}>
              <dt>
                {issue.project} · #{issue.id} last received
              </dt>
              <dd>
                <time dateTime={issue.lastMatchingAt}>
                  {utcText(issue.lastMatchingAt)}
                </time>
              </dd>
            </div>
          ))}
        </dl>
      </details>
      <details>
        <summary>
          About these numbers <Glyph name="down" size={16} />
        </summary>
        <p>
          Open issues count unresolved groups across all time. New and reopened
          issues are still open. Events count occurrences, including those from
          resolved issues. Zero events does not establish service health. The
          previous 24 hours immediately precede the last 24 hours. Priority
          shows up to five new or reopened issues, ordered by production
          environment, reopening, then event count.
        </p>
      </details>
    </section>
  );
}
