import { RefreshButton } from "./refresh.js";
import { ProjectName } from "./project-name.js";
import { Environment } from "./environment.js";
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
  openIssueText,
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
  const max = Math.max(0, ...board.bins);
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
    <button
      className="sb-quiet sb-dashboard-link"
      type="button"
      onClick={() =>
        navigate(drilldown(scope, board, "events", undefined, "events-desc"))
      }
    >
      All issues by frequency <Glyph name="next" size={16} />
    </button>
  );
  const activity = (
    <button
      className="sb-quiet sb-dashboard-link"
      type="button"
      onClick={() => navigate(drilldown(scope, board, "events"))}
    >
      Activity <Glyph name="next" size={16} />
    </button>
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
            <Environment name={bucket.environment} />
          </h3>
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
                <span>
                  <b>{bucket[metric]}</b> {label}
                </span>
                <Glyph name="next" size={14} />
              </button>
            ))}
          </div>
        </section>
      ))}
    </div>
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
              <span className="sb-project-numbers">{ingestText(state)}</span>
            )}
          </span>
          <Glyph name="down" size={17} />
        </summary>
        {renderEnvironments(rows)}
      </details>
    );
  };
  const dailyMetrics = metrics.filter(([metric]) => metric !== "open");

  return (
    <section {...interaction} className="sb-dashboard">
      <div className="sb-section-heading">
        <h1>Dashboard</h1>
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
      {singleIngestState && (
        <p role="status">{ingestText(singleIngestState)}</p>
      )}
      <div className="sb-overview">
        <button
          className="sb-open-total"
          type="button"
          onClick={() => navigate(drilldown(scope, board, "open"))}
        >
          <span>
            <b>{total.open}</b>{" "}
            {total.open === 1 ? "open issue" : "open issues"}
          </span>{" "}
          <span className="sb-open-scope">All time</span>
          <Glyph name="next" size={14} />
        </button>
        <div className="sb-daily">
          <div className="sb-period">Last 24 hours</div>
          <div className="sb-totals" role="group" aria-label="Last 24 hours">
            {dailyMetrics.map(([metric, label]) => (
              <button
                type="button"
                key={metric}
                aria-label={
                  metric === "events" && total.events === 1
                    ? "1 event"
                    : undefined
                }
                onClick={() => navigate(drilldown(scope, board, metric))}
              >
                <span>
                  <b>{total[metric]}</b> {label}
                </span>
                <Glyph name="next" size={14} />
              </button>
            ))}
          </div>
        </div>
      </div>
      <section aria-label={priorityHeading}>
        <h2>{priorityHeading}</h2>
        {!!priority?.length && (
          <>
            {(priority.length > 2 ||
              total.created + total.regressed > priority.length) && (
              <p className="sb-subtle">
                Up to 5 open issues · production first
              </p>
            )}
            <RankedIssues {...common} items={priority} />
          </>
        )}
        {total.created + total.regressed === 0 && (
          <p className="sb-subtle">No new or reopened issues still open.</p>
        )}
        {(priority === null || frequent === null) && (
          <p className="sb-subtle">Ranking unavailable on this server.</p>
        )}
      </section>
      {!single && (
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
      )}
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
          <span className="sb-bars" aria-hidden="true">
            <span className="sb-peak">{max}</span>
            {board.bins.map((n, i) => (
              <i
                key={i}
                style={{ height: (n ? Math.max(6, (n / max) * 100) : 0) + "%" }}
              />
            ))}
          </span>
          <span className="sb-trend-heading">
            <time dateTime={board.from}>{utcText(board.from).slice(5)}</time>{" "}
            <time dateTime={board.asOf}>{utcText(board.asOf).slice(5)}</time>
          </span>
        </button>
        <details className="sb-exact-times">
          <summary>
            Exact times (UTC) <Glyph name="down" size={16} />
          </summary>
          <p>
            Dashboard as of{" "}
            <time dateTime={board.asOf}>{utcText(board.asOf)}</time>
          </p>
          {exactReceipts.length > 0 && (
            <>
              <h3>Last received by displayed issue</h3>
              {exactReceipts.map((issue) => (
                <button
                  key={issueGroupKey(issue)}
                  type="button"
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
                        chosen.find((project) => project.slug === issue.project)
                          ?.name ?? issue.project
                      }
                      compact
                    />
                  )}
                  <Glyph name="next" size={16} />
                </button>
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
            <b>New and Reopened</b> cover issues that opened or reopened during
            the last 24 hours and are still open.
          </p>
          <p>
            <b>Events</b> include occurrences from resolved issues. Zero events
            does not establish service health.
          </p>
          <p>
            <b>Previous 24h</b> immediately precedes the displayed window.
          </p>
        </details>
      </section>
      {single && (
        <section aria-label="Environments">
          <details className="sb-environments">
            <summary>
              Environments <Glyph name="down" size={16} />
            </summary>
            {renderEnvironments(board.rows)}
          </details>
        </section>
      )}
      {frequent?.length ? (
        <section aria-label={frequentHeading}>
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
        <section aria-label={recentHeading}>
          <div className="sb-section-heading">
            <h2>{recentHeading}</h2>
            {activity}
          </div>
          <RankedIssues {...common} items={recent} />
        </section>
      ) : (
        activity
      )}
    </section>
  );
}
