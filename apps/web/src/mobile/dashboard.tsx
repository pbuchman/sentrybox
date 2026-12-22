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
  return (
    <section {...interaction}>
      <div className="sb-section-heading">
        <div>
          <p className="sb-kicker">Operator overview</p>
          <h1>Dashboard</h1>
        </div>
        <button
          type="button"
          className="sb-quiet"
          disabled={result.busy}
          onClick={() => void result.refresh()}
        >
          Refresh
        </button>
      </div>
      {result.failed && (
        <p role="alert">
          Connection unavailable. Showing data from {board.asOf}.
        </p>
      )}
      <p className="sb-subtle">
        Last 24 hours · through {board.asOf.replace("T", " ").slice(0, 16)} UTC
      </p>
      {!health ? (
        <p role="status">Ingest status unknown.</p>
      ) : !health.ingest.accepting ? (
        <p role="alert">SentryBox is not accepting new events.</p>
      ) : (
        <p className="sb-subtle">
          SentryBox is accepting events. No events does not prove a service is
          healthy.
        </p>
      )}
      <div className="sb-metrics" aria-label="Scope totals">
        {metrics.map(([metric, label]) => (
          <button
            type="button"
            key={metric}
            onClick={() => navigate(drilldown(scope, board, metric))}
          >
            <b>{total[metric]}</b>
            <span>{label}</span>
          </button>
        ))}
      </div>
      <section className="sb-card">
        <h2>Received activity</h2>
        <p className="sb-subtle">
          All accepted occurrences, including resolved groups.
        </p>
        <div
          className="sb-bars"
          role="img"
          aria-label={"Occurrences by hour: " + board.bins.join(", ")}
        >
          {board.bins.map((n, i) => (
            <i
              key={i}
              style={{ height: Math.max(n ? 5 : 2, (n / max) * 100) + "%" }}
            />
          ))}
        </div>
      </section>
      <h2>Projects and environments</h2>
      {chosen.map((project) => (
        <section className="sb-card" key={project.id}>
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
                <h4>{bucket.environment}</h4>
                <div className="sb-metrics sb-metrics-small">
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
                      <span>{label}</span>
                    </button>
                  ))}
                </div>
              </section>
            ))}
        </section>
      ))}
      <h2>Recent problems</h2>
      {board.recent.length === 0 ? (
        <p>No recent matching errors.</p>
      ) : (
        <ul className="sb-issue-list">
          {board.recent.map((issue) => (
            <li key={issue.id}>
              <button
                type="button"
                className="sb-quiet"
                onClick={() =>
                  navigate({
                    kind: "detail",
                    issueId: issue.id,
                    project: issue.project.slug,
                    eventId: issue.matchingEventId,
                  })
                }
              >
                <strong>{issue.source.title || issue.title}</strong>
                <small>
                  {issue.project.slug} · {issue.source.environment} ·{" "}
                  {issue.matchingCount} received
                  {archive.includes(archiveKey(issue)) ? " · Hidden here" : ""}
                </small>
              </button>
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}
