import { returnToIssueList } from "../return-point.js";
import {
  canAct,
  scopeIncludes,
  withAvailability,
  resolveScope,
} from "../project-scope.js";
import {
  useCallback,
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
} from "react";
import type {
  EventDetail,
  EventSummary,
  IssueDetail as IssueDetailModel,
  OperatorApi,
  SystemStatus,
  WebhookDelivery,
} from "../api/client.js";
import { AppShell } from "../components/app-shell.js";
import { ConfirmDeleteDialog } from "../components/confirm-delete-dialog.js";
import { DownloadLink } from "../components/download-link.js";
import { EventDetails } from "../components/event-details.js";
import { Icon } from "../components/icons.js";
import { TimeValue } from "../components/time-value.js";
import type { ProjectNavigation } from "../use-project-catalogue.js";

interface IssueDetailProps {
  readonly api: OperatorApi;
  readonly projectNavigation: ProjectNavigation;
  readonly issueId: number;
  readonly requestedEventId: string | undefined;
  readonly returnPath: string | undefined;
  readonly headingRef: (heading: HTMLHeadingElement | null) => void;
  readonly onNavigate: (path: string, returnTo?: string) => void;
  readonly readOnly?: boolean;
}

interface DetailState {
  readonly issue: IssueDetailModel;
  readonly events: readonly EventSummary[];
  readonly event: EventDetail | null;
  readonly nextEventCursor: string | null;
  readonly requestedEventMissing: boolean;
  readonly system: SystemStatus | null;
}

export function IssueDetail({
  api,
  projectNavigation,
  issueId,
  requestedEventId,
  returnPath,
  headingRef,
  onNavigate,
  readOnly: preview = false,
}: IssueDetailProps) {
  const [state, setState] = useState<DetailState | null>(null);
  const [error, setError] = useState(false);
  const [retry, setRetry] = useState(0);
  const [feedback, setFeedback] = useState<string | null>(null);
  const [actionError, setActionError] = useState<string | null>(null);
  const [pendingAction, setPendingAction] = useState<string | null>(null);
  const [deleteOpen, setDeleteOpen] = useState(false);
  const deleteButton = useRef<HTMLButtonElement>(null);
  const wasDeleteOpen = useRef(false);
  const [retryingDelivery, setRetryingDelivery] = useState<number | null>(null);
  const [loadingMoreEvents, setLoadingMoreEvents] = useState(false);
  const [occurrenceError, setOccurrenceError] = useState(false);
  const selectionRequest = useRef(0);
  const params = new URLSearchParams(
    window.location.pathname === "/" ? window.location.search : "",
  );
  params.set("issue", String(issueId));
  const scope = withAvailability(
    resolveScope(params, projectNavigation.items, null),
    projectNavigation.unavailable,
  );
  const owner = state?.issue.project;
  const selected =
    owner &&
    scope.items?.find((p) => p.id === owner.id && p.slug === owner.slug);
  const explicit = params.has("scope") || params.has("project");
  const mismatch = Boolean(
    owner &&
    scope.items &&
    (!selected || (explicit && !scopeIncludes(scope, owner))),
  );
  const readOnly = !owner || !canAct(scope, owner, true, preview);
  useLayoutEffect(() => {
    if (readOnly) setDeleteOpen(false);
  }, [readOnly]);

  useLayoutEffect(() => {
    if (wasDeleteOpen.current && !deleteOpen) deleteButton.current?.focus();
    wasDeleteOpen.current = deleteOpen;
  }, [deleteOpen]);

  useEffect(() => {
    const controller = new AbortController();
    const { signal } = controller;
    selectionRequest.current += 1;
    setError(false);
    setState(null);
    void Promise.all([
      api.getIssue(issueId, signal),
      api.listIssueEvents(issueId, undefined, signal),
      safeRead(() => api.getSystemStatus()),
      requestedEventId === undefined
        ? null
        : api.getIssueEvent(issueId, requestedEventId, signal),
    ])
      .then(async ([issue, firstPage, system, requestedEvent]) => {
        if (signal.aborted) return;
        const latest = firstPage.items[0];
        const event =
          requestedEventId === undefined && latest !== undefined
            ? await api.getEvent(latest.rowId, signal)
            : requestedEvent;
        if (signal.aborted) return;
        const events =
          event !== null &&
          !firstPage.items.some((item) => item.rowId === event.id)
            ? [...firstPage.items, summaryFromDetail(event, issue.project.slug)]
            : firstPage.items;
        setState({
          issue,
          events,
          event,
          nextEventCursor: firstPage.nextCursor,
          requestedEventMissing:
            requestedEventId !== undefined && event === null,
          system,
        });
      })
      .catch(() => {
        if (!signal.aborted) setError(true);
      });
    return () => {
      controller.abort();
      selectionRequest.current += 1;
    };
  }, [api, issueId, requestedEventId, retry]);

  const mutateStatus = async (
    target: "resolved" | "unresolved",
  ): Promise<void> => {
    if (readOnly) return;
    setPendingAction(target);
    setActionError(null);
    setFeedback(null);
    try {
      const issue =
        target === "resolved"
          ? await api.resolveIssue(issueId)
          : await api.reopenIssue(issueId);
      setState((current) => (current === null ? null : { ...current, issue }));
      setFeedback(
        target === "resolved" ? "Issue resolved." : "Issue reopened.",
      );
    } catch (cause) {
      setActionError(
        cause instanceof Error
          ? cause.message
          : "The status could not be changed.",
      );
    } finally {
      setPendingAction(null);
    }
  };

  const selectEvent = async (rowId: number): Promise<void> => {
    const request = selectionRequest.current + 1;
    selectionRequest.current = request;
    setPendingAction(`event-${String(rowId)}`);
    setActionError(null);
    try {
      const event = await api.getEvent(rowId);
      if (selectionRequest.current !== request) return;
      setState((current) =>
        current === null
          ? null
          : { ...current, event, requestedEventMissing: false },
      );
      const query = new URLSearchParams(window.location.search);
      query.set("issue", String(issueId));
      query.set("event", event.eventId);
      window.history.replaceState(
        window.history.state,
        "",
        `/?${query.toString()}`,
      );
    } catch {
      if (selectionRequest.current === request)
        setActionError("Occurrence details could not be loaded. Try again.");
    } finally {
      if (selectionRequest.current === request) setPendingAction(null);
    }
  };

  const loadMoreEvents = async (): Promise<void> => {
    const cursor = state?.nextEventCursor;
    if (state === null || cursor === null) return;
    setLoadingMoreEvents(true);
    setOccurrenceError(false);
    try {
      const page = await api.listIssueEvents(issueId, cursor);
      setState((current) =>
        current === null
          ? null
          : {
              ...current,
              events: mergeOccurrences(current.events, page.items),
              nextEventCursor: page.nextCursor,
            },
      );
    } catch {
      setOccurrenceError(true);
    } finally {
      setLoadingMoreEvents(false);
    }
  };

  const retryDelivery = async (delivery: WebhookDelivery): Promise<void> => {
    if (readOnly) return;
    setRetryingDelivery(delivery.id);
    setActionError(null);
    try {
      const redrive = await api.retryDelivery(delivery.id);
      setState((current) =>
        current === null
          ? null
          : {
              ...current,
              issue: {
                ...current.issue,
                deliveries: current.issue.deliveries.map((item) =>
                  item.id === delivery.id
                    ? { ...item, redrives: [...item.redrives, redrive] }
                    : item,
                ),
              },
            },
      );
      setFeedback("Delivery retry queued.");
    } catch (cause) {
      setActionError(
        cause instanceof Error ? cause.message : "Delivery retry failed.",
      );
    } finally {
      setRetryingDelivery(null);
    }
  };

  const cancelDelete = useCallback((): void => {
    setDeleteOpen(false);
  }, []);

  const deleteIssue = async (): Promise<void> => {
    if (readOnly || state === null || pendingAction !== null) return;
    setPendingAction("delete");
    setActionError(null);
    try {
      await api.deleteIssue(issueId);
      onNavigate(issueListPath(state.issue.project.slug, returnPath));
    } catch (cause) {
      setDeleteOpen(false);
      setActionError(
        cause instanceof Error
          ? cause.message
          : "Delete failed. No data was removed.",
      );
    } finally {
      setPendingAction(null);
    }
  };

  if (state === null && !error)
    return <StandaloneState label="Loading issue evidence…" />;
  if (error) {
    return (
      <main id="main-content" className="standalone-state" role="alert">
        <Icon name="error" size={34} />
        <h1 ref={headingRef} tabIndex={-1}>
          Issue details could not be loaded
        </h1>
        <p>Check the private deployment connection and try again.</p>
        <button
          className="button button-primary"
          type="button"
          onClick={() => setRetry((value) => value + 1)}
        >
          Try again
        </button>
      </main>
    );
  }
  if (state === null) return null;
  if (!scope.items && !projectNavigation.unavailable)
    return (
      <main id="main-content" className="detail-page" aria-busy="true">
        Checking project…
      </main>
    );

  if (
    mismatch ||
    (!scope.items && explicit) ||
    state.events.some(
      (event) =>
        event.issueId !== issueId ||
        String(event.projectId) !== state.issue.project.id ||
        event.projectSlug !== state.issue.project.slug,
    ) ||
    state.issue.id !== issueId ||
    (state.event &&
      (state.event.issueId !== issueId ||
        String(state.event.projectId) !== state.issue.project.id))
  )
    return (
      <main id="main-content" className="detail-page">
        <h1 ref={headingRef} tabIndex={-1}>
          Issue outside this project selection
        </h1>
        <button
          type="button"
          className="button"
          onClick={() => returnToIssueList(() => onNavigate(returnPath ?? "/"))}
        >
          Back to issues
        </button>
      </main>
    );
  const listPath = issueListPath(state.issue.project.slug, returnPath);
  const navigateList = (): void =>
    returnToIssueList(() => onNavigate(listPath));
  const latestOccurrence = state.events[0];

  return (
    <>
      <AppShell
        inert={deleteOpen}
        navigation={projectNavigation}
        state={scope}
        system={state.system}
      >
        <main id="main-content" className="detail-page">
          {readOnly && !preview ? (
            <div role="status" className="scope-note">
              {scope.reason ?? "Read only"}
              {selected?.enabled && !projectNavigation.unavailable ? (
                <button
                  className="button"
                  type="button"
                  onClick={() => {
                    const next = new URLSearchParams({
                      project: selected.slug,
                      issue: String(issueId),
                    });
                    const event = state.event?.eventId ?? requestedEventId;
                    if (event) next.set("event", event);
                    onNavigate("/?" + next.toString(), listPath);
                  }}
                >
                  Work in this project
                </button>
              ) : null}
              {projectNavigation.unavailable ? (
                <button
                  type="button"
                  className="button"
                  onClick={projectNavigation.onRetry}
                >
                  Retry
                </button>
              ) : null}
            </div>
          ) : null}
          {preview ? (
            <p className="read-only-note" role="status">
              Live deployment preview · destructive actions are disabled
              locally.
            </p>
          ) : null}
          <nav className="detail-breadcrumbs" aria-label="Breadcrumb">
            <button type="button" onClick={navigateList}>
              <Icon name="back" size={18} /> Issues
            </button>
            <span aria-hidden="true">/</span>
            <span>{state.issue.project.name}</span>
            <span aria-hidden="true">/</span>
            <span>Issue #{String(state.issue.id)}</span>
          </nav>
          <header className="issue-detail-header">
            <div className="detail-title-block">
              <div className="detail-state-line">
                <span className={`status status-${state.issue.status}`}>
                  {state.issue.status === "resolved" ? "Resolved" : "Open"}
                </span>
                <span
                  className={`severity severity-${state.issue.highestLevel}`}
                >
                  {severityLabel(state.issue.highestLevel)}
                </span>
              </div>
              <h1 ref={headingRef} tabIndex={-1}>
                {state.issue.title}
              </h1>
              <dl className="detail-summary">
                <div>
                  <dt>Events</dt>
                  <dd>{String(state.issue.occurrenceCount)}</dd>
                </div>
                <div>
                  <dt>First seen</dt>
                  <dd>
                    <TimeValue value={state.issue.firstSeen} compact />
                  </dd>
                </div>
                <div>
                  <dt>Last seen</dt>
                  <dd>
                    <TimeValue value={state.issue.lastSeen} compact />
                  </dd>
                </div>
              </dl>
            </div>
            <div className="detail-actions" aria-label="Issue actions">
              <button
                className="button button-primary"
                type="button"
                disabled={pendingAction !== null || readOnly}
                onClick={() =>
                  void mutateStatus(
                    state.issue.status === "unresolved"
                      ? "resolved"
                      : "unresolved",
                  )
                }
              >
                {pendingAction === "resolved"
                  ? "Resolving…"
                  : pendingAction === "unresolved"
                    ? "Reopening…"
                    : state.issue.status === "unresolved"
                      ? "Resolve"
                      : "Reopen"}
              </button>
              <details className="action-menu">
                <summary
                  className="icon-button"
                  aria-label="More issue actions"
                >
                  <Icon name="more" size={20} />
                </summary>
                <div className="action-menu-panel">
                  <DownloadLink source={api.issueDownload(issueId)}>
                    <Icon name="download" size={17} /> Download issue
                  </DownloadLink>
                  <button
                    ref={deleteButton}
                    type="button"
                    disabled={readOnly || pendingAction !== null}
                    onClick={() => setDeleteOpen(true)}
                  >
                    <Icon name="error" size={17} /> Delete permanently
                  </button>
                </div>
              </details>
            </div>
          </header>
          {feedback === null ? null : (
            <p className="action-feedback" role="status">
              {feedback}
            </p>
          )}
          {actionError === null ? null : (
            <p className="notice notice-error" role="alert">
              {actionError}
            </p>
          )}
          {state.requestedEventMissing ? (
            <div className="state-panel state-error" role="alert">
              <h2>Occurrence no longer retained</h2>
              <p>
                This event is unavailable in the retained history for this
                issue.
              </p>
              {latestOccurrence === undefined ? null : (
                <button
                  className="button"
                  type="button"
                  disabled={pendingAction !== null}
                  onClick={() => void selectEvent(latestOccurrence.rowId)}
                >
                  Open latest retained occurrence
                </button>
              )}
            </div>
          ) : null}
          {state.event === null && state.events.length === 0 ? (
            <div className="state-panel">
              <h2>No retained evidence</h2>
              <p>
                Issue metadata remains available, but every occurrence has
                expired.
              </p>
            </div>
          ) : (
            <EventDetails
              api={api}
              issue={state.issue}
              event={state.event}
              events={state.events}
              onSelectEvent={(rowId) => void selectEvent(rowId)}
              nextEventCursor={state.nextEventCursor}
              loadingMoreEvents={loadingMoreEvents}
              occurrenceError={occurrenceError}
              onLoadMoreEvents={() => void loadMoreEvents()}
              onRetryDelivery={retryDelivery}
              retryingDelivery={retryingDelivery}
              readOnly={readOnly}
            />
          )}
        </main>
      </AppShell>
      {deleteOpen ? (
        <ConfirmDeleteDialog
          eventCount={state.issue.occurrenceCount}
          pending={pendingAction === "delete"}
          onCancel={cancelDelete}
          onConfirm={() => void deleteIssue()}
        />
      ) : null}
    </>
  );
}

function issueListPath(
  project: string,
  returnPath: string | undefined,
): string {
  const defaults = new URLSearchParams({ project, status: "unresolved" });
  return returnPath ?? `/?${defaults.toString()}`;
}

function summaryFromDetail(
  event: EventDetail,
  projectSlug: string,
): EventSummary {
  return { ...event, id: event.eventId, rowId: event.id, projectSlug };
}

function mergeOccurrences(
  current: readonly EventSummary[],
  page: readonly EventSummary[],
) {
  const byId = new Map(
    [...current, ...page].map((event) => [event.rowId, event]),
  );
  return [...byId.values()].sort(
    (left, right) =>
      right.occurredAt.localeCompare(left.occurredAt) ||
      right.id.localeCompare(left.id),
  );
}

function StandaloneState({ label }: { readonly label: string }) {
  return (
    <main id="main-content" className="standalone-state" role="status">
      <Icon name="box" size={38} />
      <p>{label}</p>
    </main>
  );
}

function severityLabel(level: IssueDetailModel["highestLevel"]): string {
  if (level === "warn") return "Warning";
  if (level === "fatal") return "Fatal";
  return "Error";
}

async function safeRead<T>(read: () => Promise<T>): Promise<T | null> {
  try {
    return await read();
  } catch {
    return null;
  }
}
