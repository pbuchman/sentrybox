import { SavedViews } from "../components/saved-views.js";
import { operatorParams, dateProblem, viewParams } from "../issue-query.js";
import { usePreferences } from "../preferences.js";
import {
  resolveScope,
  canAct,
  scopeIncludes,
  scopeLabel,
  scopeParams,
  storedScope,
  withAvailability,
} from "../project-scope.js";
import {
  useCallback,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
} from "react";
import type {
  Facets,
  IssueListItem,
  IssueMutation,
  OperatorApi,
  SystemStatus,
} from "../api/client.js";
import { runIssueBatch } from "../batch-issues.js";
import type { BatchGate } from "../use-batch-gate.js";
import { ConfirmDeleteDialog } from "../components/confirm-delete-dialog.js";
import {
  IssueBatchFeedback,
  type IssueBatchFeedbackState,
} from "../components/issue-batch-feedback.js";
import { IssueSelectionToolbar } from "../components/issue-selection-toolbar.js";
import { AppShell } from "../components/app-shell.js";
import { FilterBar } from "../components/filter-bar.js";
import { Icon } from "../components/icons.js";
import { IssueRow } from "../components/issue-row.js";
import { useMedia } from "../components/use-media.js";
import { issueSort, type IssueSort } from "../issue-sort.js";
import type { ProjectEntry } from "../api/project-contract.js";
import type { ProjectNavigation } from "../use-project-catalogue.js";

interface IssueListProps {
  readonly api: OperatorApi;
  readonly projectNavigation: ProjectNavigation;
  readonly batchGate: BatchGate;
  readonly readOnly: boolean;
  readonly headingRef: (heading: HTMLHeadingElement | null) => void;
  readonly onNavigate: (path: string) => void;
}

interface ListState {
  readonly asOf?: string;
  readonly bounds?: { from: string | null; to: string | null };
  readonly items: readonly IssueListItem[];
  readonly facets: Facets;
  readonly nextCursor: string | null;
}

const EMPTY_FACETS: Facets = {
  project: [],
  release: [],
  environment: [],
  service: [],
  level: [],
  status: [],
};

export function IssueList({
  api,
  projectNavigation,
  batchGate,
  readOnly: preview,
  headingRef,
  onNavigate,
}: IssueListProps) {
  const mobile = useMedia("(max-width: 760px)");
  const [filters, setFilters] = useState(defaultFilters);
  const [editing, setEditing] = useState(false);
  const [system, setSystem] = useState<SystemStatus | null>(null);
  const [state, setState] = useState<ListState | null>(null);
  const [error, setError] = useState(false);
  const [retry, setRetry] = useState(0);
  const [loadingMore, setLoadingMore] = useState(false);
  const [loadMoreError, setLoadMoreError] = useState(false);
  const [selected, setSelected] = useState<ReadonlySet<number>>(
    () => new Set(),
  );
  const [unknown, setUnknown] = useState<ReadonlySet<number>>(() => new Set());
  const [confirmIds, setConfirmIds] = useState<readonly number[] | null>(null);
  const [progress, setProgress] = useState<{
    action: IssueMutation;
    completed: number;
    total: number;
  } | null>(null);
  const [feedback, setFeedback] = useState<IssueBatchFeedbackState | null>(
    null,
  );
  const [refreshing, setRefreshing] = useState(false);
  const [refreshFailed, setRefreshFailed] = useState(false);
  const [scopeNeedsRefresh, setScopeNeedsRefresh] = useState(false);
  const seenAbandonedDrains = useRef(batchGate.abandonedDrains);
  const summaryRef = useRef<HTMLDivElement>(null);
  const mainRef = useRef<HTMLElement>(null);
  const focusRequest = useRef<"delete" | "feedback" | number | null>(null);
  const previousExtent = useRef(0);
  const visibleExtent = useRef(0);
  const { invalidate: cancelBatch } = batchGate;
  const requestScope = useRef<symbol | null>(null);

  const projects = projectNavigation.items;
  const { prefs } = usePreferences();
  const context = withAvailability(
    resolveScope(filters, projects, storedScope(prefs.lastScope)),
    projectNavigation.unavailable,
  );
  const activeProjectSlug =
    context.scope?.kind === "single" ? context.scope.slug : null;
  const hasActiveProject =
    context.scope !== null && filters.size > 0 && dateProblem(filters) === null;
  const multi =
    (context.scope !== null && context.scope.kind !== "single") ||
    filters.has("window") ||
    filters.has("issueId");
  const readOnly =
    !context.owner || !canAct(context, context.owner, !editing, preview);
  const authorization = context.owner?.id;
  const query = useMemo(() => {
    const params = new URLSearchParams(filters);
    if (activeProjectSlug !== null) params.set("project", activeProjectSlug);
    return params;
  }, [activeProjectSlug, filters]);
  useLayoutEffect(() => {
    setSelected(new Set());
    setConfirmIds(null);
    setProgress(null);
    setFeedback(null);
    cancelBatch();
  }, [authorization, cancelBatch, readOnly]);
  useLayoutEffect(
    () => () => {
      requestScope.current = null;
      cancelBatch();
    },
    [cancelBatch],
  );

  useLayoutEffect(() => {
    const target = focusRequest.current;
    if (target === null || confirmIds !== null || progress !== null) return;
    if (typeof target === "number" && refreshing) {
      summaryRef.current?.focus();
      return;
    }
    focusRequest.current = null;
    const element =
      target === "feedback"
        ? summaryRef.current
        : mainRef.current?.querySelector<HTMLElement>(
            target === "delete"
              ? "[data-issue-delete]"
              : `[data-issue-checkbox="${String(target)}"]`,
          );
    (element ?? summaryRef.current)?.focus();
  }, [confirmIds, progress, feedback, refreshing]);

  useEffect(() => {
    let active = true;
    void api
      .getSystemStatus()
      .then((value) => {
        if (active) setSystem(value);
      })
      .catch(() => undefined);
    return () => {
      active = false;
    };
  }, [api]);

  const applyFilters = useCallback(
    (next: URLSearchParams): void => {
      requestScope.current = null;
      cancelBatch();
      previousExtent.current = 0;
      focusRequest.current = null;
      setSelected(new Set());
      setUnknown(new Set());
      setConfirmIds(null);
      setProgress(null);
      setFeedback(null);
      setRefreshing(false);
      setRefreshFailed(false);
      setScopeNeedsRefresh(false);
      updateQuery(next);
      setState(null);
      setError(false);
      setLoadingMore(false);
      setLoadMoreError(false);
      setFilters(new URLSearchParams(next));
    },
    [cancelBatch],
  );

  const auto =
    context.scope && filters.size === 0
      ? scopeParams(context.scope).toString()
      : null;
  useLayoutEffect(() => {
    if (!auto) return;
    const next = new URLSearchParams(auto);
    next.set("status", "unresolved");
    applyFilters(next);
  }, [auto, applyFilters]);
  const clearFilters = () => {
    const next = new URLSearchParams();
    for (const [key, value] of filters)
      if (key === "scope" || key === "project") next.append(key, value);
    next.set("status", "unresolved");
    applyFilters(next);
  };
  const loadMore = async (): Promise<void> => {
    const scope = requestScope.current;
    if (
      scope === null ||
      loadingMore ||
      batchGate.busy ||
      refreshing ||
      refreshFailed ||
      state === null ||
      state.nextCursor === null
    )
      return;
    setLoadingMore(true);
    setLoadMoreError(false);
    const next = multi ? operatorParams(query) : apiFiltersFor(query);
    next.set("cursor", state.nextCursor);
    try {
      if (state.asOf) next.set("asOf", state.asOf);
      const page = multi
        ? await api.operatorIssues(next, new AbortController().signal)
        : await api.listIssues(next);
      if (requestScope.current !== scope) return;
      setState((current) => {
        if (current === null) return null;
        return {
          ...current,
          items: [...current.items, ...page.items],
          nextCursor: page.nextCursor,
        };
      });
    } catch {
      if (requestScope.current === scope) setLoadMoreError(true);
    } finally {
      if (requestScope.current === scope) setLoadingMore(false);
    }
  };

  const visible = [
    ...new Map(
      (state?.items ?? [])
        .filter((item) => scopeIncludes(context, item.project))
        .map((item) => [item.id, item]),
    ).values(),
  ];
  useLayoutEffect(() => {
    visibleExtent.current = visible.length;
  }, [visible.length]);
  const eligible = visible.filter((item) => !unknown.has(item.id));
  const targets = eligible.filter((item) => selected.has(item.id));
  const resolvable = targets.filter(
    (item) => item.status === "unresolved",
  ).length;
  const abandonedDrain =
    seenAbandonedDrains.current !== batchGate.abandonedDrains;
  const interactionDisabled =
    batchGate.busy || refreshing || scopeNeedsRefresh || abandonedDrain;
  const cancelConfirmation = useCallback(() => {
    focusRequest.current = "delete";
    setConfirmIds(null);
  }, []);

  const refreshResults = useCallback(async (): Promise<void> => {
    const generation = Symbol();
    requestScope.current = generation;
    setLoadingMore(false);
    setLoadMoreError(false);
    setRefreshing(true);
    setRefreshFailed(false);
    setError(false);
    const isCurrent = () => requestScope.current === generation;
    try {
      const sort = issueSort(query.get("sort"));
      const [page, facets] = await Promise.all([
        listForSort(
          api,
          apiFiltersFor(query),
          sort,
          isCurrent,
          previousExtent.current,
        ),
        api.getFacets(facetCatalogScope(query)),
      ]);
      if (!isCurrent()) return;
      const items = uniqueProjectRows(
        sortIssues(page.items, sort),
        activeProjectSlug,
      );
      const currentIds = new Set(items.map((item) => item.id));
      setSelected(
        (current) => new Set([...current].filter((id) => currentIds.has(id))),
      );
      setUnknown(new Set());
      setScopeNeedsRefresh(false);
      setError(false);
      setState({ items, facets, nextCursor: page.nextCursor });
    } catch {
      if (isCurrent()) setRefreshFailed(true);
    } finally {
      if (isCurrent()) setRefreshing(false);
    }
  }, [activeProjectSlug, api, query]);

  useEffect(() => {
    const mustRevalidate =
      seenAbandonedDrains.current !== batchGate.abandonedDrains;
    seenAbandonedDrains.current = batchGate.abandonedDrains;
    if (!hasActiveProject) {
      setState(null);
      return;
    }
    if (mustRevalidate && !multi) {
      // The new route may have read before the previous route's writes settled.
      // Let this effect own the new generation, including when its catalog
      // becomes available in the very same commit as the abandoned drain.
      setScopeNeedsRefresh(true);
      previousExtent.current = visibleExtent.current;
      void refreshResults();
      const scope = requestScope.current;
      return () => {
        if (requestScope.current === scope) requestScope.current = null;
      };
    }
    const scope = Symbol();
    requestScope.current = scope;
    const isCurrent = () => requestScope.current === scope;
    setError(false);
    setRefreshing(false);
    setRefreshFailed(false);
    setState(null);
    const sort = issueSort(query.get("sort"));
    const apiFilters = multi ? operatorParams(query) : apiFiltersFor(query);
    if (multi) {
      const controller = new AbortController();
      void api
        .operatorIssues(apiFilters, controller.signal)
        .then((page) => {
          if (!isCurrent()) return;
          setState({
            items: page.items,
            facets: page.facets ?? EMPTY_FACETS,
            nextCursor: page.nextCursor,
            asOf: page.asOf,
            bounds: { from: page.from, to: page.to },
          });
        })
        .catch(() => {
          if (isCurrent()) setError(true);
        });
      return () => {
        if (isCurrent()) requestScope.current = null;
        controller.abort();
      };
    }
    const facetsRequest = api.getFacets(facetCatalogScope(query));
    void Promise.all([
      listForSort(api, apiFilters, sort, isCurrent),
      facetsRequest,
    ])
      .then(([page, facets]) => {
        if (!isCurrent()) return;
        setScopeNeedsRefresh(false);
        setState({
          items: sortIssues(page.items, sort),
          facets,
          nextCursor: page.nextCursor,
        });
      })
      .catch(() => {
        if (isCurrent()) setError(true);
      });
    return () => {
      if (isCurrent()) requestScope.current = null;
    };
  }, [
    activeProjectSlug,
    api,
    batchGate.abandonedDrains,
    hasActiveProject,
    multi,
    query,
    refreshResults,
    retry,
  ]);

  const startBatch = async (action: IssueMutation): Promise<void> => {
    if (readOnly || interactionDisabled || targets.length === 0) return;
    // Recheck the rendered scope and the exact dialog snapshot before touching the API.
    if (
      action === "delete" &&
      (confirmIds?.length !== targets.length ||
        targets.some((item) => !confirmIds.includes(item.id)))
    )
      return;
    if (action === "resolve" && resolvable === 0) return;
    const lease = batchGate.acquire();
    if (lease === null) return;
    previousExtent.current = visible.length;
    requestScope.current = null; // Includes older same-scope Load more calls.
    setLoadingMore(false);
    setLoadMoreError(false);
    setFeedback(null);
    setRefreshFailed(false);
    setProgress({ action, completed: 0, total: targets.length });
    try {
      const outcomes = await runIssueBatch(
        api,
        action,
        targets,
        lease.isCurrent,
        (completed) => {
          if (lease.isCurrent())
            setProgress({ action, completed, total: targets.length });
        },
      );
      if (!lease.isCurrent()) return;
      const hidden = new Set(
        outcomes
          .filter(
            ({ result }) =>
              result === "missing" ||
              (result === "confirmed" &&
                (action === "delete" ||
                  filters.get("status") === "unresolved")),
          )
          .map(({ target }) => target.id),
      );
      const resolved = new Set(
        outcomes
          .filter(
            ({ result }) => action === "resolve" && result === "confirmed",
          )
          .map(({ target }) => target.id),
      );
      const rejected = outcomes.filter(({ result }) => result === "rejected");
      setUnknown(
        (current) =>
          new Set([
            ...current,
            ...outcomes
              .filter(({ result }) => result === "unknown")
              .map(({ target }) => target.id),
          ]),
      );
      setSelected(new Set(rejected.map(({ target }) => target.id)));
      setState((current) =>
        current === null
          ? null
          : {
              ...current,
              items: current.items
                .filter((item) => !hidden.has(item.id))
                .map((item) =>
                  resolved.has(item.id)
                    ? { ...item, status: "resolved" }
                    : item,
                ),
            },
      );
      setFeedback({ action, outcomes });
      focusRequest.current = rejected[0]?.target.id ?? "feedback";
      setConfirmIds(null);
      setProgress(null);
      void refreshResults();
    } finally {
      lease.release();
    }
  };

  function selectionFor(item: IssueListItem) {
    return readOnly
      ? undefined
      : {
          checked: selected.has(item.id),
          disabled: interactionDisabled || unknown.has(item.id),
          onToggle() {
            if (
              interactionDisabled ||
              unknown.has(item.id) ||
              item.project.slug !== activeProjectSlug
            )
              return;
            setSelected((current) => {
              const next = new Set(current);
              if (next.has(item.id)) next.delete(item.id);
              else next.add(item.id);
              return next;
            });
          },
        };
  }

  const projectName = scopeLabel(context);
  const resultLabel = useMemo(() => {
    if (state === null) return "";
    return `${String(visible.length)} issue${visible.length === 1 ? "" : "s"}${state.nextCursor === null ? "" : "+"}`;
  }, [state, visible.length]);

  if (projects === null && !projectNavigation.unavailable) {
    return <LoadingScreen label="Loading projects…" />;
  }
  if (projects === null) {
    return (
      <ErrorScreen
        headingRef={headingRef}
        title="Projects could not be loaded"
        message="SentryBox could not reach the private project catalog."
        onRetry={projectNavigation.onRetry}
      />
    );
  }

  return (
    <AppShell navigation={projectNavigation} state={context} system={system}>
      <main ref={mainRef} id="main-content" className="issues-page">
        {context.reason ? (
          <div className="scope-note" role="status">
            {context.reason}{" "}
            {projectNavigation.unavailable ? (
              <button
                className="button"
                type="button"
                onClick={projectNavigation.onRetry}
              >
                Retry
              </button>
            ) : null}
          </div>
        ) : null}
        {!context.scope ? (
          <ProjectChooser
            headingRef={headingRef}
            projects={projects}
            onSelectProject={(slug) =>
              projectNavigation.apply({ kind: "single", slug })
            }
          />
        ) : (
          <>
            <header className="issues-heading">
              <p className="project-context">{projectName}</p>
              <h1 ref={headingRef} tabIndex={-1}>
                Issues
              </h1>
              <SavedViews
                applied={filters}
                open={(next) => onNavigate("/?" + next.toString())}
              />
            </header>
            <FilterBar
              projects={projects}
              bounds={state?.bounds}
              onEditing={setEditing}
              onSwitch={(slug, id) =>
                onNavigate(
                  "/?" +
                    new URLSearchParams({
                      project: slug,
                      status: "all",
                      issueId: id,
                    }).toString(),
                )
              }
              facets={state?.facets ?? EMPTY_FACETS}
              filters={filters}
              onApply={applyFilters}
              onClear={clearFilters}
            />
            <IssueBatchFeedback
              summaryRef={summaryRef}
              feedback={feedback}
              progress={
                progress === null
                  ? null
                  : `${progress.action === "resolve" ? "Resolving" : "Deleting"} issues: ${String(progress.completed)} of ${String(progress.total)} processed.`
              }
              refreshFailed={refreshFailed}
              onRefresh={() => void refreshResults()}
            />
            {batchGate.busy && progress === null ? (
              <p role="status">Waiting for the previous batch to finish.</p>
            ) : null}
            {confirmIds !== null && projectName !== null ? (
              <ConfirmDeleteDialog
                eventCount={0}
                batch={{ count: confirmIds.length, project: projectName }}
                pending={progress !== null}
                onCancel={cancelConfirmation}
                onConfirm={() => void startBatch("delete")}
              />
            ) : null}
            {state === null &&
            !error &&
            !refreshFailed &&
            !dateProblem(filters) ? (
              <IssueSkeleton
                label={
                  filters.has("sort")
                    ? "Loading and sorting this project…"
                    : "Loading current issues…"
                }
              />
            ) : null}
            {error ? (
              <ErrorPanel
                title="Issues could not be loaded"
                message="Check the private deployment connection and try again."
                onRetry={() => setRetry((value) => value + 1)}
              />
            ) : null}
            {state !== null && visible.length === 0 ? (
              <div className="empty-state">
                <h2>No issues match these filters</h2>
                <p>
                  Clear the current filters to return to open issues in this
                  project.
                </p>
                <button
                  className="button button-primary"
                  type="button"
                  onClick={clearFilters}
                >
                  Clear filters
                </button>
              </div>
            ) : null}
            {state !== null && visible.length > 0 ? (
              <section className="issue-results" aria-labelledby="result-count">
                <p id="result-count" className="result-count">
                  {resultLabel}
                </p>
                {!readOnly ? (
                  <IssueSelectionToolbar
                    displayed={eligible.length}
                    selected={targets.length}
                    resolvable={resolvable}
                    disabled={interactionDisabled}
                    onToggleAll={() =>
                      setSelected(
                        targets.length === eligible.length
                          ? new Set()
                          : new Set(eligible.map((item) => item.id)),
                      )
                    }
                    onClear={() => setSelected(new Set())}
                    onResolve={() => void startBatch("resolve")}
                    onDelete={() =>
                      setConfirmIds(targets.map((item) => item.id))
                    }
                  />
                ) : null}
                {!mobile ? (
                  <table
                    aria-label="Issues"
                    className={readOnly ? undefined : "issues-selectable-table"}
                  >
                    <thead>
                      <tr>
                        {readOnly ? null : (
                          <th className="issue-selection-cell">
                            <span className="sr-only">Select</span>
                          </th>
                        )}
                        <th className="severity-cell">
                          <span className="sr-only">Severity</span>
                        </th>
                        <th>Issue</th>
                        <th>Events</th>
                        <th>Last activity</th>
                        <th className="row-action-cell">
                          <span className="sr-only">Open</span>
                        </th>
                      </tr>
                    </thead>
                    <tbody>
                      {visible.map((issue) => (
                        <IssueRow
                          key={issue.id}
                          issue={issue}
                          filters={filters}
                          selection={selectionFor(issue)}
                          variant="table"
                          onNavigate={onNavigate}
                        />
                      ))}
                    </tbody>
                  </table>
                ) : (
                  <div className="issue-card-list" aria-label="Issues">
                    {visible.map((issue) => (
                      <IssueRow
                        key={issue.id}
                        issue={issue}
                        filters={filters}
                        selection={selectionFor(issue)}
                        variant="card"
                        onNavigate={onNavigate}
                      />
                    ))}
                  </div>
                )}
              </section>
            ) : null}
            {loadMoreError ? (
              <div className="pagination-error" role="alert">
                <p>
                  More issues could not be loaded. Current results remain
                  available.
                </p>
                <button
                  className="button"
                  type="button"
                  onClick={() => void loadMore()}
                >
                  Try again
                </button>
              </div>
            ) : state?.nextCursor === null ||
              state?.nextCursor === undefined ? null : (
              <div className="pagination">
                <button
                  className="button"
                  type="button"
                  disabled={loadingMore || interactionDisabled || refreshFailed}
                  onClick={() => void loadMore()}
                >
                  {loadingMore ? "Loading…" : "Load more"}
                </button>
              </div>
            )}
          </>
        )}
      </main>
    </AppShell>
  );
}

function ProjectChooser({
  headingRef,
  projects,
  onSelectProject,
}: {
  readonly headingRef: IssueListProps["headingRef"];
  readonly projects: readonly ProjectEntry[];
  readonly onSelectProject: (slug: string) => void;
}) {
  return (
    <section className="project-chooser">
      <Icon name="box" size={42} />
      <h1 ref={headingRef} tabIndex={-1}>
        Choose a project
      </h1>
      <p>
        Select one project to work on issues, or choose several to compare them.
      </p>
      {projects.length === 0 ? (
        <div className="empty-state">
          <h2>No projects yet</h2>
          <p>Projects appear here as soon as they are created.</p>
        </div>
      ) : (
        <div className="project-choice-list">
          {projects.map((project) => (
            <button
              key={project.id}
              type="button"
              onClick={() => onSelectProject(project.slug)}
            >
              <span className="project-avatar" aria-hidden="true">
                {project.name.slice(0, 1).toUpperCase()}
              </span>
              <span>
                {project.name}
                {project.enabled ? "" : " (disabled)"}
              </span>
            </button>
          ))}
        </div>
      )}
    </section>
  );
}

function IssueSkeleton({ label }: { readonly label: string }) {
  return (
    <div className="issue-skeleton" role="status" aria-live="polite">
      <span>{label}</span>
      {[1, 2, 3, 4].map((row) => (
        <span key={row} className="skeleton-row" aria-hidden="true" />
      ))}
    </div>
  );
}

function LoadingScreen({ label }: { readonly label: string }) {
  return (
    <main id="main-content" className="standalone-state" role="status">
      <Icon name="box" size={38} />
      <p>{label}</p>
    </main>
  );
}

function ErrorScreen({
  headingRef,
  title,
  message,
  onRetry,
}: {
  readonly headingRef: IssueListProps["headingRef"];
  readonly title: string;
  readonly message: string;
  readonly onRetry: () => void;
}) {
  return (
    <main id="main-content" className="standalone-state" role="alert">
      <h1 ref={headingRef} tabIndex={-1}>
        {title}
      </h1>
      <p>{message}</p>
      <button className="button button-primary" type="button" onClick={onRetry}>
        Try again
      </button>
    </main>
  );
}

function ErrorPanel({
  title,
  message,
  onRetry,
}: {
  readonly title: string;
  readonly message: string;
  readonly onRetry: () => void;
}) {
  return (
    <div className="empty-state state-error" role="alert">
      <h2>{title}</h2>
      <p>{message}</p>
      <button className="button button-primary" type="button" onClick={onRetry}>
        Try again
      </button>
    </div>
  );
}

async function listForSort(
  api: OperatorApi,
  filters: URLSearchParams,
  sort: IssueSort,
  isCurrent: () => boolean,
  previousExtent = 0,
) {
  const first = await api.listIssues(filters);
  const project = filters.get("project");
  const countable = new Set<number>();
  const tally = (items: readonly IssueListItem[]) => {
    for (const item of items) {
      if (item.project.slug === project) countable.add(item.id);
    }
  };
  tally(first.items);
  if (
    first.nextCursor === null ||
    (sort === "last-desc" && countable.size >= previousExtent)
  )
    return first;
  const items = [...first.items];
  let cursor: string | null = first.nextCursor;
  const seen = new Set<string>();
  while (isCurrent() && cursor !== null && !seen.has(cursor)) {
    seen.add(cursor);
    const next = new URLSearchParams(filters);
    next.set("cursor", cursor);
    const page = await api.listIssues(next);
    items.push(...page.items);
    tally(page.items);
    cursor = page.nextCursor;
    if (sort === "last-desc" && countable.size >= previousExtent) break;
  }
  return {
    ...first,
    items,
    nextCursor:
      sort === "last-desc" && cursor !== null && !seen.has(cursor)
        ? cursor
        : null,
  };
}

function sortIssues(items: readonly IssueListItem[], sort: IssueSort) {
  if (sort === "last-desc") return items;
  const severity = { warn: 1, error: 2, fatal: 3 } as const;
  return items.toSorted((left, right) => {
    if (sort === "last-asc") return left.lastSeen.localeCompare(right.lastSeen);
    if (sort === "first-desc")
      return right.firstSeen.localeCompare(left.firstSeen);
    if (sort === "first-asc")
      return left.firstSeen.localeCompare(right.firstSeen);
    if (sort === "events-desc") return right.matchingCount - left.matchingCount;
    if (sort === "events-asc") return left.matchingCount - right.matchingCount;
    if (sort === "severity-desc") {
      return (
        severity[right.highestLevel] - severity[left.highestLevel] ||
        right.lastSeen.localeCompare(left.lastSeen)
      );
    }
    return 0;
  });
}

function defaultFilters(): URLSearchParams {
  const filters = viewParams(new URLSearchParams(window.location.search), true);
  if (filters.size === 0) return filters;
  if (!isIssueStatus(filters.get("status"))) {
    filters.set("status", "unresolved");
  }
  const sort = filters.get("sort");
  if (sort === "last-desc" || issueSort(sort) === "last-desc") {
    filters.delete("sort");
  }
  filters.delete("cursor");
  filters.delete("issue");
  filters.delete("event");
  updateQuery(filters);
  return filters;
}

function uniqueProjectRows(
  items: readonly IssueListItem[],
  slug: string | null,
): IssueListItem[] {
  return [
    ...new Map(
      items
        .filter((item) => item.project.slug === slug)
        .map((item) => [item.id, item]),
    ).values(),
  ];
}

function apiFiltersFor(filters: URLSearchParams): URLSearchParams {
  const next = new URLSearchParams(filters);
  if (!next.has("scope")) next.delete("sort");
  next.delete("cursor");
  if (next.get("status") === "all") next.delete("status");
  if (!next.has("scope") && issueSort(filters.get("sort")) !== "last-desc")
    next.set("limit", "100");
  return next;
}

function isIssueStatus(value: string | null): boolean {
  return value === "all" || value === "unresolved" || value === "resolved";
}

function facetCatalogScope(filters: URLSearchParams): URLSearchParams {
  const scope = new URLSearchParams();
  const project = filters.get("project");
  const status = filters.get("status");
  if (project !== null) scope.set("project", project);
  if (status !== null && status !== "all") scope.set("status", status);
  return scope;
}

function updateQuery(filters: URLSearchParams): void {
  const query = filters.toString();
  window.history.replaceState(
    {},
    "",
    `${window.location.pathname}${query.length === 0 ? "" : `?${query}`}`,
  );
}
