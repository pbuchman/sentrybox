import { returnToIssueList } from "../return-point.js";
import {
  canAct,
  scopeIncludes,
  withAvailability,
  resolveScope,
} from "../project-scope.js";
import {
  useCallback,
  type Dispatch,
  type SetStateAction,
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
} from "react";
import type {
  IssueDetail as IssueDetailModel,
  OperatorApi,
  SystemStatus,
  WebhookDelivery,
} from "../api/client.js";
import { ApiRequestError } from "../api/client.js";
import { useOccurrence } from "../use-occurrence.js";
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
  readonly system: SystemStatus | null;
}

export function IssueDetail(props: IssueDetailProps) {
  const {
    api,
    projectNavigation,
    issueId,
    headingRef,
    onNavigate,
    returnPath,
  } = props;
  const [state, setState] = useState<DetailState | null>(null);
  const [error, setError] = useState<"missing" | "unavailable" | null>(null);
  const [retry, setRetry] = useState(0);
  const [attempted, setAttempted] = useState(false);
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
  const exit = () => returnToIssueList(() => onNavigate(returnPath ?? "/"));
  const reload = useCallback((automatic = false) => {
    setAttempted(automatic);
    setError(null);
    setState(null);
    setRetry((n) => n + 1);
  }, []);
  useEffect(() => {
    const controller = new AbortController();
    const { signal } = controller;
    void Promise.all([
      api.getIssue(issueId, signal),
      safeRead(() => api.getSystemStatus()),
    ])
      .then(([issue, system]) => {
        if (!signal.aborted) setState({ issue, system });
      })
      .catch((reason: unknown) => {
        if (!signal.aborted)
          setError(
            reason instanceof ApiRequestError && reason.status === 404
              ? "missing"
              : "unavailable",
          );
      });
    return () => controller.abort();
  }, [api, issueId, retry]);
  if (error || (state && !scope.items && projectNavigation.unavailable)) {
    const missing = error === "missing";
    return (
      <main id="main-content" className="standalone-state" role="alert">
        <Icon name="error" size={34} />
        <h1 ref={headingRef} tabIndex={-1}>
          {missing
            ? "Issue no longer available"
            : "Issue details could not be loaded"}
        </h1>
        <p>
          {missing
            ? "The requested issue could not be found."
            : "Check the private deployment connection and try again."}
        </p>
        {!missing ? (
          <button
            className="button button-primary"
            type="button"
            onClick={() => {
              if (!scope.items) projectNavigation.onRetry();
              reload();
            }}
          >
            Try again
          </button>
        ) : null}
        <button type="button" className="button" onClick={exit}>
          Back to issues
        </button>
      </main>
    );
  }
  if (!state || !scope.items)
    return <StandaloneState label="Loading issue evidence…" />;
  if (
    !selected ||
    state.issue.id !== issueId ||
    (explicit && !scopeIncludes(scope, state.issue.project))
  )
    return (
      <main id="main-content" className="detail-page">
        <h1 ref={headingRef} tabIndex={-1}>
          Issue outside this project selection
        </h1>
        <button type="button" className="button" onClick={exit}>
          Back to issues
        </button>
      </main>
    );
  return (
    <VerifiedIssue
      {...props}
      state={state}
      setState={setState}
      scope={scope}
      params={params}
      requestedEventId={params.get("event") ?? props.requestedEventId}
      attempted={attempted}
      reload={reload}
    />
  );
}

interface VerifiedProps extends IssueDetailProps {
  readonly state: DetailState;
  readonly setState: Dispatch<SetStateAction<DetailState | null>>;
  readonly params: URLSearchParams;
  readonly scope: ReturnType<typeof withAvailability>;
  readonly attempted: boolean;
  readonly reload: (automatic?: boolean) => void;
}

function VerifiedIssue({
  api,
  projectNavigation,
  issueId,
  requestedEventId,
  returnPath,
  headingRef,
  onNavigate,
  readOnly: preview = false,
  state,
  setState,
  scope,
  params,
  attempted,
  reload,
}: VerifiedProps) {
  const heading = useRef<HTMLHeadingElement>(null);
  const original = useRef(params);
  const occurrence = useOccurrence(
    api,
    state.issue,
    original.current,
    requestedEventId ?? null,
  );
  useLayoutEffect(() => {
    if (occurrence.problem === "changed" && !attempted) reload(true);
  }, [attempted, occurrence.problem, reload]);
  const selected = scope.items?.find(
    (p) =>
      p.id === state.issue.project.id && p.slug === state.issue.project.slug,
  );
  const readOnly = !canAct(scope, state.issue.project, true, preview);
  const blocked = readOnly || !occurrence.settled;
  const focusHeading = () => {
    heading.current?.focus({ preventScroll: true });
    if (!navigator.userAgent.includes("jsdom"))
      window.scrollTo({ top: 0, behavior: "instant" });
  };
  const [feedback, setFeedback] = useState<string | null>(null);
  const [actionError, setActionError] = useState<string | null>(null);
  const [pendingAction, setPendingAction] = useState<string | null>(null);
  const [deleteOpen, setDeleteOpen] = useState(false);
  const deleteButton = useRef<HTMLButtonElement>(null);
  const wasDeleteOpen = useRef(false);
  const [retryingDelivery, setRetryingDelivery] = useState<number | null>(null);
  useLayoutEffect(() => {
    if (blocked) setDeleteOpen(false);
  }, [blocked]);

  useLayoutEffect(() => {
    if (wasDeleteOpen.current && !deleteOpen) deleteButton.current?.focus();
    wasDeleteOpen.current = deleteOpen;
  }, [deleteOpen]);

  const mutateStatus = async (
    target: "resolved" | "unresolved",
  ): Promise<void> => {
    if (blocked) return;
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

  const retryDelivery = async (delivery: WebhookDelivery): Promise<void> => {
    if (blocked) return;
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
    if (blocked || pendingAction !== null) return;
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

  const listPath = issueListPath(state.issue.project.slug, returnPath);
  const navigateList = (): void =>
    returnToIssueList(() => onNavigate(listPath));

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
                    const next = new URLSearchParams(params);
                    next.delete("scope");
                    next.delete("issue");
                    next.delete("event");
                    next.set("project", selected.slug);
                    next.set("issue", String(issueId));
                    const event = occurrence.event?.eventId ?? requestedEventId;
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
            <span title={state.issue.project.name}>
              {state.issue.project.slug}
            </span>
            <span aria-hidden="true">/</span>
            <span>Issue #{String(state.issue.id)}</span>
            <div className="detail-state-line">
              <span className={`status status-${state.issue.status}`}>
                {state.issue.status === "resolved" ? "Resolved" : "Open"}
              </span>
              <span className={`severity severity-${state.issue.highestLevel}`}>
                <Icon
                  name={
                    state.issue.highestLevel === "warn" ? "warning" : "error"
                  }
                  size={14}
                />{" "}
                {severityLabel(state.issue.highestLevel)}
              </span>
            </div>
          </nav>
          <header className="issue-detail-header">
            <div className="detail-title-block">
              <h1
                ref={(el) => {
                  heading.current = el;
                  headingRef(el);
                }}
                tabIndex={-1}
              >
                {state.issue.title}
              </h1>
              <div className="detail-totals">
                <button
                  type="button"
                  className="stack-jump"
                  disabled={!occurrence.event}
                  onClick={() => {
                    const stack = document.getElementById("stack-evidence");
                    stack?.focus({ preventScroll: true });
                    stack?.scrollIntoView?.({ block: "nearest" });
                  }}
                >
                  Jump to stack
                </button>
                <dl className="detail-summary">
                  <div>
                    <dt>Retained events</dt>
                    <dd>{String(state.issue.occurrenceCount)}</dd>
                  </div>
                  <div>
                    <dt>First seen</dt>
                    <dd>
                      <TimeValue value={state.issue.firstSeen} precise />
                    </dd>
                  </div>
                  <div>
                    <dt>Last seen</dt>
                    <dd>
                      <TimeValue value={state.issue.lastSeen} precise />
                    </dd>
                  </div>
                </dl>
              </div>
            </div>
            <div className="detail-actions" aria-label="Issue actions">
              <button
                className="button button-primary"
                type="button"
                disabled={pendingAction !== null || blocked}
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
                    disabled={blocked || pendingAction !== null}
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
          <EventDetails
            api={api}
            issue={state.issue}
            state={occurrence}
            retry={() => reload()}
            onChoose={focusHeading}
            onRetryDelivery={retryDelivery}
            retryingDelivery={retryingDelivery}
            readOnly={blocked}
          />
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
