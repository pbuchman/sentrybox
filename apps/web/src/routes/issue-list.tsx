import { BatchMailDialog } from "../components/dotmail-batch.js";
import { useActiveMail, useDotmail } from "../components/dotmail-context.js";
import type { Approvals } from "../components/dotmail-review.js";
import { validValidator, type OperatorRow } from "../api/operator-contract.js";
import { useQueueRefresh } from "../use-queue-refresh.js";
import {
  readReturnPoint,
  saveReturnPoint,
  type ReturnPoint,
} from "../return-point.js";
import { ignoresShortcut } from "../components/shortcut-help.js";
import type { Refresh } from "../preferences.js";
import { SavedViews } from "../components/saved-views.js";
import { useIssuePage } from "../use-issue-page.js";
import {
  type ArchiveFailure,
  archiveCheckWarning,
  archiveKey,
  visibleRows,
  type LocalView,
} from "../local-archive.js";
import {
  consoleQuery,
  dateProblem,
  statusProblem,
  viewParams,
  dashboardFilter,
  preserveDashboardWindow,
} from "../issue-query.js";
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
import type { Facets, OperatorApi, SystemStatus } from "../api/client.js";
import {
  runIssueBatch,
  issueTarget,
  currentOwner,
  activeAgentTask,
  canEnqueue,
  agentTarget,
  type BatchAction,
} from "../batch-issues.js";
import type { BatchGate } from "../use-batch-gate.js";
import { ConfirmDeleteDialog } from "../components/confirm-delete-dialog.js";
import {
  IssueBatchFeedback,
  type IssueBatchFeedbackState,
} from "../components/issue-batch-feedback.js";
import { IssueSelectionToolbar } from "../components/issue-selection-toolbar.js";
import { AppShell } from "../components/app-shell.js";
import { AgentQueueView } from "../components/agent-queue.js";
import { FilterBar } from "../components/filter-bar.js";
import { useIngestState } from "../components/integration-guide.js";
import { QueueEmpty } from "../components/queue-empty.js";
import { QuickLook } from "../components/quick-look.js";
import { IssueRow, type PreviewTarget } from "../components/issue-row.js";
import { useMedia } from "../components/use-media.js";
import { issueSort } from "../issue-sort.js";
import type { ProjectNavigation } from "../use-project-catalogue.js";

interface IssueListProps {
  readonly listMessage: string | null;
  readonly api: OperatorApi;
  readonly projectNavigation: ProjectNavigation;
  readonly batchGate: BatchGate;
  readonly readOnly: boolean;
  readonly headingRef: (heading: HTMLHeadingElement | null) => void;
  readonly onNavigate: (path: string, taskId?: number) => void;
  readonly onAgentQueue: () => void;
}

const EMPTY_FACETS: Facets = {
  project: [],
  release: [],
  environment: [],
  service: [],
  level: [],
  status: [],
};
const progressLabels: Record<BatchAction, string> = {
  resolve: "Resolving issues",
  reopen: "Reopening issues",
  delete: "Deleting issues",
  enqueue: "Sending issues to agent",
};

function outsideCount(rows: readonly OperatorRow[]) {
  return rows.reduce(
    (sum, row) => sum + (row.occurrenceCount - row.matchingCount),
    0,
  );
}

// A rejected write may leave its original selection checked. A later
// snapshot must not transfer that selection to a different group or event.
function sameSelection(before: OperatorRow | undefined, row: OperatorRow) {
  return (
    before?.id === row.id &&
    before.project.id === row.project.id &&
    before.project.slug === row.project.slug &&
    before.createdAt === row.createdAt &&
    before.generation === row.generation &&
    before.validator === row.validator &&
    before.matchingEventId === row.matchingEventId &&
    before.status === row.status &&
    before.agentStatus === row.agentStatus
  );
}

export function resultSummary(
  loaded: number,
  visible: number,
  hidden: number,
  hasMore: boolean,
): string {
  if (visible === loaded && !hidden && !hasMore)
    return String(loaded) + (loaded === 1 ? " issue" : " issues");
  const parts = [String(visible) + " of " + String(loaded) + " loaded"];
  if (hidden) parts.push(String(hidden) + " hidden on this browser");
  if (hasMore) parts.push("More available");
  return parts.join(" · ");
}

export function IssueList({
  listMessage,
  api,
  projectNavigation,
  batchGate,
  readOnly: preview,
  headingRef,
  onNavigate,
  onAgentQueue,
}: IssueListProps) {
  const mobile = useMedia("(max-width: 760px)");
  const [restore, setRestore] = useState(() => readReturnPoint() ?? undefined);
  const pendingPoint = useRef<{ point: ReturnPoint; focus: boolean } | null>(
    restore ? { point: restore, focus: true } : null,
  );
  const [notice, setNotice] = useState(listMessage);
  const [filters, setFilters] = useState(defaultFilters);
  const [editing, setEditing] = useState(false);
  const [system, setSystem] = useState<SystemStatus | null>(null);
  const [archiveFailure, setArchiveFailure] = useState<ArchiveFailure | null>(
    null,
  );
  const [selected, setSelected] = useState<ReadonlyMap<number, OperatorRow>>(
    () => new Map(),
  );
  const [unknown, setUnknown] = useState<ReadonlySet<number>>(() => new Set());
  const [confirmation, setConfirmation] = useState<
    readonly OperatorRow[] | null
  >(null);
  const mail = useActiveMail();
  const settings = useDotmail();
  const [review, setReview] = useState<{
    rows: readonly OperatorRow[];
    single: boolean;
    version: number;
  } | null>(null);
  const [reopened, setReopened] = useState<ReadonlySet<number>>(
    () => new Set(),
  );
  const [progress, setProgress] = useState<{
    action: BatchAction;
    completed: number;
    total: number;
  } | null>(null);
  const [feedback, setFeedback] = useState<IssueBatchFeedbackState | null>(
    null,
  );
  const [scopeNeedsRefresh, setScopeNeedsRefresh] = useState(false);
  const seenAbandonedDrains = useRef(batchGate.abandonedDrains);
  const summaryRef = useRef<HTMLDivElement>(null);
  const mainRef = useRef<HTMLElement>(null);
  const focusRequest = useRef<"delete" | "feedback" | number | null>(null);
  const { invalidate: cancelBatch } = batchGate;
  const projects = projectNavigation.items;
  const { prefs, change, source, expireArchive, beginResolve } =
    usePreferences();
  const context = useMemo(
    () =>
      withAvailability(
        resolveScope(filters, projects, storedScope(prefs.lastScope)),
        projectNavigation.unavailable,
      ),
    [projectNavigation.unavailable, projects, prefs.lastScope, filters],
  );
  const activeProjectSlug =
    context.scope?.kind === "single" ? context.scope.slug : null;
  const queryProblem = statusProblem(filters) ?? dateProblem(filters);
  const hasQueue =
    projects !== null &&
    projects.length > 0 &&
    context.scope !== null &&
    (context.scope.kind !== "all" ||
      projects.some((project) => project.enabled));
  const canViewAgentQueue =
    !preview &&
    !!api.agentQueue &&
    hasQueue &&
    !projectNavigation.unavailable &&
    (context.scope?.kind !== "single" || !!context.owner);
  const agentView =
    canViewAgentQueue && window.history.state?.agentQueue === true;
  const hasActiveProject =
    !agentView &&
    hasQueue &&
    (filters.has("scope") || filters.has("project")) &&
    queryProblem === null;
  // A draft suspends new actions. Only a change of authority or applied
  // scope can abandon work that was already submitted.
  const scopeReadOnly =
    !context.owner || !canAct(context, context.owner, true, preview);
  const readOnly = scopeReadOnly || editing || !!queryProblem;
  const authorization = context.owner?.id;
  const query = useMemo(() => {
    const params = new URLSearchParams(filters);
    if (activeProjectSlug !== null) params.set("project", activeProjectSlug);
    return params;
  }, [activeProjectSlug, filters]);
  const { invalidateCounts } = projectNavigation;
  const queue = useIssuePage(
    api,
    hasActiveProject ? query : new URLSearchParams(),
    restore,
    invalidateCounts,
  );
  const { page: state, refresh, loadMore, cancel } = queue;
  const refreshing = queue.busy === "refresh";
  const loadingMore = queue.busy === "more";
  const refreshFailed = queue.failure === "refresh";
  const loadMoreError = queue.failure === "more";
  useLayoutEffect(() => {
    setSelected(new Map());
    setConfirmation(null);
    setProgress(null);
    setFeedback(null);
    cancelBatch();
  }, [authorization, cancelBatch, scopeReadOnly]);
  useLayoutEffect(
    () => () => {
      cancelBatch();
    },
    [cancelBatch],
  );

  useLayoutEffect(() => {
    const target = focusRequest.current;
    if (target === null || confirmation !== null || progress !== null) return;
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
    (element && !element.hasAttribute("disabled")
      ? element
      : summaryRef.current
    )?.focus();
  }, [confirmation, progress, feedback, refreshing]);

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
      next = preserveDashboardWindow(new URLSearchParams(next));
      cancelBatch();
      setArchiveFailure(null);
      setNotice(null);
      focusRequest.current = null;
      setSelected(new Map());
      setUnknown(new Set());
      setReopened(new Set());
      setConfirmation(null);
      setProgress(null);
      setFeedback(null);
      setScopeNeedsRefresh(false);
      pendingPoint.current = null;
      setRestore(undefined);
      updateQuery(next);
      setFilters(new URLSearchParams(next));
    },
    [cancelBatch],
  );

  const auto =
    context.scope && !filters.has("scope") && !filters.has("project")
      ? scopeParams(context.scope).toString()
      : null;
  useLayoutEffect(() => {
    if (!auto) return;
    const next = new URLSearchParams(auto);
    for (const [key, value] of filters) next.append(key, value);
    if (!next.has("status")) next.set("status", "unresolved");
    applyFilters(next);
  }, [auto, applyFilters, filters]);
  const clearFilters = () => {
    const next = new URLSearchParams();
    for (const [key, value] of filters)
      if (key === "scope" || key === "project") next.append(key, value);
    next.set("status", "unresolved");
    applyFilters(next);
  };
  const loaded = useMemo(
    () =>
      state?.items
        .filter((row) => scopeIncludes(context, row.project))
        .map((row) =>
          reopened.has(row.id)
            ? { ...row, status: "unresolved" as const, resolvedAt: null }
            : row,
        ) ?? [],
    [state, context, reopened],
  );
  const view: LocalView =
    filters.get("status") === "unresolved"
      ? "open"
      : (filters.get("status") as LocalView);
  const archive = useMemo(() => new Set(prefs.archive), [prefs.archive]);
  const drilldown = dashboardFilter(filters);
  const visible = useMemo(
    () => (drilldown ? loaded : visibleRows(loaded, archive, view)),
    [loaded, archive, view, drilldown],
  );
  const hiddenCount = loaded.filter(
    (row) => row.status === "unresolved" && archive.has(archiveKey(row)),
  ).length;
  useEffect(() => {
    if (!state) return;
    const { from, observe } = state.archiveRead;
    const incoming = state.items
      .slice(from)
      .filter((row) => scopeIncludes(context, row.project));
    if (!observe(incoming)) setArchiveFailure("storage");
  }, [state, context]);
  const eligible = visible.filter(
    (item) =>
      !unknown.has(item.id) &&
      validValidator(item.validator) &&
      canAct(context, item.project, !editing, preview),
  );
  const targets = eligible.filter((item) =>
    sameSelection(selected.get(item.id), item),
  );
  const resolvable = targets.filter(
    (item) => item.status === "unresolved",
  ).length;
  const sendable = api.changeAgentTask ? targets.filter(canEnqueue).length : 0;
  const reviewSingle = review?.single
    ? eligible.find((row) => sameSelection(review.rows[0], row))
    : undefined;
  const currentReview =
    review &&
    mail &&
    review.version === mail.connection.bindingVersion &&
    (review.single
      ? !!reviewSingle
      : review.rows.length === targets.length &&
        targets.every((row, i) => sameSelection(review.rows[i], row)));
  useLayoutEffect(() => {
    if (review && !currentReview) {
      setReview(null);
      setNotice(
        "Selection or Gmail settings changed. Review the current issues and request a new preview.",
      );
    }
  }, [review, currentReview]);
  const confirmed =
    confirmation !== null &&
    confirmation.length === targets.length &&
    targets.every((row, index) => sameSelection(confirmation[index], row));
  useLayoutEffect(() => {
    if (confirmation && !confirmed && !progress) setConfirmation(null);
  }, [confirmation, confirmed, progress]);
  const abandonedDrain =
    seenAbandonedDrains.current !== batchGate.abandonedDrains;
  const interactionDisabled =
    batchGate.busy ||
    refreshing ||
    refreshFailed ||
    scopeNeedsRefresh ||
    abandonedDrain;
  const cancelConfirmation = useCallback(() => {
    focusRequest.current = "delete";
    setConfirmation(null);
  }, []);

  function setArchive(hide: boolean) {
    if (readOnly || interactionDisabled) return;
    const saved = change(({ archive }) => {
      const next = new Set(archive);
      for (const row of targets) {
        if (
          row.status !== "unresolved" ||
          !canAct(context, row.project, !editing, preview)
        )
          continue;
        if (hide) next.add(archiveKey(row));
        else next.delete(archiveKey(row));
      }
      return { archive: [...next] };
    });
    setArchiveFailure(saved ? null : "storage");
    if (saved) setSelected(new Map());
  }

  const refreshResults = useCallback(
    async (source: "manual" | "after-write" = "manual") => {
      const incoming = await refresh();
      if (!incoming) return;
      if (source === "manual") invalidateCounts();
      setUnknown(new Set());
      setReopened(new Set());
      setScopeNeedsRefresh(false);
    },
    [refresh, invalidateCounts],
  );

  useEffect(() => {
    if (seenAbandonedDrains.current === batchGate.abandonedDrains) return;
    seenAbandonedDrains.current = batchGate.abandonedDrains;
    if (!hasActiveProject) return;
    setScopeNeedsRefresh(true);
    void refreshResults("after-write");
  }, [batchGate.abandonedDrains, hasActiveProject, refreshResults]);

  const startBatch = async (
    action: BatchAction,
    single?: OperatorRow,
    choices?: { approvals?: Approvals | undefined },
  ): Promise<void> => {
    if (readOnly || interactionDisabled) return;
    if (single && (action !== "enqueue" || !eligible.includes(single))) return;
    if (action === "delete" && !confirmed) return;
    if (action === "resolve" && !resolvable) return;
    if (action === "reopen" && resolvable === targets.length) return;
    const submitted = single
      ? [single]
      : action === "delete"
        ? confirmation!
        : targets;
    if (submitted.length === 0) return;
    if (
      action === "enqueue" &&
      (!api.changeAgentTask || !submitted.some(canEnqueue))
    )
      return;
    const owner = context.owner;
    if (
      !owner ||
      submitted.some((row) => !canAct(context, row.project, !editing, preview))
    )
      return;
    if (action === "enqueue" && mail && !choices) {
      setReview({
        rows: submitted,
        single: !!single,
        version: mail.connection.bindingVersion,
      });
      return;
    }
    const snapshot = submitted.map((row) =>
      action === "enqueue" ? agentTarget(row) : issueTarget(row, row.validator),
    );
    const lease = batchGate.acquire();
    if (lease === null) return;
    cancel();
    setFeedback(null);
    setProgress({ action, completed: 0, total: submitted.length });
    const checkResolve =
      action === "resolve" ? beginResolve(api, lease.signal) : null;
    try {
      const permitted = await currentOwner(api, owner, lease.signal);
      if (!lease.isCurrent()) return;
      if (!permitted) projectNavigation.onRetry();
      const outcomes = await runIssueBatch(
        api,
        action,
        snapshot,
        () => permitted && lease.isCurrent(),
        (completed) => {
          if (lease.isCurrent())
            setProgress({ action, completed, total: submitted.length });
        },
        choices?.approvals,
      );
      if (!lease.isCurrent()) return;
      const committed = outcomes
        .filter(({ result }) => result === "confirmed")
        .map(({ target }) => target.id);
      const removed = new Set(
        outcomes
          .filter(
            ({ result }) =>
              (result === "missing" && action !== "enqueue") ||
              (result === "confirmed" && action === "delete"),
          )
          .map(({ target }) => target.id),
      );
      const hidden =
        view === "all" || action === "enqueue"
          ? removed
          : new Set([...removed, ...committed]);
      const resolved = new Set(action === "resolve" ? committed : []);
      if (checkResolve && resolved.size) {
        const problem = await checkResolve(
          submitted.filter((row) => resolved.has(row.id)),
        );
        if (!lease.isCurrent()) return;
        if (problem) setArchiveFailure(problem);
      }
      if (action === "reopen") setReopened(new Set(committed));
      const rejected = new Set(
        outcomes
          .filter(({ result }) => result === "rejected")
          .map(({ target }) => target.id),
      );
      setUnknown(
        (current) =>
          new Set([
            ...current,
            ...outcomes
              .filter(
                ({ result }) => result === "unknown" || result === "stale",
              )
              .map(({ target }) => target.id),
          ]),
      );
      setSelected((current) =>
        action === "enqueue"
          ? new Map()
          : new Map([...current].filter(([id]) => rejected.has(id))),
      );
      queue.reconcile(hidden, resolved);
      // Leaving the Resolved view on Reopen does not expire a new archive.
      // Match only the identities frozen for this batch against current storage.
      const expired = submitted.filter((row) => removed.has(row.id));
      if (expired.length && !expireArchive(expired))
        setArchiveFailure("storage");
      if (
        choices?.approvals &&
        outcomes.some((item) => item.result === "stale")
      )
        settings?.refresh();
      setFeedback({ action, outcomes, notifications: !!choices?.approvals });
      focusRequest.current =
        outcomes.find(
          (o) =>
            o.result === "rejected" ||
            o.result === "stale" ||
            o.result === "unknown",
        )?.target.id ?? "feedback";
      setConfirmation(null);
      setProgress(null);
      void refreshResults("after-write");
    } finally {
      // A batch can commit even if interrupted or its reconciliation fails.
      // Invalidate once as it drains, including across route changes.
      invalidateCounts();
      lease.release();
    }
  };

  const lastSelection = useRef<number | null>(null);
  useLayoutEffect(() => {
    // Storage events can hide rows without changing the query. A draft
    // temporarily disables visible rows and must preserve their selection.
    if (!selected.size) {
      lastSelection.current = null;
      return;
    }
    const remaining = new Map(
      visible
        .filter((row) => sameSelection(selected.get(row.id), row))
        .map((row) => [row.id, row]),
    );
    if (
      lastSelection.current !== null &&
      !visible.some((row) => row.id === lastSelection.current)
    )
      lastSelection.current = null;
    if (remaining.size !== selected.size) setSelected(remaining);
  }, [selected, visible]);
  function selectionFor(item: OperatorRow) {
    return readOnly
      ? undefined
      : {
          checked: sameSelection(selected.get(item.id), item),
          disabled:
            interactionDisabled || !eligible.some((row) => row.id === item.id),
          onToggle(range: boolean) {
            if (
              interactionDisabled ||
              unknown.has(item.id) ||
              item.project.slug !== activeProjectSlug
            )
              return;
            const anchor = range
              ? eligible.findIndex((row) => row.id === lastSelection.current)
              : -1;
            const end = eligible.findIndex((row) => row.id === item.id);
            if (end < 0) return;
            const rangeRows =
              anchor < 0
                ? [item]
                : eligible.slice(
                    Math.min(anchor, end),
                    Math.max(anchor, end) + 1,
                  );
            lastSelection.current = item.id;
            setSelected((current) => {
              const next = new Map(current);
              for (const row of rangeRows) {
                if (current.has(item.id)) next.delete(row.id);
                else next.set(row.id, row);
              }
              return next;
            });
          },
        };
  }

  const [peek, setPeek] = useState<PreviewTarget | null>(null);
  const previewTimer = useRef<number | undefined>(undefined);
  const holdPreview = useCallback(
    () => window.clearTimeout(previewTimer.current),
    [],
  );
  const dismissPreview = useCallback(() => {
    holdPreview();
    if (
      peek?.explicit &&
      peek.anchor.isConnected &&
      document.activeElement?.closest(".quick-look")
    )
      peek.anchor.focus({ preventScroll: true });
    setPeek(null);
  }, [holdPreview, peek]);
  const leavePreview = useCallback(() => {
    holdPreview();
    if (!peek?.explicit)
      previewTimer.current = window.setTimeout(() => setPeek(null), 140);
  }, [holdPreview, peek]);
  function openPreview(target: PreviewTarget) {
    holdPreview();
    if (target.explicit) {
      setPeek(peek?.explicit && peek.anchor === target.anchor ? null : target);
    } else if (!peek?.explicit) {
      if (peek && peek.anchor !== target.anchor) setPeek(null);
      previewTimer.current = window.setTimeout(() => setPeek(target), 320);
    }
  }
  useLayoutEffect(() => {
    setPeek(null);
    return holdPreview;
  }, [holdPreview, filters, progress, confirmation, editing, state?.asOf]);
  const paused =
    editing ||
    selected.size > 0 ||
    !!confirmation ||
    !!review ||
    progress !== null ||
    batchGate.busy ||
    abandonedDrain ||
    scopeNeedsRefresh ||
    projectNavigation.unavailable;
  const signal = useQueueRefresh(api, queue, paused, prefs.refresh);
  const detailFilters = useMemo(() => {
    const next = new URLSearchParams(filters);
    const period = next.get("window");
    if (period && period !== "all" && period !== "custom" && state)
      next.set("asOf", state.asOf);
    return next;
  }, [filters, state]);
  function anchorFor(id?: number): ReturnPoint | null {
    if (!state) return null;
    const rows = Array.from(
      mainRef.current?.querySelectorAll<HTMLElement>("[data-issue-row]") ?? [],
    );
    const index =
      id !== undefined
        ? rows.findIndex((item) => Number(item.dataset.issueRow) === id)
        : rows.findIndex((item) => item.getBoundingClientRect().top >= 44);
    const target = rows[index];
    return target
      ? {
          id: Number(target.dataset.issueRow),
          index,
          depth: state.depth,
          offset: target.getBoundingClientRect().top,
          asOf: state.asOf,
        }
      : null;
  }
  function visit(path: string, id: number) {
    const anchor = anchorFor(id);
    if (anchor) saveReturnPoint(anchor);
    onNavigate(path);
  }

  function manualRefresh() {
    if (!state || queue.busy || batchGate.busy || editing) return;
    const anchor = anchorFor();
    // Preserve a reading position on a scrolled page, without moving focus
    // from the keyboard user's chosen refresh control.
    if (anchor && window.scrollY > 0)
      pendingPoint.current = { point: anchor, focus: false };
    setSelected(new Map());
    setConfirmation(null);
    dismissPreview();
    void refreshResults();
  }

  useLayoutEffect(() => {
    const pending = pendingPoint.current;
    if (!pending || !state || queue.busy || queue.failure || !mainRef.current)
      return;
    pendingPoint.current = null;
    const { point, focus } = pending;
    const rows = Array.from(
      mainRef.current.querySelectorAll<HTMLElement>("[data-issue-row]"),
    );
    const row =
      rows.find((el) => Number(el.dataset.issueRow) === point.id) ??
      rows[Math.min(point.index, rows.length - 1)];
    if (focus) {
      const link = row?.querySelector<HTMLAnchorElement>("a");
      (link ?? mainRef.current.querySelector("h1"))?.focus({
        preventScroll: true,
      });
    }
    if (!navigator.userAgent.includes("jsdom")) {
      const offset = Math.max(
        44,
        Math.min(point.offset, innerHeight - (row?.offsetHeight ?? 0) - 4),
      );
      window.scrollTo({
        top: row
          ? window.scrollY + row.getBoundingClientRect().top - offset
          : 0,
        behavior: "instant",
      });
    }
  }, [state, queue.busy, queue.failure]);

  useEffect(() => {
    function shortcuts(e: KeyboardEvent) {
      if (e.key === "Escape") holdPreview();
      if (
        !prefs.shortcuts ||
        ignoresShortcut(e) ||
        e.shiftKey ||
        (e.repeat && e.key === " ")
      )
        return;
      const main = mainRef.current;
      if (!main) return;
      const target = e.target;
      if (
        target instanceof HTMLElement &&
        target !== document.body &&
        (!main.contains(target) ||
          target.closest("button,summary,[contenteditable]"))
      )
        return;
      if (e.key === "/") {
        const input = main.querySelector<HTMLInputElement>(
          'input[type="search"]',
        );
        if (input) {
          e.preventDefault();
          input.focus();
        }
        return;
      }
      const links = Array.from(
        main.querySelectorAll<HTMLAnchorElement>("[data-issue-row] a"),
      );
      const index = links.indexOf(document.activeElement as HTMLAnchorElement);
      if (e.key === " " && index >= 0) {
        const box = links[index]
          ?.closest("[data-issue-row]")
          ?.querySelector<HTMLInputElement>("[data-issue-checkbox]");
        if (box && !box.disabled) {
          e.preventDefault();
          box.click();
        }
      }
      if ((e.key === "j" || e.key === "k") && links.length) {
        e.preventDefault();
        const next =
          index < 0
            ? e.key === "j"
              ? 0
              : links.length - 1
            : Math.min(
                links.length - 1,
                Math.max(0, index + (e.key === "j" ? 1 : -1)),
              );
        const link = links[next]!;
        link.focus({ preventScroll: true });
        link
          .closest("[data-issue-row]")
          ?.scrollIntoView?.({ block: "nearest", behavior: "instant" });
      }
    }
    function keepFocusedRow() {
      const target = document.activeElement;
      if (target instanceof HTMLElement && mainRef.current?.contains(target)) {
        target
          .closest("[data-issue-row]")
          ?.scrollIntoView?.({ block: "nearest", behavior: "instant" });
      }
    }
    window.addEventListener("keydown", shortcuts);
    window.addEventListener("resize", keepFocusedRow);
    return () => {
      window.removeEventListener("keydown", shortcuts);
      window.removeEventListener("resize", keepFocusedRow);
    };
  }, [prefs.shortcuts, holdPreview]);

  const dockNotice = mobile && !readOnly && targets.length > 0;
  // An empty snapshot has no rows to keep alongside a stale-data warning.
  const failedEmptyPoll = !visible.length && signal.stale;
  const warnAboutResults = signal.stale || signal.offline;
  const refreshNotice = failedEmptyPoll ? null : warnAboutResults ? (
    <p role="status" className="queue-signal">
      {signal.offline
        ? "Offline. Results may be stale."
        : "Refresh unavailable. Results may be stale."}{" "}
      <button
        type="button"
        className="button"
        disabled={signal.offline || paused}
        onClick={() => void signal.check()}
      >
        Retry
      </button>
    </p>
  ) : signal.updates ? (
    <div role="status" className="queue-signal">
      <button
        className="button"
        type="button"
        disabled={interactionDisabled || editing}
        onClick={manualRefresh}
      >
        Updates available
      </button>
    </div>
  ) : null;

  const projectName = scopeLabel(context);
  const resultLabel = resultSummary(
    loaded.length,
    visible.length,
    hiddenCount,
    state?.nextCursor != null,
  );
  const aggregate =
    context.scope?.kind === "all" || context.scope?.kind === "set";
  const integrationProject =
    context.scope?.kind === "all" && projects?.length === 1
      ? projects[0]
      : context.owner;
  // Suspend checks during refresh. Only a fresh, still-empty snapshot
  // should trigger another check, never the previous scope or a loaded list.
  const ingest = useIngestState(
    api,
    !preview &&
      !projectNavigation.unavailable &&
      !queue.busy &&
      !queue.failure &&
      !failedEmptyPoll &&
      view !== "archived" &&
      state?.empty === "retention" &&
      integrationProject?.enabled
      ? integrationProject.id
      : undefined,
  );
  const showStatus = (status: "all" | "unresolved") => {
    const next = new URLSearchParams(filters);
    next.set("status", status);
    applyFilters(next);
  };
  const empty = (
    <QueueEmpty
      headingRef={headingRef}
      navigation={projectNavigation}
      context={context}
      filters={filters}
      queue={queue}
      failedPoll={failedEmptyPoll}
      loaded={loaded.length}
      hiddenCount={hiddenCount}
      resultLabel={resultLabel}
      ingest={ingest}
      clearFilters={clearFilters}
      showAll={() => showStatus("all")}
      showOpen={() => showStatus("unresolved")}
      refreshResults={() => void refreshResults()}
      interactionDisabled={interactionDisabled}
    />
  );
  const showScopeNote = projectNavigation.unavailable || !aggregate;
  if (agentView && context.scope) {
    const agentScope = scopeParams(context.scope);
    for (const environment of filters.getAll("environment"))
      agentScope.append("environment", environment);
    return (
      <AppShell navigation={projectNavigation} state={context} system={system}>
        <main id="main-content" className="issues-page">
          <AgentQueueView
            refreshKey={batchGate.abandonedDrains}
            api={api}
            scope={agentScope}
            headingRef={headingRef}
            initialStatus={window.history.state.agentStatus ?? ""}
            initialAfter={window.history.state.agentAfter ?? 0}
            onPageChange={(agentStatus, agentAfter) => {
              window.history.replaceState(
                { ...window.history.state, agentStatus, agentAfter },
                "",
              );
            }}
            onClose={() => window.history.back()}
            onOpen={(item) => {
              if (!item.issueAvailable || !context.scope) return;
              const next = scopeParams(context.scope);
              next.set("issue", String(item.issueId));
              if (item.evidenceAvailable) next.set("event", item.eventId);
              onNavigate("/?" + consoleQuery(next), item.id);
            }}
          />
        </main>
      </AppShell>
    );
  }

  return (
    <AppShell
      navigation={projectNavigation}
      state={context}
      system={system}
      queueStatus={!mobile && context.scope ? refreshNotice : null}
    >
      <main ref={mainRef} id="main-content" className="issues-page">
        {!hasQueue || (projectNavigation.unavailable && !visible.length) ? (
          empty
        ) : (
          <>
            {showScopeNote && context.reason ? (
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
            <header className="issues-heading">
              <p
                className={
                  aggregate
                    ? "project-context aggregate-context"
                    : "project-context"
                }
              >
                <span title={projectName}>{projectName}</span>{" "}
                {aggregate && !projectNavigation.unavailable ? (
                  <span className="scope-guidance">
                    {preview
                      ? "Read only"
                      : "Select one project to make changes"}
                  </span>
                ) : null}
              </p>
              <h1 ref={headingRef} tabIndex={-1}>
                Issues
              </h1>
              {state && visible.length > 0 ? (
                <p className="result-count" id="result-count">
                  {resultLabel}
                </p>
              ) : null}
              <div className="queue-refresh">
                <button
                  className="button"
                  title="Refresh issues"
                  type="button"
                  disabled={!state || !!queue.busy || batchGate.busy || editing}
                  aria-label="Refresh issues"
                  aria-busy={refreshing}
                  onClick={manualRefresh}
                >
                  <svg
                    width="16"
                    height="16"
                    viewBox="0 0 24 24"
                    fill="none"
                    stroke="currentColor"
                    strokeWidth="1.8"
                    aria-hidden="true"
                  >
                    <path d="M20 4v6h-6M4 20v-6h6M20 10a8.5 8.5 0 0 0-15-3M4 14a8.5 8.5 0 0 0 15 3" />
                  </svg>
                </button>
                <select
                  aria-label="Automatic refresh"
                  title="Automatic refresh"
                  value={prefs.refresh}
                  onChange={(e) =>
                    change({ refresh: Number(e.target.value) as Refresh })
                  }
                >
                  {[0, 15, 30, 60, 300].map((n) => (
                    <option key={n} value={n}>
                      {n ? String(n) + " s" : "Off"}
                    </option>
                  ))}
                </select>
              </div>
              {canViewAgentQueue && (
                <button
                  type="button"
                  className="button agent-queue-link"
                  disabled={batchGate.busy || editing}
                  onClick={onAgentQueue}
                >
                  Agent queue
                </button>
              )}
              <SavedViews
                applied={filters}
                open={(next) => onNavigate("/?" + consoleQuery(next))}
              />
            </header>
            {drilldown && (
              <p role="status">
                Dashboard filter: {drilldown}. Includes locally hidden groups.{" "}
                <button type="button" className="button" onClick={clearFilters}>
                  Leave dashboard filter
                </button>
              </p>
            )}
            <FilterBar
              projects={projects}
              bounds={state ? { from: state.from, to: state.to } : undefined}
              onEditing={setEditing}
              onSwitch={(slug, id) =>
                onNavigate(
                  "/?" +
                    consoleQuery(
                      new URLSearchParams({
                        project: slug,
                        status: "all",
                        issueId: id,
                      }),
                    ),
                )
              }
              facets={state?.facets ?? EMPTY_FACETS}
              filters={filters}
              onApply={applyFilters}
              onClear={clearFilters}
            />
            {notice ? (
              <p role="status" className="action-feedback">
                {notice}
              </p>
            ) : null}
            {currentReview && mail && review && (
              <BatchMailDialog
                owner={mail}
                rows={review.rows}
                disabled={interactionDisabled}
                close={() => setReview(null)}
                submit={(approvals) => {
                  setReview(null);
                  void startBatch("enqueue", reviewSingle, { approvals });
                }}
              />
            )}
            <IssueBatchFeedback
              summaryRef={summaryRef}
              feedback={feedback}
              progress={
                progress === null
                  ? null
                  : `${progressLabels[progress.action]}: ${String(progress.completed)} of ${String(progress.total)} processed.`
              }
              refreshFailed={
                refreshFailed && (visible.length > 0 || feedback !== null)
              }
              onRefresh={() => void refreshResults()}
            />
            {batchGate.busy && progress === null ? (
              <p role="status">Waiting for the previous batch to finish.</p>
            ) : null}
            {confirmation !== null && projectName !== null ? (
              <ConfirmDeleteDialog
                owner={activeProjectSlug ?? ""}
                outsideCount={outsideCount(confirmation)}
                eventCount={confirmation.reduce(
                  (sum, target) => sum + target.occurrenceCount,
                  0,
                )}
                batch={{ count: confirmation.length, project: projectName }}
                pending={progress !== null}
                onCancel={cancelConfirmation}
                onConfirm={() => void startBatch("delete")}
              />
            ) : null}
            {archiveFailure ? (
              <p role="alert">
                {archiveFailure === "unverified"
                  ? archiveCheckWarning
                  : "Archive not saved. Check browser storage and try again."}
              </p>
            ) : null}
            {hiddenCount > 0 ? (
              <p className="archive-note">
                Hidden on this browser. Events and notifications continue.
              </p>
            ) : null}
            {!visible.length && !queryProblem && !(refreshFailed && feedback)
              ? empty
              : null}
            {state !== null && visible.length > 0 ? (
              <div
                role={mobile ? "region" : "table"}
                className={"issue-results" + (readOnly ? " read-only" : "")}
                aria-label="Issues"
                aria-describedby="result-count"
              >
                <IssueSelectionToolbar
                  mobile={mobile}
                  refreshNotice={dockNotice ? refreshNotice : null}
                  readOnly={readOnly}
                  dateLabel={
                    (filters.get("sort")?.startsWith("first-")
                      ? "First seen"
                      : "Last seen") +
                    (loaded.some(
                      (item) => item.matchingCount !== item.occurrenceCount,
                    )
                      ? " · matching"
                      : "")
                  }
                  displayed={eligible.length}
                  selected={targets.length}
                  resolvable={resolvable}
                  cancelsTasks={targets.some(
                    (row) =>
                      row.status === "unresolved" &&
                      activeAgentTask(row.agentStatus),
                  )}
                  sendable={sendable}
                  onSend={() => void startBatch("enqueue")}
                  reopenOutsideCount={outsideCount(
                    targets.filter((row) => row.status === "resolved"),
                  )}
                  archivable={
                    targets.filter(
                      (row) =>
                        row.status === "unresolved" &&
                        !archive.has(archiveKey(row)),
                    ).length
                  }
                  restorable={
                    targets.filter(
                      (row) =>
                        row.status === "unresolved" &&
                        archive.has(archiveKey(row)),
                    ).length
                  }
                  onArchive={setArchive}
                  disabled={interactionDisabled}
                  onToggleAll={() =>
                    setSelected(
                      targets.length === eligible.length
                        ? new Map()
                        : new Map(eligible.map((item) => [item.id, item])),
                    )
                  }
                  onClear={() => setSelected(new Map())}
                  onResolve={() => void startBatch("resolve")}
                  onReopen={() => void startBatch("reopen")}
                  matchingCount={targets.reduce(
                    (sum, row) => sum + row.matchingCount,
                    0,
                  )}
                  eventCount={targets.reduce(
                    (sum, row) => sum + row.occurrenceCount,
                    0,
                  )}
                  onDelete={() => setConfirmation(targets)}
                />
                {visible.map((issue) => (
                  <IssueRow
                    key={issue.id}
                    issue={issue}
                    variant={mobile ? "card" : "table"}
                    selection={selectionFor(issue)}
                    onSend={
                      !readOnly &&
                      api.changeAgentTask &&
                      canEnqueue(issue) &&
                      eligible.includes(issue)
                        ? () => void startBatch("enqueue", issue)
                        : undefined
                    }
                    filters={detailFilters}
                    onNavigate={(path) => visit(path, issue.id)}
                    onPreview={openPreview}
                    onLeave={leavePreview}
                    archived={archive.has(archiveKey(issue))}
                    chartFrom={state.chartFrom}
                    chartTo={state.chartTo}
                    serverTime={
                      source === "fixture"
                        ? state.first.serverTime
                        : (signal.serverTime ?? state.serverTime)
                    }
                  />
                ))}
                {peek && visible.includes(peek.row) ? (
                  <QuickLook
                    key={String(peek.row.id) + peek.row.matchingEventId}
                    api={api}
                    row={peek.row}
                    anchor={peek.anchor}
                    dismiss={dismissPreview}
                    hold={holdPreview}
                    leave={leavePreview}
                  />
                ) : null}
              </div>
            ) : null}
            {queue.failure === "restart" ? (
              <div className="pagination-error" role="alert">
                <p>
                  These results have changed. Restart to load the current queue.
                </p>
                <button
                  className="button"
                  disabled={interactionDisabled}
                  type="button"
                  onClick={() => {
                    setSelected(new Map());
                    setConfirmation(null);
                    void queue.restart();
                  }}
                >
                  Restart
                </button>
              </div>
            ) : loadMoreError ? (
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
            ) : !visible.length || !state?.nextCursor ? null : (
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
            {mobile && !dockNotice ? refreshNotice : null}
          </>
        )}
      </main>
    </AppShell>
  );
}

function defaultFilters(): URLSearchParams {
  const filters = viewParams(new URLSearchParams(window.location.search), true);
  if (filters.size === 0) return filters;
  // Keep the legacy single-value fallback without collapsing repeated keys.
  if (
    !filters.has("status") ||
    (filters.getAll("status").length === 1 && statusProblem(filters))
  ) {
    filters.set("status", "unresolved");
  }
  const sort = filters.get("sort");
  if (sort === "last-desc" || issueSort(sort) === "last-desc") {
    filters.delete("sort");
  }
  filters.delete("cursor");
  filters.delete("issue");
  filters.delete("event");
  updateQuery(filters, true);
  return filters;
}

function updateQuery(filters: URLSearchParams, preserve = false): void {
  const query = consoleQuery(filters, window.location.search);
  window.history.replaceState(
    preserve ? window.history.state : {},
    "",
    `${window.location.pathname}${query.length === 0 ? "" : `?${query}`}`,
  );
}
