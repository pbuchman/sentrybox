import { DashboardScreen as DashboardLayout } from "../design-system/templates.js";
import {
  Action,
  NativeButton,
  EnvironmentBadge,
} from "../design-system/controls.js";
import { RefreshButton } from "./refresh.js";
import { ProjectName } from "./project-name.js";

import { Glyph } from "./glyph.js";
import { IssueCard, issueDestination } from "./issue-card.js";
import {
  useCallback,
  useEffect,
  useEffectEvent,
  useState,
  type ReactNode,
} from "react";
import { archiveKey } from "../local-archive.js";
import type { IngestState, OperatorApi } from "../api/client.js";
import "./dashboard.css";
import type { Dashboard, DashboardBucket } from "../api/dashboard.js";
import type { ProjectEntry } from "../api/project-contract.js";
import { scopeParams, scopeSlugs, type Scope } from "../project-scope.js";
import type { MobileRoute } from "./navigation.js";
import {
  ageText,
  cardTitle,
  comparisonText,
  eventPeriodText,
  issueGroupKey,
  rankSections,
  summarize,
  utcText,
  type Highlight,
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
function RankedIssues({
  refreshDot,
  nowMs,
  items,
  projects,
  showProject,
  archive,
  navigate,
}: {
  refreshDot: (() => void) | null;
  nowMs: number;
  items: readonly Highlight[];
  projects: readonly ProjectEntry[];
  showProject: boolean;
  archive: readonly string[];
  navigate(route: MobileRoute): void;
}) {
  const list = (issues: readonly Highlight[]) => (
    <ul className="sb-recent">
      {issues.map((issue) => {
        const project = projects.find((p) => p.slug === issue.project);
        const hidden =
          !!project && archive.includes(archiveKey({ ...issue, project }));
        return (
          <li key={issueGroupKey(issue)}>
            <IssueCard
              issue={issue}
              project={project}
              refreshDot={refreshDot}
              projectName={
                showProject ? (project?.name ?? issue.project) : null
              }
              hidden={hidden}
              nowMs={nowMs}
              navigate={navigate}
            />
          </li>
        );
      })}
    </ul>
  );
  return (
    <div className="sb-ranking">
      {list(items.slice(0, 2))}
      {items.length > 2 && (
        <details>
          <summary>
            <span className="sb-more">Show {items.length - 2} more</span>
            <span className="sb-less">Show less</span>
            <Glyph name="down" size={16} />
          </summary>
          {list(items.slice(2))}
        </details>
      )}
    </div>
  );
}

const dailyMetrics = metrics.filter(([metric]) => metric !== "open");

function SkeletonBar({
  width,
  height = 12,
}: {
  width: number | string;
  height?: number;
}) {
  return <span className="sb-dash-skeleton" style={{ width, height }} />;
}

function Overview({
  total,
  openMetric,
}: {
  total?: ReturnType<typeof summarize>;
  openMetric?(metric: Metric): void;
}) {
  return (
    <div className="sb-overview" aria-hidden={!total || undefined}>
      <NativeButton
        className="sb-open-total"
        disabled={!total}
        onClick={() => openMetric?.("open")}
      >
        <b>{total ? total.open : <SkeletonBar width={21} height={27} />}</b>{" "}
        {total?.open === 1 ? "open issue" : "open issues"}{" "}
        <span className="sb-open-scope">
          {total ? (
            <>
              All time <Glyph name="next" size={15} />
            </>
          ) : (
            <SkeletonBar width={56} height={16} />
          )}
        </span>
      </NativeButton>
      <div className="sb-period">Last 24 hours</div>
      <div
        className="sb-totals"
        role="group"
        aria-label="Last 24 hours"
        data-large-count={
          (total && dailyMetrics.some(([metric]) => total[metric] >= 1000)) ||
          undefined
        }
      >
        {dailyMetrics.map(([metric, label]) => (
          <NativeButton
            key={metric}
            disabled={!total}
            onClick={() => openMetric?.(metric)}
          >
            <b>
              {total ? total[metric] : <SkeletonBar width={23} height={21} />}
            </b>{" "}
            {metric === "events" && total?.events === 1 ? "event" : label}
            {total && <Glyph name="next" size={16} />}
          </NativeButton>
        ))}
      </div>
      {!total ? (
        <SkeletonBar width="100%" height={32} />
      ) : (
        total.created + total.regressed === 0 && (
          <div className="sb-quiet-day">
            <Glyph name="check" size={16} />
            No new or reopened issues still open (24h)
          </div>
        )
      )}
    </div>
  );
}

function Trend({
  board,
  total,
  current,
  onClick,
}: {
  board?: Dashboard;
  current?: boolean;
  total?: ReturnType<typeof summarize>;
  onClick?(): void;
}) {
  const max = Math.max(1, ...(board?.bins ?? []));
  const previous = total?.previousEvents ?? null;
  const change = previous === null || !total ? null : total.events - previous;
  return (
    <NativeButton
      className="sb-quiet sb-event-trend"
      disabled={!total}
      aria-description={
        total
          ? eventPeriodText(total.events) + " " + comparisonText(previous)
          : undefined
      }
      onClick={onClick}
    >
      <span className="sb-trend-heading">
        <b>
          Event trend <span>(24h)</span>
        </b>
        <Glyph name="next" size={18} />
      </span>{" "}
      <span className="sb-trend-metrics">
        {total ? (
          <>
            <b>
              {total.events} {total.events === 1 ? "event" : "events"}
            </b>{" "}
            <span className="sb-delta">
              {change === null
                ? comparisonText(previous)
                : change === 0
                  ? "No change vs prev 24h"
                  : (change > 0 ? "↑ " : "↓ ") +
                    Math.abs(change) +
                    " vs prev 24h"}
            </span>
          </>
        ) : (
          <>
            <SkeletonBar width={90} height={22} />
            <SkeletonBar width={116} height={22} />
          </>
        )}
      </span>
      {board ? (
        <svg
          className="sb-spark"
          viewBox="0 0 326 56"
          preserveAspectRatio="none"
          aria-hidden="true"
        >
          <path d="M2 7H324M2 29H324" stroke="var(--sb-rule)" />
          <polyline
            points={board.bins
              .map((n, i) =>
                [2 + (320 * i) / 23, 51 - (44 * n) / max].join(","),
              )
              .join(" ")}
            fill="none"
            stroke="currentColor"
            strokeWidth="2.5"
            strokeLinecap="round"
            strokeLinejoin="round"
          />
          <circle
            cx="322"
            cy={51 - (44 * (board.bins.at(-1) ?? 0)) / max}
            r="3"
            fill="currentColor"
          />
        </svg>
      ) : (
        <SkeletonBar width="100%" height={56} />
      )}{" "}
      <span className="sb-trend-axis">
        {board ? (
          <>
            <time dateTime={board.from}>{current ? "24h ago" : "Start"}</time>{" "}
            <span>{current ? "12h ago" : "+12h"}</span>{" "}
            <time dateTime={board.asOf}>{current ? "Now" : "End"}</time>
          </>
        ) : (
          <>
            <SkeletonBar width={46} height={10} />
            <SkeletonBar width={38} height={10} />
            <SkeletonBar width={30} height={10} />
          </>
        )}
      </span>
    </NativeButton>
  );
}

export function DashboardSkeleton({ single = false }: { single?: boolean }) {
  return (
    <DashboardLayout
      title="Dashboard"
      busy
      aria-label="Loading dashboard"
      actions={
        <div className="sb-refresh-status">
          <SkeletonBar width={100} />
          <RefreshButton busy refresh={() => undefined} />
        </div>
      }
    >
      <div className="sb-dashboard">
        <Overview />
        <div aria-hidden="true">
          <Trend />
          {!single && (
            <>
              <h2 className="sb-projects-heading">Projects</h2>
              <div className="sb-projects-overview">
                <div className="sb-project-summary">
                  <span>
                    <SkeletonBar width={158} height={14} />
                    <SkeletonBar width={184} height={11} />
                  </span>
                  <SkeletonBar width={60} height={22} />
                </div>
                <div className="sb-show-quiet">
                  <SkeletonBar width={204} height={13} />
                </div>
              </div>
            </>
          )}
        </div>
      </div>
    </DashboardLayout>
  );
}

export function DashboardScreen({
  scope,
  projects,
  api,
  navigate,
  onLoaded,
  onOpenCount,
  archive = [],
}: {
  scope: Scope;
  projects: readonly ProjectEntry[];
  api: Pick<OperatorApi, "getDashboard" | "getSystemStatus" | "ingestState">;
  navigate(route: MobileRoute): void;
  onLoaded?(): void;
  onOpenCount?(count: number): void;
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
  useEffect(() => {
    if (result.value) onOpenCount?.(summarize(result.value.board.rows).open);
  }, [result.value, onOpenCount]);
  const nowMs =
    clock.lastChecked === result.lastChecked
      ? clock.nowMs
      : (result.lastChecked ?? clock.nowMs);
  const data = result.value;
  if (!data && (!result.failed || result.busy))
    return <DashboardSkeleton single={scope.kind === "single"} />;
  if (!data)
    return (
      <DashboardLayout title="Dashboard" {...interaction}>
        <div role="alert">
          <p>Dashboard unavailable. No numbers could be verified.</p>
          <Action intent="retry" onClick={() => void result.refresh()}>
            Retry
          </Action>
        </div>
      </DashboardLayout>
    );
  const { board, health, states } = data;
  const chosen = projects.filter(
    (project) =>
      scope.kind === "all" || scopeSlugs(scope).includes(project.slug),
  );
  const total = summarize(board.rows);
  const { priority, frequent, recent } = rankSections(board);
  const single = scope.kind === "single";
  const common = {
    refreshDot: result.dotReady ? result.refreshAfterChange : null,
    nowMs,
    projects: chosen,
    showProject: !single,
    archive,
    navigate,
  };
  const ingestText = (state: IngestState) =>
    state === "waiting"
      ? "Waiting for the first event"
      : state === "received"
        ? "No matching errors received in this period"
        : "First-event status unknown";
  const singleIngestState = single ? states.get(scope.slug) : undefined;
  const exactReceipts = [
    ...(priority ?? []),
    ...(frequent ?? []),
    ...recent,
  ].sort((a, b) => b.lastMatchingAt.localeCompare(a.lastMatchingAt));
  const priorityHeading = "New and reopened · last 24h";
  const frequentHeading =
    frequent?.length !== board.frequent?.length
      ? "Most frequent · other issues"
      : "Most frequent";
  const recentHeading =
    recent.length < board.recent.length
      ? "Recent activity · other issues"
      : "Recent activity";
  const byFrequency = (
    <NativeButton
      className="sb-quiet sb-dashboard-link"
      onClick={() =>
        navigate(drilldown(scope, board, "events", undefined, "events-desc"))
      }
    >
      All issues by frequency <Glyph name="next" size={16} />
    </NativeButton>
  );
  const activity = (
    <NativeButton
      className="sb-quiet sb-dashboard-link"
      onClick={() => navigate(drilldown(scope, board, "events"))}
    >
      Activity <Glyph name="next" size={16} />
    </NativeButton>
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
  const renderEnvironments = (rows: readonly DashboardBucket[]): ReactNode => (
    <div className="sb-environment-rows">
      {rows.length === 0 && <p>No environments available.</p>}
      {rows.map((bucket) => (
        <section className="sb-env" key={bucket.environment}>
          <h3>
            <EnvironmentBadge name={bucket.environment} />
          </h3>
          <div>
            {metrics.map(([metric, label]) => (
              <NativeButton
                className="sb-quiet"
                key={metric}
                aria-label={`${bucket.project} ${bucket.environment} ${label} ${bucket[metric]}`}
                onClick={() =>
                  navigate(drilldown(scope, board, metric, bucket))
                }
              >
                <span>
                  <b>{bucket[metric]}</b> {label}
                </span>
                <Glyph name="next" size={14} />
              </NativeButton>
            ))}
          </div>
        </section>
      ))}
    </div>
  );
  const quiet = summaries.filter((row) => row.open === 0);
  const summary = ({
    project,
    open,
    events,
    previousEvents,
  }: (typeof summaries)[number]) => (
    <NativeButton
      className="sb-quiet sb-project-summary"
      key={project.id}
      onClick={() =>
        navigate(
          drilldown({ kind: "single", slug: project.slug }, board, "open"),
        )
      }
    >
      <span>
        <ProjectName compact name={project.name} />{" "}
        <span className="sb-project-numbers">
          {events} {events === 1 ? "event" : "events"} (24h)
          {previousEvents !== null && <> · {previousEvents} prev 24h</>}
        </span>
      </span>{" "}
      <span className="sb-project-open" data-open={open > 0}>
        {open} open
      </span>
      <Glyph name="next" size={18} />
    </NativeButton>
  );
  return (
    <DashboardLayout
      title="Dashboard"
      {...interaction}
      actions={
        <div className="sb-refresh-status">
          <span className="sb-freshness" role="status">
            {result.busy ? (
              "Updating…"
            ) : result.failed ? null : (
              <time
                dateTime={board.asOf}
                aria-label={"Updated " + ageText(board.asOf, nowMs, "spoken")}
              >
                Updated {ageText(board.asOf, nowMs)}
              </time>
            )}
          </span>
          <RefreshButton
            busy={result.busy}
            refresh={() => void result.refresh()}
          />
        </div>
      }
    >
      <div className="sb-dashboard">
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
        {singleIngestState && (
          <p role="status">{ingestText(singleIngestState)}</p>
        )}
        <Overview
          total={total}
          openMetric={(metric) => navigate(drilldown(scope, board, metric))}
        />
        {!!priority?.length && (
          <section className="sb-dash-ranking" aria-label={priorityHeading}>
            <h2>{priorityHeading}</h2>

            {(priority.length > 2 ||
              total.created + total.regressed > priority.length) && (
              <p className="sb-subtle">
                Up to 5 open issues · production first
              </p>
            )}
            <RankedIssues {...common} items={priority} />
          </section>
        )}
        {(priority === null || frequent === null) && (
          <p className="sb-subtle">Ranking unavailable on this server.</p>
        )}
        <section aria-label="Event trend">
          <Trend
            board={board}
            total={total}
            current={
              !result.failed && ageText(board.asOf, nowMs) === "just now"
            }
            onClick={() => navigate(drilldown(scope, board, "events"))}
          />
        </section>
        {!single && (
          <section aria-label="Projects">
            <h2 className="sb-projects-heading">Projects</h2>
            <div className="sb-projects-overview">
              {summaries.filter((row) => row.open > 0).map(summary)}
              {!!quiet.length && (
                <details>
                  <summary className="sb-show-quiet">
                    <span className="sb-more">
                      Show {quiet.length} quiet{" "}
                      {quiet.length === 1 ? "project" : "projects"} (0 open)
                    </span>
                    <span className="sb-less">
                      Hide quiet {quiet.length === 1 ? "project" : "projects"}
                    </span>
                    <Glyph name="down" size={16} />
                  </summary>
                  {quiet.map(summary)}
                </details>
              )}
            </div>
          </section>
        )}
        <section aria-label="Environments" className="sb-dash-diagnostics">
          <details className="sb-environments">
            <summary>
              Environments <Glyph name="down" size={16} />
            </summary>
            {single
              ? renderEnvironments(board.rows)
              : summaries.map(({ project, rows }) => {
                  const state = states.get(project.slug);
                  return (
                    <details key={project.id}>
                      <summary>
                        <ProjectName name={project.name} />
                        <Glyph name="down" size={16} />
                      </summary>
                      {state && <p>{ingestText(state)}</p>}
                      {renderEnvironments(rows)}
                    </details>
                  );
                })}
          </details>
          <details className="sb-exact-times">
            <summary>
              Exact times (UTC) <Glyph name="down" size={16} />
            </summary>
            <p>
              {comparisonText(total.previousEvents)} · Dashboard as of{" "}
              <time dateTime={board.asOf}>{utcText(board.asOf)}</time>
            </p>
            {exactReceipts.length > 0 && (
              <>
                <h3>Last received by displayed issue</h3>
                {exactReceipts.map((issue) => (
                  <NativeButton
                    key={issueGroupKey(issue)}
                    className="sb-quiet sb-receipt"
                    onClick={() => navigate(issueDestination(issue))}
                  >
                    <span>
                      <time dateTime={issue.lastMatchingAt}>
                        {utcText(issue.lastMatchingAt)}
                      </time>{" "}
                      · #{issue.id}
                    </span>
                    <strong>{cardTitle(issue.title)}</strong>
                    {!single && (
                      <ProjectName
                        name={
                          chosen.find(
                            (project) => project.slug === issue.project,
                          )?.name ?? issue.project
                        }
                        compact
                      />
                    )}
                    <Glyph name="next" size={16} />
                  </NativeButton>
                ))}
              </>
            )}
            {total.events > 0 && (
              <>
                <h3>Events by hour · non-empty intervals</h3>
                <dl>
                  {board.bins.map((events, index) => {
                    if (!events) return null;
                    const start = Date.parse(board.from) + index * 3_600_000;
                    const end = new Date(start + 3_600_000);
                    return (
                      <div key={index}>
                        <dt>
                          {new Date(start)
                            .toISOString()
                            .slice(5, 16)
                            .replace("T", " ")}
                          –{end.toISOString().slice(11, 16)} UTC
                        </dt>
                        <dd>
                          {events} {events === 1 ? "event" : "events"}
                        </dd>
                      </div>
                    );
                  })}
                </dl>
              </>
            )}
          </details>
          <details>
            <summary>
              About these numbers <Glyph name="down" size={16} />
            </summary>
            <p>
              <b>Open</b> includes unresolved groups across all time.
            </p>
            <p>
              <b>New and Reopened</b> cover issues that opened or reopened
              during the last 24 hours and are still open.
            </p>
            <p>
              <b>Events</b> include occurrences from resolved issues. Zero
              events does not establish service health.
            </p>
            <p>
              <b>Previous 24h</b> immediately precedes the displayed window.
            </p>
          </details>
        </section>
        {frequent?.length ? (
          <section className="sb-dash-ranking" aria-label={frequentHeading}>
            <div className="sb-section-heading">
              <h2>{frequentHeading}</h2>
              {byFrequency}
            </div>
            <RankedIssues {...common} items={frequent} />
          </section>
        ) : (
          byFrequency
        )}
        {recent.length ? (
          <section className="sb-dash-ranking" aria-label={recentHeading}>
            <div className="sb-section-heading">
              <h2>{recentHeading}</h2>
              {activity}
            </div>
            <RankedIssues {...common} items={recent} />
          </section>
        ) : (
          activity
        )}
      </div>
    </DashboardLayout>
  );
}
