import { Environment } from "./environment.js";
import { Glyph } from "./glyph.js";
import { useCallback, useEffect } from "react";
import { archiveKey } from "../local-archive.js";
import type { IngestState, OperatorApi } from "../api/client.js";
import type { Dashboard, DashboardBucket } from "../api/dashboard.js";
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
): MobileRoute {
  const params = scopeParams(
    bucket ? { kind: "single", slug: bucket.project } : scope,
  );
  if (bucket) params.set("environment", bucket.environment);
  params.set("asOf", board.asOf);
  params.set("window", metric === "open" ? "all" : "24h");
  params.set("status", metric === "events" ? "all" : "unresolved");
  if (metric === "events") params.set("activity", "received");
  if (metric === "open") params.set("dashboardOpen", "1");
  if (metric === "created" || metric === "regressed")
    params.set("attention", metric);
  return { kind: "issues", params: params.toString() };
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
        <button
          type="button"
          className="sb-trend"
          onClick={() => navigate(drilldown(scope, board, "events"))}
        >
          <span>
            <b>{total.events}</b> events
          </span>
          <span
            className="sb-bars"
            role="img"
            aria-label={"Occurrences by hour: " + board.bins.join(", ")}
          >
            {board.bins.map((n, i) => (
              <i
                key={i}
                style={{ height: Math.max(n ? 8 : 3, (n / max) * 100) + "%" }}
              />
            ))}
          </span>
          <Glyph name="next" size={16} />
        </button>
      </div>
      <div className="sb-section-heading">
        <h2>Recent problems</h2>
        <button
          className="sb-quiet"
          type="button"
          onClick={() => navigate(drilldown(scope, board, "events"))}
        >
          Activity <Glyph name="next" size={16} />
        </button>
      </div>
      {board.recent.length === 0 ? (
        <p className="sb-subtle">No recent matching errors.</p>
      ) : (
        <ul className="sb-recent">
          {board.recent.map((issue) => (
            <li key={issue.id}>
              <button
                className="sb-quiet"
                type="button"
                onClick={() =>
                  navigate({
                    kind: "detail",
                    issueId: issue.id,
                    project: issue.project.slug,
                    eventId: issue.matchingEventId,
                  })
                }
              >
                <span className="sb-recent-meta">
                  <span>
                    {issue.project.name} ·{" "}
                    <Environment name={issue.source.environment} />
                  </span>
                  <time dateTime={issue.lastMatchingAt}>
                    {time(issue.lastMatchingAt)} UTC
                  </time>
                </span>
                <strong>{issue.source.title || issue.title}</strong>
                <span className="sb-recent-meta">
                  <span>
                    #{issue.id} ·{" "}
                    {issue.status === "resolved" ? "Resolved" : "Open"} ·{" "}
                    {issue.source.service}
                    {archive.includes(archiveKey(issue))
                      ? " · Hidden here"
                      : ""}
                  </span>
                  <b>{issue.matchingCount}×</b>
                </span>
              </button>
            </li>
          ))}
        </ul>
      )}
      <h2>Projects</h2>
      {chosen.map((project) => (
        <section className="sb-card sb-project-summary" key={project.id}>
          <h3>{project.name}</h3>
          {states.get(project.slug) === "waiting" ? (
            <p>Waiting for the first event</p>
          ) : states.get(project.slug) === "received" ? (
            <p>No matching errors received in this period</p>
          ) : states.get(project.slug) === "unknown" ? (
            <p>First-event status unknown</p>
          ) : null}
          {board.rows
            .filter((row) => row.project === project.slug)
            .map((bucket) => (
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
        </section>
      ))}
      <details>
        <summary>About these numbers</summary>
        <p>
          Open counts unresolved groups across all time. New and returned groups
          are still open. Events include resolved groups. No events does not
          prove a service is healthy.
        </p>
        <p>Through {board.asOf.replace("T", " ").slice(0, 16)} UTC</p>
      </details>
    </section>
  );
}
