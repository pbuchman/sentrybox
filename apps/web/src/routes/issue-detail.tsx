import {
  RetryDeliveryDialog,
  eligibleDelivery,
  unchangedDelivery,
} from "../components/retry-delivery-dialog.js";
import {
  type ArchiveFailure,
  archiveCheckWarning,
  archiveKey,
  type ObserveArchive,
} from "../local-archive.js";
import { usePreferences } from "../preferences.js";
import {
  currentOwner,
  activeAgentTask,
  agentResolutionNotice,
  issueTarget,
  runIssueBatch,
  sameGroup,
  type BatchOutcome,
} from "../batch-issues.js";
import {
  validValidator,
  type OperatorIssue,
} from "../api/operator-contract.js";
import type { AgentAction, AgentTask } from "../api/agent-queue.js";
import { staleApproval } from "../components/dotmail-review.js";
import { AgentControls, staleNotification } from "../components/agent-queue.js";
import type { BatchGate } from "../use-batch-gate.js";
import { returnToIssueList } from "../return-point.js";
import {
  canAct,
  scopeIncludes,
  withAvailability,
  resolveScope,
} from "../project-scope.js";
import {
  type ReactNode,
  useCallback,
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
} from "react";
import { createPortal } from "react-dom";
import type {
  IssueDetail as IssueDetailModel,
  OperatorApi,
  IssueMutation,
  SystemStatus,
  WebhookDelivery,
} from "../api/client.js";
import { ApiRequestError } from "../api/client.js";
import { consoleQuery, statusProblem } from "../issue-query.js";
import { useOccurrence } from "../use-occurrence.js";
import { AppShell } from "../components/app-shell.js";
import { ConfirmDeleteDialog } from "../components/confirm-delete-dialog.js";
import { DownloadLink } from "../components/download-link.js";
import { EventDetails } from "../components/event-details.js";
import { Icon } from "../components/icons.js";
import { TimeValue } from "../components/time-value.js";
import type { ProjectNavigation } from "../use-project-catalogue.js";

interface DetailNotice {
  message: string;
  focusMore: boolean;
}
interface DetailProps {
  readonly batchGate: BatchGate;
  readonly api: OperatorApi;
  readonly projectNavigation: ProjectNavigation;
  readonly headingRef: (heading: HTMLHeadingElement | null) => void;
  readonly onNavigate: (
    path: string,
    returnTo?: string,
    message?: string,
  ) => void;
  readonly readOnly?: boolean;
}

interface IssueDetailProps extends DetailProps {
  readonly issueId: number;
  readonly requestedEventId: string | undefined;
  readonly returnPath: string | undefined;
  readonly linkedTask?: AgentTask;
}

function occurrencePath(task: AgentTask, eventId: string | null) {
  const params = new URLSearchParams({
    project: task.project,
    issue: String(task.issueId),
  });
  if (eventId !== null) params.set("event", eventId);
  return "/?" + consoleQuery(params);
}

export function AgentTaskDetail({
  taskId,
  ...props
}: DetailProps & { readonly taskId: number | null }) {
  const { api, headingRef, onNavigate } = props;
  const [task, setTask] = useState<AgentTask | null>(null);
  const [error, setError] = useState<string | null>(null);
  useEffect(() => {
    if (taskId === null || !api.getAgentTask) return;
    const controller = new AbortController();
    const { signal } = controller;
    void api.getAgentTask(taskId, signal).then(
      (result) => {
        if (!signal.aborted) setTask(result);
      },
      (reason: unknown) => {
        if (!signal.aborted)
          setError(
            reason instanceof ApiRequestError && reason.status === 404
              ? "Agent task no longer available"
              : "Could not verify this agent task",
          );
      },
    );
    return () => controller.abort();
  }, [api, taskId]);
  const problem =
    taskId === null
      ? "Invalid agent task link"
      : !api.getAgentTask
        ? "Agent tasks unavailable"
        : error;
  if (problem)
    return (
      <main id="main-content" className="standalone-state" role="alert">
        <h1 ref={headingRef} tabIndex={-1}>
          {problem}
        </h1>
        <button
          className="button"
          type="button"
          onClick={() => onNavigate("/")}
        >
          Back to issues
        </button>
      </main>
    );
  if (!task) return <StandaloneState label="Loading agent task…" />;
  if (!task.evidenceAvailable)
    return (
      <main id="main-content" className="standalone-state">
        <h1 ref={headingRef} tabIndex={-1}>
          Agent task for issue #{task.issueId}
        </h1>
        <AgentControls
          api={{}}
          issueId={task.issueId}
          eventId={null}
          validator=""
          task={task}
          open={false}
          canChange={false}
          refresh={() => {}}
        />
        {task.issueAvailable ? (
          <button
            className="button"
            type="button"
            onClick={() => onNavigate(occurrencePath(task, null))}
          >
            Open latest retained occurrence
          </button>
        ) : (
          <p>Issue no longer available</p>
        )}
        <button
          className="button"
          type="button"
          onClick={() => onNavigate(issueListPath(task.project, undefined))}
        >
          Back to issues
        </button>
      </main>
    );
  return (
    <IssueDetail
      {...props}
      issueId={task.issueId}
      requestedEventId={task.eventId}
      linkedTask={task}
      returnPath={undefined}
    />
  );
}

interface DetailState extends OperatorIssue {
  readonly observeArchive: ObserveArchive;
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
  const [deleteVersion, setDeleteVersion] = useState<string | null>(null);
  const [notice, setNotice] = useState<DetailNotice | null>(null);
  const [state, setState] = useState<DetailState | null>(null);
  const { beginArchiveRead } = usePreferences();
  const [error, setError] = useState<"missing" | "unavailable" | null>(null);
  const [retry, setRetry] = useState(0);
  const [attempted, setAttempted] = useState(false);
  const params = new URLSearchParams(
    window.location.pathname === "/" ? window.location.search : "",
  );
  if (props.linkedTask) {
    params.delete("agentTask");
    params.set("project", props.linkedTask.project);
  }
  const predicates = params.getAll("issueId");
  const linkProblem =
    !Number.isSafeInteger(issueId) ||
    params.getAll("issue").length > 1 ||
    predicates.length > 1 ||
    (predicates.length === 1 && predicates[0] !== String(issueId))
      ? "The link must identify one issue and its filter must match that issue."
      : statusProblem(params);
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
  const backLabel = window.history.state?.fromAgentQueue
    ? "Back to agent queue"
    : "Back to issues";
  const restoreDetailFocus = useRef(false);
  const detailHeadingRef = useCallback(
    (node: HTMLHeadingElement | null) => {
      headingRef(node);
      if (node !== null && restoreDetailFocus.current) {
        restoreDetailFocus.current = false;
        if (document.activeElement === document.body)
          node.focus({ preventScroll: true });
      }
    },
    [headingRef],
  );
  const reload = useCallback((automatic = false) => {
    restoreDetailFocus.current =
      !!document.activeElement?.closest("main.detail-page");
    setAttempted(automatic);
    setError(null);
    setState(null);
    setRetry((n) => n + 1);
  }, []);
  const drain = useRef(props.batchGate.abandonedDrains);
  useLayoutEffect(() => {
    if (drain.current === props.batchGate.abandonedDrains) return;
    drain.current = props.batchGate.abandonedDrains;
    reload();
  }, [props.batchGate.abandonedDrains, reload]);
  useEffect(() => {
    if (linkProblem) return;
    const controller = new AbortController();
    const { signal } = controller;
    const observeArchive = beginArchiveRead();
    void Promise.all([
      api.getOperatorIssue(issueId, signal),
      safeRead(() => api.getSystemStatus()),
    ])
      .then(([snapshot, system]) => {
        if (!signal.aborted) setState({ ...snapshot, system, observeArchive });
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
  }, [api, issueId, retry, linkProblem, beginArchiveRead]);
  const shell = (children: ReactNode, inert = false) => (
    <AppShell
      inert={inert}
      navigation={projectNavigation}
      state={scope}
      system={state?.system ?? null}
    >
      {children}
    </AppShell>
  );
  if (linkProblem) {
    return shell(
      <main id="main-content" className="standalone-state" role="alert">
        <h1 ref={detailHeadingRef} tabIndex={-1}>
          Check the issue link
        </h1>
        <p>{linkProblem}</p>
        <button type="button" className="button" onClick={exit}>
          {backLabel}
        </button>
      </main>,
    );
  }
  if (error || (state && !scope.items && projectNavigation.unavailable)) {
    const missing = error === "missing";
    return shell(
      <main id="main-content" className="standalone-state" role="alert">
        <Icon name="error" size={34} />
        <h1 ref={detailHeadingRef} tabIndex={-1}>
          {missing
            ? "Issue no longer available"
            : "Issue details could not be loaded"}
        </h1>
        <p>
          {missing
            ? "The requested issue could not be found."
            : "Check the private deployment connection and try again."}
        </p>
        {notice ? <p>{notice.message}</p> : null}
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
          {backLabel}
        </button>
      </main>,
    );
  }
  if (!state || !scope.items)
    return shell(<StandaloneState label="Loading issue evidence…" />);
  if (
    !selected ||
    state.issue.id !== issueId ||
    (explicit && !scopeIncludes(scope, state.issue.project))
  )
    return shell(
      <main id="main-content" className="detail-page">
        <h1 ref={detailHeadingRef} tabIndex={-1}>
          Issue outside this project selection
        </h1>
        <button type="button" className="button" onClick={exit}>
          {backLabel}
        </button>
      </main>,
    );
  return shell(
    <VerifiedIssue
      {...props}
      deleteVersion={deleteVersion}
      setDeleteVersion={setDeleteVersion}
      headingRef={detailHeadingRef}
      state={state}
      notice={notice}
      notify={setNotice}
      scope={scope}
      params={params}
      requestedEventId={params.get("event") ?? props.requestedEventId}
      attempted={attempted}
      reload={reload}
    />,
    deleteVersion !== null,
  );
}

interface VerifiedProps extends IssueDetailProps {
  readonly deleteVersion: string | null;
  readonly setDeleteVersion: (version: string | null) => void;
  readonly notice: DetailNotice | null;
  readonly notify: (message: DetailNotice | null) => void;
  readonly state: DetailState;
  readonly params: URLSearchParams;
  readonly scope: ReturnType<typeof withAvailability>;
  readonly attempted: boolean;
  readonly reload: (automatic?: boolean) => void;
}

function VerifiedIssue({
  batchGate,
  deleteVersion,
  setDeleteVersion,
  notice,
  notify,
  api,
  projectNavigation,
  issueId,
  requestedEventId,
  linkedTask,
  returnPath,
  headingRef,
  onNavigate,
  readOnly: preview = false,
  state,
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
    state.groupValidator,
    original.current,
    requestedEventId ?? null,
    linkedTask && {
      taskId: linkedTask.id,
      onSelect: (id) => onNavigate(occurrencePath(linkedTask, id)),
    },
  );
  useLayoutEffect(() => {
    if (occurrence.problem === "changed" && !attempted) reload(true);
  }, [attempted, occurrence.problem, reload]);
  const selected = scope.items?.find(
    (p) =>
      p.id === state.issue.project.id && p.slug === state.issue.project.slug,
  );
  const readOnly =
    !!linkedTask || !canAct(scope, state.issue.project, true, preview);
  const validator = occurrence.page?.validator;
  const outsideCount = occurrence.page
    ? occurrence.page.retainedCount - occurrence.page.matchingCount
    : 0;
  const blocked =
    readOnly ||
    !occurrence.settled ||
    !validValidator(validator) ||
    batchGate.busy;
  const { prefs, change, expireArchive, beginResolve } = usePreferences();
  const { issue } = state;
  const marker = archiveKey(issue);
  const archived = prefs.archive.includes(marker);
  const menu = useRef<HTMLDetailsElement>(null);
  const menuTrigger = useRef<HTMLElement>(null);
  const focusHeading = () => {
    heading.current?.focus({ preventScroll: true });
    if (!navigator.userAgent.includes("jsdom"))
      window.scrollTo({ top: 0, behavior: "instant" });
  };
  const [feedback, setFeedback] = useState<string | null>(null);
  const [actionError, setActionError] = useState<string | null>(null);
  const [pendingAction, setPendingAction] = useState<IssueMutation | null>(
    null,
  );
  const deleteOpen = deleteVersion !== null;
  const [retryingDelivery, setRetryingDelivery] = useState<number | null>(null);
  const { invalidate } = batchGate;
  useLayoutEffect(() => {
    if (readOnly || !occurrence.settled || deleteVersion !== validator)
      setDeleteVersion(null);
    if (readOnly) {
      invalidate();
      setPendingAction(null);
    }
  }, [
    readOnly,
    occurrence.settled,
    deleteVersion,
    validator,
    invalidate,
    setDeleteVersion,
  ]);
  useLayoutEffect(() => () => invalidate(), [invalidate]);
  useLayoutEffect(() => () => setDeleteVersion(null), [setDeleteVersion]);

  useLayoutEffect(() => {
    if (notice && !document.activeElement?.closest("dialog[open]"))
      (notice.focusMore ? menuTrigger.current : heading.current)?.focus();
  }, [notice]);
  useEffect(() => {
    const close = (event: Event) => {
      if (
        menu.current?.open &&
        event.target instanceof Node &&
        !menu.current.contains(event.target)
      )
        menu.current.open = false;
    };
    function escape(event: KeyboardEvent) {
      if (event.key === "Escape" && menu.current?.open) {
        menu.current.open = false;
        menuTrigger.current?.focus();
      }
    }
    document.addEventListener("pointerdown", close);
    document.addEventListener("focusin", close);
    document.addEventListener("keydown", escape);
    return () => {
      document.removeEventListener("pointerdown", close);
      document.removeEventListener("focusin", close);
      document.removeEventListener("keydown", escape);
    };
  }, []);
  const observed = useRef<DetailState | null>(null);
  const hasVerifiedHistory = occurrence.page !== undefined;
  useEffect(() => {
    if (!hasVerifiedHistory || observed.current === state) return;
    observed.current = state;
    if (!state.observeArchive([state.issue]))
      setActionError("Archive not saved. Check browser storage and try again.");
  }, [hasVerifiedHistory, state]);

  const closeMenu = () => {
    if (menu.current) menu.current.open = false;
  };
  const archiveHere = () => {
    if (blocked || issue.status !== "unresolved") return;
    closeMenu();
    if (
      change(({ archive }) => ({
        archive: archived
          ? archive.filter((k) => k !== marker)
          : [...new Set([...archive, marker])],
      }))
    )
      setFeedback(
        archived
          ? "Restored to Open on this browser."
          : "Hidden on this browser. Events and notifications continue.",
      );
    else
      setActionError("Archive not saved. Check browser storage and try again.");
    menuTrigger.current?.focus();
  };
  const mutate = async (action: IssueMutation) => {
    if (
      blocked ||
      pendingAction ||
      !validator ||
      (action === "delete" && deleteVersion !== validator)
    )
      return;
    const lease = batchGate.acquire();
    if (!lease) return;
    closeMenu();
    setPendingAction(action);
    setFeedback(null);
    setActionError(null);
    notify(null);
    const target = issueTarget(issue, validator);
    const checkResolve =
      action === "resolve" ? beginResolve(api, lease.signal) : null;
    let archiveProblem: ArchiveFailure | null = null;
    let result: BatchOutcome["result"] = "not-submitted";
    try {
      const [permitted, latest] = await Promise.all([
        currentOwner(api, issue.project, lease.signal),
        api.getIssue(
          issue.id,
          AbortSignal.any([lease.signal, AbortSignal.timeout(4000)]),
        ),
      ]);
      if (!lease.isCurrent()) return;
      if (!permitted) projectNavigation.onRetry();
      else if (!sameGroup(issue, latest)) result = "stale";
      else {
        const outcomes = await runIssueBatch(
          api,
          action,
          [target],
          lease.isCurrent,
        );
        result = outcomes[0]!.result;
        if (checkResolve && result === "confirmed" && lease.isCurrent())
          archiveProblem = await checkResolve([issue]);
      }
    } catch (error) {
      if (
        error instanceof ApiRequestError &&
        error.status === 404 &&
        error.message === "Issue not found"
      )
        result = "missing";
    } finally {
      projectNavigation.invalidateCounts();
      if (lease.isCurrent()) {
        const removed =
          result === "missing" ||
          (result === "confirmed" && action === "delete");
        let message = outcomeMessage(action, result);
        if (
          archiveProblem === "storage" ||
          (removed && !expireArchive([issue]))
        )
          message += " Local archive cleanup failed.";
        else if (archiveProblem === "unverified")
          message += " " + archiveCheckWarning;
        setDeleteVersion(null);
        setPendingAction(null);
        lease.release();
        if (removed)
          onNavigate(
            issueListPath(issue.project.slug, returnPath),
            undefined,
            message,
          );
        else {
          notify({ message, focusMore: action === "delete" });
          reload();
        }
      } else lease.release();
    }
  };

  // Confirmation is bound to the original delivery and its full retry history.
  // Re-read twice. The project can change while the prompt is open.
  const [prompt, setPrompt] = useState<{
    delivery: WebhookDelivery;
    location: string;
  } | null>(null);
  const retryTrigger = useRef<HTMLElement | null>(null);
  const canReviewDelivery = !readOnly && hasVerifiedHistory;
  const deliveryBlocked = !canReviewDelivery || batchGate.busy;
  useLayoutEffect(() => {
    if (!canReviewDelivery) {
      setPrompt(null);
      setRetryingDelivery(null);
    }
  }, [canReviewDelivery]);
  const returnToRetry = useRef(false);
  useLayoutEffect(() => {
    if (prompt === null && returnToRetry.current) {
      returnToRetry.current = false;
      retryTrigger.current?.focus();
    }
  }, [prompt]);
  const cancelRetry = () => {
    if (retryingDelivery !== null) return;
    returnToRetry.current = true;
    setPrompt(null);
  };
  const reviewDelivery = async (
    delivery: WebhookDelivery,
    confirmed: boolean,
  ): Promise<void> => {
    if (
      deliveryBlocked ||
      retryingDelivery !== null ||
      !eligibleDelivery(delivery)
    )
      return;
    if (confirmed && delivery !== prompt?.delivery) return;
    const lease = batchGate.acquire();
    if (!lease) return;
    const location = prompt?.location ?? window.location.href;
    if (!confirmed)
      retryTrigger.current =
        document.activeElement instanceof HTMLElement
          ? document.activeElement
          : null;
    setRetryingDelivery(delivery.id);
    setFeedback(null);
    setActionError(null);
    notify(null);
    let message: string | null = null;
    let sent = false;
    try {
      const [permitted, latest] = await Promise.all([
        currentOwner(api, issue.project, lease.signal),
        api.getIssue(
          issue.id,
          AbortSignal.any([lease.signal, AbortSignal.timeout(4000)]),
        ),
      ]);
      if (!lease.isCurrent()) return;
      if (!permitted) {
        message = "Project could not be verified. No retry submitted.";
        projectNavigation.onRetry();
      } else if (
        location !== window.location.href ||
        !sameGroup(issue, latest) ||
        !unchangedDelivery(delivery, latest)
      ) {
        message = "Delivery changed. Review the current issue before retrying.";
      } else if (!confirmed) {
        setPrompt({ delivery, location });
      } else {
        sent = true;
        const receipt = await api.retryDelivery(delivery.id);
        if (
          receipt.originalOutboxId !== delivery.id ||
          receipt.state !== "pending" ||
          receipt.deliveryId === delivery.deliveryId ||
          delivery.redrives.some(
            (item) =>
              item.id === receipt.id || item.deliveryId === receipt.deliveryId,
          )
        )
          throw new Error("Unconfirmed receipt.");
        message = "Delivery retry queued.";
      }
    } catch (error) {
      const status = error instanceof ApiRequestError ? error.status : null;
      message = !sent
        ? "Could not verify delivery. No retry submitted."
        : status === 404
          ? "Delivery no longer available. Review the current issue."
          : status === 409
            ? "Delivery retry rejected. Review the current delivery state."
            : "Retry outcome unknown. Check delivery history before any further action.";
    } finally {
      if (lease.isCurrent()) {
        setRetryingDelivery(null);
        if (message) {
          setPrompt(null);
          notify({ message, focusMore: false });
          reload();
        }
      }
      lease.release();
    }
  };
  const cancelDelete = useCallback(() => {
    setDeleteVersion(null);
    requestAnimationFrame(() => menuTrigger.current?.focus());
  }, [setDeleteVersion]);
  const listPath = issueListPath(state.issue.project.slug, returnPath);
  const navigateList = (): void =>
    returnToIssueList(() => onNavigate(listPath));

  async function changeAgentTask(id: number, tag: string, action: AgentAction) {
    if (
      blocked ||
      !api.changeAgentTask ||
      id !== issueId ||
      tag !== validator ||
      (action.action === "enqueue" &&
        action.eventId !== occurrence.event?.eventId)
    )
      throw new Error("Unverified issue.");
    const lease = batchGate.acquire();
    if (!lease) throw new Error("Another action is pending.");
    const location = window.location.href;
    let message = "Issue or project changed. No queue change submitted.";
    try {
      const permitted = await currentOwner(api, issue.project, lease.signal);
      if (!lease.isCurrent()) throw new Error("Left issue.");
      if (!permitted) projectNavigation.onRetry();
      if (!permitted || location !== window.location.href)
        throw new Error("Review issue.");
      message =
        "Queue change unconfirmed. Check the current task before trying again.";
      const task = await api.changeAgentTask(id, tag, action);
      if (
        task.project !== issue.project.slug ||
        task.generation !== issue.generation
      )
        throw new Error("Unverified receipt.");
      message = "Queue change confirmed.";
      return task;
    } catch (error) {
      if (staleNotification(action, error)) message = staleApproval;
      throw error;
    } finally {
      if (lease.isCurrent()) notify({ message, focusMore: false });
      lease.release();
    }
  }

  return (
    <>
      <main id="main-content" className="detail-page">
        {linkedTask ? (
          <p className="scope-note" role="status">
            Linked agent task · Read only
          </p>
        ) : readOnly && !preview ? (
          <div role="status" className="scope-note">
            {scope.reason ?? "Read only"}
            {selected?.enabled && !projectNavigation.unavailable
              ? " · " + selected.name
              : null}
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
                  onNavigate(
                    "/?" + consoleQuery(next, window.location.search),
                    listPath,
                  );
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
            Live deployment preview · destructive actions are disabled locally.
          </p>
        ) : null}
        <nav className="detail-breadcrumbs" aria-label="Breadcrumb">
          <button type="button" onClick={navigateList}>
            <Icon name="back" size={18} />{" "}
            {window.history.state?.fromAgentQueue ? "Agent queue" : "Issues"}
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
                name={state.issue.highestLevel === "warn" ? "warning" : "error"}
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
          <div
            className="detail-actions"
            aria-label="Issue actions"
            onKeyDown={(e) => {
              if (e.repeat && (e.key === "Enter" || e.key === " "))
                e.preventDefault();
            }}
          >
            {issue.status === "unresolved" ? (
              <button
                className="button button-primary"
                type="button"
                disabled={blocked}
                aria-describedby="group-impact"
                onClick={(e) => {
                  if (e.detail < 2) void mutate("resolve");
                }}
              >
                {pendingAction === "resolve" ? "Resolving…" : "Resolve"}
              </button>
            ) : null}
            <details className="action-menu" ref={menu}>
              <summary
                className="icon-button"
                aria-label="More issue actions"
                ref={menuTrigger}
              >
                <Icon name="more" size={20} />
              </summary>
              <div className="action-menu-panel">
                {issue.status === "resolved" ? (
                  <button
                    type="button"
                    disabled={blocked}
                    aria-describedby="group-impact"
                    onClick={(e) => {
                      if (e.detail < 2) void mutate("reopen");
                    }}
                  >
                    Reopen
                  </button>
                ) : (
                  <button
                    type="button"
                    disabled={blocked}
                    onClick={archiveHere}
                  >
                    {archived ? "Unarchive" : "Archive here"}
                  </button>
                )}
                <DownloadLink source={api.issueDownload(issueId)}>
                  <Icon name="download" size={17} /> Download issue
                </DownloadLink>
                <button
                  className="permanent"
                  type="button"
                  disabled={blocked}
                  onClick={() => {
                    if (!blocked && validator) {
                      closeMenu();
                      setDeleteVersion(validator);
                    }
                  }}
                >
                  <Icon name="error" size={17} /> Delete permanently
                </button>
              </div>
            </details>
          </div>
        </header>
        {!readOnly ? (
          <div id="group-impact" className="group-impact">
            {issue.status === "unresolved" ? "Resolve" : "Reopen"} affects{" "}
            {issue.occurrenceCount === 1
              ? "the only event"
              : `all ${String(issue.occurrenceCount)} events`}{" "}
            in this group.
            {outsideCount > 0 &&
              ` ${String(outsideCount)} ${outsideCount === 1 ? "event does" : "events do"} not match the filters.`}
            {issue.status === "unresolved" &&
              activeAgentTask(state.agentTask?.status) && (
                <strong> {agentResolutionNotice}</strong>
              )}
          </div>
        ) : null}
        {notice ? (
          <p className="action-feedback" role="status">
            {notice.message}
          </p>
        ) : null}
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
        <AgentControls
          api={readOnly || !api.changeAgentTask ? {} : { changeAgentTask }}
          issueId={issue.id}
          eventId={occurrence.event?.eventId ?? null}
          validator={state.groupValidator}
          task={linkedTask ?? state.agentTask ?? null}
          open={issue.status === "unresolved"}
          canChange={!blocked}
          refresh={() => reload()}
        />
        <EventDetails
          linkedTaskId={linkedTask?.id}
          api={api}
          issue={state.issue}
          state={occurrence}
          retry={() => reload()}
          onChoose={focusHeading}
          onRetryDelivery={(delivery) => reviewDelivery(delivery, false)}
          retryingDelivery={retryingDelivery}
          readOnly={deliveryBlocked}
        />
      </main>
      {prompt && canReviewDelivery ? (
        <RetryDeliveryDialog
          issue={issue}
          delivery={prompt.delivery}
          confirm={() => void reviewDelivery(prompt.delivery, true)}
          cancel={cancelRetry}
          pending={retryingDelivery !== null}
        />
      ) : null}
      {/* The confirmation must remain outside the inert shell. */}
      {deleteOpen
        ? createPortal(
            <ConfirmDeleteDialog
              eventCount={state.issue.occurrenceCount}
              outsideCount={outsideCount}
              owner={issue.project.slug}
              issueId={issue.id}
              pending={pendingAction === "delete"}
              onCancel={cancelDelete}
              onConfirm={() => void mutate("delete")}
            />,
            document.body,
          )
        : null}
    </>
  );
}

function outcomeMessage(action: IssueMutation, result: BatchOutcome["result"]) {
  switch (result) {
    case "confirmed":
      return action === "delete"
        ? "Issue deleted permanently."
        : action === "resolve"
          ? "Issue resolved."
          : "Issue reopened.";
    case "stale":
      return "Issue changed. Review the current group before trying again.";
    case "missing":
      return "Issue no longer available. Deletion was not confirmed.";
    case "unknown":
      return "Outcome not confirmed. The change may have been applied. Review the current group.";
    case "rejected":
      return "Action rejected. Review the current group.";
    case "skipped":
      return "Issue already in the requested state.";
    case "not-submitted":
      return "No change submitted. Verify the project and issue before trying again.";
  }
}

function issueListPath(
  project: string,
  returnPath: string | undefined,
): string {
  const defaults = new URLSearchParams({ project, status: "unresolved" });
  return returnPath ?? `/?${consoleQuery(defaults)}`;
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
