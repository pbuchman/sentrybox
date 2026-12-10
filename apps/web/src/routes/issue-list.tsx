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

interface IssueListProps {
  readonly api: OperatorApi;
  readonly batchGate: BatchGate;
  readonly readOnly: boolean;
  readonly headingRef: (heading: HTMLHeadingElement | null) => void;
  readonly onNavigate: (path: string) => void;
}

interface CatalogState {
  readonly projects: Facets["project"];
  readonly system: SystemStatus | null;
}

interface ListState {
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
  batchGate,
  readOnly,
  headingRef,
  onNavigate,
}: IssueListProps) {
  const mobile = useMedia("(max-width: 760px)");
  const [filters, setFilters] = useState(defaultFilters);
  const [catalog, setCatalog] = useState<CatalogState | null>(null);
  const [catalogError, setCatalogError] = useState(false);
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
  const activeProjectSlug = filters.get("project");
  const activeProject = catalog?.projects.find(
    (project) => project.queryValue === activeProjectSlug,
  );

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
    setCatalogError(false);
    void Promise.allSettled([
      api.getFacets(new URLSearchParams()),
      api.getSystemStatus(),
    ]).then(([facetsResult, systemResult]) => {
      if (!active) return;
      if (facetsResult.status === "rejected") {
        setCatalogError(true);
        return;
      }
      setCatalog({
        projects: facetsResult.value.project,
        system: systemResult.status === "fulfilled" ? systemResult.value : null,
      });
    });
    return () => {
      active = false;
    };
  }, [api, retry]);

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
      canonicalizeProject(next);
      updateQuery(next);
      setState(null);
      setError(false);
      setLoadingMore(false);
      setLoadMoreError(false);
      setFilters(new URLSearchParams(next));
    },
    [cancelBatch],
  );

  const selectProject = useCallback(
    (slug: string): void => {
      const next = new URLSearchParams();
      next.set("project", slug);
      next.set("status", "unresolved");
      applyFilters(next);
    },
    [applyFilters],
  );

  useEffect(() => {
    if (
      catalog?.projects.length === 1 &&
      activeProjectSlug === null &&
      catalog.projects[0] !== undefined
    ) {
      selectProject(catalog.projects[0].queryValue);
    }
  }, [activeProjectSlug, catalog, selectProject]);

  const clearFilters = useCallback((): void => {
    if (activeProjectSlug === null) return;
    const next = new URLSearchParams([
      ["project", activeProjectSlug],
      ["status", "unresolved"],
    ]);
    applyFilters(next);
  }, [activeProjectSlug, applyFilters]);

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
    const next = apiFiltersFor(filters);
    next.set("cursor", state.nextCursor);
    try {
      const page = await api.listIssues(next);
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

  const visible = uniqueProjectRows(state?.items ?? [], activeProjectSlug);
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
      const sort = issueSort(filters.get("sort"));
      const [page, facets] = await Promise.all([
        listForSort(
          api,
          apiFiltersFor(filters),
          sort,
          isCurrent,
          previousExtent.current,
        ),
        api.getFacets(facetCatalogScope(filters)),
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
  }, [activeProjectSlug, api, filters]);

  useEffect(() => {
    const mustRevalidate =
      seenAbandonedDrains.current !== batchGate.abandonedDrains;
    seenAbandonedDrains.current = batchGate.abandonedDrains;
    if (activeProjectSlug === null || catalog === null) {
      setState(null);
      return;
    }
    if (mustRevalidate) {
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
    const sort = issueSort(filters.get("sort"));
    const apiFilters = apiFiltersFor(filters);
    const facetsRequest = api.getFacets(facetCatalogScope(filters));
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
    catalog,
    filters,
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

  const projectName = activeProject?.label ?? activeProject?.value ?? null;
  const resultLabel = useMemo(() => {
    if (state === null) return "";
    return `${String(visible.length)} issue${visible.length === 1 ? "" : "s"}${state.nextCursor === null ? "" : "+"}`;
  }, [state, visible.length]);

  if (catalog === null && !catalogError) {
    return <LoadingScreen label="Loading projects…" />;
  }
  if (catalogError || catalog === null) {
    return (
      <ErrorScreen
        headingRef={headingRef}
        title="Projects could not be loaded"
        message="SentryBox could not reach the private project catalog."
        onRetry={() => setRetry((value) => value + 1)}
      />
    );
  }

  return (
    <AppShell
      projects={catalog.projects}
      activeProjectSlug={activeProjectSlug}
      system={catalog.system}
      onSelectProject={selectProject}
    >
      <main ref={mainRef} id="main-content" className="issues-page">
        {activeProject === undefined ? (
          <ProjectChooser
            headingRef={headingRef}
            projects={catalog.projects}
            onSelectProject={selectProject}
          />
        ) : (
          <>
            <header className="issues-heading">
              <p className="project-context">{projectName}</p>
              <h1 ref={headingRef} tabIndex={-1}>
                Issues
              </h1>
            </header>
            <FilterBar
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
            {state === null && !error && !refreshFailed ? (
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
  readonly projects: Facets["project"];
  readonly onSelectProject: (slug: string) => void;
}) {
  return (
    <section className="project-chooser">
      <Icon name="box" size={42} />
      <h1 ref={headingRef} tabIndex={-1}>
        Choose a project
      </h1>
      <p>Issues, filters and releases are always scoped to one project.</p>
      {projects.length === 0 ? (
        <div className="empty-state">
          <h2>No project activity yet</h2>
          <p>Projects appear here after SentryBox retains their first event.</p>
        </div>
      ) : (
        <div className="project-choice-list">
          {projects.map((project) => (
            <button
              key={project.queryValue}
              type="button"
              onClick={() => onSelectProject(project.queryValue)}
            >
              <span className="project-avatar" aria-hidden="true">
                {(project.label ?? project.value ?? "P")
                  .slice(0, 1)
                  .toUpperCase()}
              </span>
              <span>{project.label ?? project.value ?? "Unknown"}</span>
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
  const filters = new URLSearchParams(window.location.search);
  canonicalizeProject(filters);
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

function canonicalizeProject(filters: URLSearchParams): void {
  const project = filters.get("project");
  if (project !== null) filters.set("project", project);
}

function apiFiltersFor(filters: URLSearchParams): URLSearchParams {
  const next = new URLSearchParams(filters);
  canonicalizeProject(next);
  next.delete("sort");
  next.delete("cursor");
  if (next.get("status") === "all") next.delete("status");
  if (issueSort(filters.get("sort")) !== "last-desc") next.set("limit", "100");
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
