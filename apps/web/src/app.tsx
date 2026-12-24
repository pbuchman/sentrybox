import { DotmailProvider } from "./components/dotmail-context.js";
import { AccountSettings } from "./components/account-settings.js";
import { readReturnPoint } from "./return-point.js";
import { consoleQuery } from "./issue-query.js";
import { scopeParams, scopeSlugs, type Scope } from "./project-scope.js";
import {
  PreferencesContext,
  usePreferenceState,
  type AccountPreferencePort,
  type Source,
} from "./preferences.js";
import { flushSync } from "react-dom";
import { useBatchGate } from "./use-batch-gate.js";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { createApiClient, type OperatorApi } from "./api/client.js";
import type { Viewer } from "./api/session.js";
import { AccountContext } from "./components/account-menu.js";
import { ProjectScroll } from "./components/app-shell.js";
import { CreateProjectDialog } from "./components/create-project-dialog.js";
import {
  useProjectCatalogue,
  useProjectCounts,
  type ProjectNavigation,
} from "./use-project-catalogue.js";
import { AgentTaskDetail, IssueDetail } from "./routes/issue-detail.js";
import { IssueList } from "./routes/issue-list.js";
import "./styles/tokens.css";
import "./styles/app.css";

interface AppProps {
  readonly viewer?: Viewer | null;
  readonly accountPreferences?: AccountPreferencePort;
  readonly logout?: (all: boolean) => Promise<void>;
  readonly api?: OperatorApi;
  readonly source?: Source;
  readonly readOnly?: boolean;
}

const SENTRY_ISSUE_PATH =
  /^\/organizations\/[^/]+\/issues\/([1-9]\d*)\/(?:events\/([^/]+)\/)?$/u;

interface LocationState {
  readonly pathname: string;
  readonly search: string;
}

interface AgentTaskRoute {
  readonly agentTaskId: number | null;
}

interface IssueRoute {
  readonly issueId: number;
  readonly eventId: string | undefined;
  readonly returnPath: string | undefined;
}

export function App(props: AppProps) {
  const projectScroll = useRef(0);
  const logoutPending = useRef(false);
  const [leaving, setLeaving] = useState<{
    all: boolean;
    failed: boolean;
  } | null>(null);
  async function logout(all: boolean) {
    if (!props.logout || logoutPending.current) return;
    logoutPending.current = true;
    setLeaving({ all, failed: false });
    try {
      await props.logout(all);
    } catch {
      logoutPending.current = false;
      setLeaving({ all, failed: true });
    }
  }
  if (leaving) {
    return (
      <main className="standalone-state">
        {leaving.failed ? (
          <>
            <p role="alert">Sign-out could not be confirmed</p>
            <p>
              {leaving.all
                ? "Retry logging out of SentryBox on all devices."
                : "Retry logging out of this session."}
            </p>
            <button
              type="button"
              className="button"
              onClick={() => void logout(leaving.all)}
            >
              Retry
            </button>
          </>
        ) : (
          <p role="status">Signing out…</p>
        )}
      </main>
    );
  }
  return (
    <AccountContext
      value={props.logout ? { viewer: props.viewer ?? null, logout } : null}
    >
      <ProjectScroll value={projectScroll}>
        <DotmailProvider
          key={
            props.accountPreferences?.accountKey ??
            props.viewer?.email ??
            props.source ??
            "live"
          }
          api={props.logout && !props.readOnly ? props.api?.dotmail : undefined}
        >
          <Application key={props.source ?? "live"} {...props} />
        </DotmailProvider>
      </ProjectScroll>
    </AccountContext>
  );
}

function Application({
  api: suppliedApi,
  logout,
  accountPreferences,
  readOnly = false,
  source = "live",
}: AppProps) {
  const preferences = usePreferenceState(source, accountPreferences);
  const batchGate = useBatchGate();
  const { invalidate } = batchGate;
  const api = useMemo(() => suppliedApi ?? createApiClient(), [suppliedApi]);
  const [listMessage, setListMessage] = useState<string | null>(null);
  const [location, setLocation] = useState(readLocation);
  const [settings, setSettings] = useState(
    () => !!logout && isSettings(location),
  );
  function closeSettings() {
    setSettings(false);
    if (isSettings(readLocation()))
      window.history.replaceState(window.history.state, "", "/");
  }
  // Route transitions invalidate timers even when navigating back to a URL
  // equal to the initial URL of this mounted list. Applying a filter stays local.
  const [navigationId, setNavigationId] = useState(0);
  const [projectTrigger, setProjectTrigger] =
    useState<HTMLButtonElement | null>(null);
  const catalogue = useProjectCatalogue(api);
  const canCreate = !readOnly && catalogue.enabled;
  function applyScope(scope: Scope) {
    const next = scopeParams(scope);
    const slugs = scopeSlugs(scope);
    preferences.change(({ recent }) => ({
      lastScope: next.toString(),
      recent: [...new Set([...slugs, ...recent])].slice(0, 12),
    }));
    next.set("status", "unresolved");
    navigate("/?" + consoleQuery(next));
  }
  const [countRevision, setCountRevision] = useState(0);
  const invalidateCounts = useCallback(() => {
    setCountRevision((previous) => previous + 1);
  }, []);
  const projectNavigation: ProjectNavigation = {
    counts: useProjectCounts(
      api.projectCounts,
      countRevision,
      catalogue.unavailable ? null : catalogue.items,
    ),
    invalidateCounts,
    apply: applyScope,
    items: catalogue.items,
    unavailable: catalogue.unavailable,
    onCreate: canCreate ? setProjectTrigger : undefined,
    onRetry: catalogue.retry,
  };
  const dismissCreate = (): void => {
    setProjectTrigger(null);
    requestAnimationFrame(() => {
      if (projectTrigger?.isConnected) projectTrigger.focus();
      else document.querySelector<HTMLElement>("#main-content h1")?.focus();
    });
  };
  const focusOnRoute = useRef(issueRoute(location) !== null);
  const headingRef = useCallback((heading: HTMLHeadingElement | null): void => {
    if (heading === null || !focusOnRoute.current) return;
    focusOnRoute.current = false;
    heading.focus({ preventScroll: true });
  }, []);

  useEffect(() => {
    const navigate = (): void => {
      setListMessage(null);
      setProjectTrigger(null);
      invalidate();
      focusOnRoute.current = true;
      setSettings(!!logout && isSettings(readLocation()));
      setLocation(readLocation());
      setNavigationId((id) => id + 1);
    };
    const clearBeforePageCache = (): void => {
      // A cached document can otherwise restore the still-mounted dialog.
      flushSync(() => setProjectTrigger(null));
    };
    const scrollMode = window.history.scrollRestoration;
    window.history.scrollRestoration = "manual";
    window.addEventListener("popstate", navigate);
    window.addEventListener("pagehide", clearBeforePageCache);
    return () => {
      window.history.scrollRestoration = scrollMode;
      window.removeEventListener("popstate", navigate);
      window.removeEventListener("pagehide", clearBeforePageCache);
    };
  }, [invalidate, logout]);

  const navigate = (
    next: string,
    returnTo?: string,
    message?: string,
    taskId?: number,
  ): void => {
    setListMessage(message ?? null);
    setProjectTrigger(null);
    invalidate();
    const point = readReturnPoint();
    const target = new URL(next, window.location.href);
    const issue = target.searchParams.get("issue");
    const fromAgentQueue = window.history.state?.agentQueue === true;
    const eventId = target.searchParams.get("event");
    if (
      issue &&
      !returnTo &&
      (fromAgentQueue || (point && issue === String(point.id)))
    ) {
      window.history.pushState(
        {
          fromQueue: true,
          ...(fromAgentQueue ? { fromAgentQueue } : { asOf: point?.asOf }),
          ...(fromAgentQueue &&
            taskId &&
            eventId && {
              agentEvidence: { taskId, issueId: Number(issue), eventId },
            }),
          returnTo: window.location.pathname + window.location.search,
        },
        "",
        next,
      );
    } else if (
      issue &&
      returnTo &&
      window.history.state?.fromQueue === true &&
      issue === new URLSearchParams(window.location.search).get("issue")
    ) {
      window.history.replaceState(
        { ...window.history.state, returnTo },
        "",
        next,
      );
    } else window.history.pushState(returnTo ? { returnTo } : {}, "", next);
    showRoute();
  };

  function openAgentQueue() {
    // Keep filters in the list URL. Only project and environment scope
    // belong to the agent API, and task state stays in this history entry.
    window.history.pushState({ agentQueue: true }, "");
    invalidate();
    setListMessage(null);
    showRoute();
  }

  function showRoute() {
    setSettings(false);
    focusOnRoute.current = true;
    setLocation(readLocation());
    setNavigationId((id) => id + 1);
    if (!navigator.userAgent.includes("jsdom"))
      window.scrollTo({ top: 0, behavior: "instant" });
  }

  const route = issueRoute(location);
  return (
    <PreferencesContext value={preferences}>
      {settings && <AccountSettings section="django" onClose={closeSettings} />}
      {preferences.library.enabled && preferences.library.problem && (
        <p role="status" className="standalone-state">
          {preferences.library.problem}{" "}
          <button
            type="button"
            className="button"
            disabled={preferences.library.busy}
            onClick={preferences.library.retry}
          >
            {preferences.library.draft
              ? "Retry library draft"
              : "Refresh library"}
          </button>{" "}
          {preferences.library.draft && (
            <button
              type="button"
              className="button"
              disabled={preferences.library.busy}
              onClick={preferences.library.discard}
            >
              Discard library draft
            </button>
          )}
        </p>
      )}
      <a className="skip-link" href="#main-content">
        Skip to main content
      </a>
      {route === null ? (
        <IssueList
          listMessage={listMessage}
          key={navigationId}
          api={api}
          projectNavigation={projectNavigation}
          batchGate={batchGate}
          readOnly={readOnly}
          headingRef={headingRef}
          onNavigate={(path, taskId) =>
            navigate(path, undefined, undefined, taskId)
          }
          onAgentQueue={openAgentQueue}
        />
      ) : "agentTaskId" in route ? (
        <AgentTaskDetail
          key={navigationId}
          api={api}
          taskId={route.agentTaskId}
          batchGate={batchGate}
          projectNavigation={projectNavigation}
          headingRef={headingRef}
          readOnly={readOnly}
          onNavigate={navigate}
        />
      ) : (
        <IssueDetail
          batchGate={batchGate}
          key={navigationId}
          api={api}
          projectNavigation={projectNavigation}
          issueId={route.issueId}
          requestedEventId={route.eventId}
          returnPath={route.returnPath}
          headingRef={headingRef}
          readOnly={readOnly}
          onNavigate={navigate}
        />
      )}
      {projectTrigger !== null ? (
        <CreateProjectDialog
          api={api}
          canCreate={canCreate}
          onCreated={catalogue.mergeCreated}
          onReceived={invalidateCounts}
          onDismiss={dismissCreate}
          onOpenProject={(slug) => applyScope({ kind: "single", slug })}
        />
      ) : null}
    </PreferencesContext>
  );
}

function isSettings({ pathname, search }: LocationState) {
  return pathname === "/" && search === "?settings=django";
}

function readLocation(): LocationState {
  return {
    pathname: window.location.pathname,
    search: window.location.search,
  };
}

function issueRoute(
  location: LocationState,
): IssueRoute | AgentTaskRoute | null {
  const query = new URLSearchParams(location.search);
  const task = query.get("agentTask");
  if (task !== null) {
    // A broken task link must never fall through to an issue or a saved view.
    const valid =
      location.pathname === "/" &&
      query.size === 1 &&
      /^[1-9]\d*$/u.test(task) &&
      Number.isSafeInteger(Number(task));
    return { agentTaskId: valid ? Number(task) : null };
  }
  const sentryMatch = location.pathname.match(SENTRY_ISSUE_PATH);
  if (sentryMatch?.[1] !== undefined) {
    return {
      issueId: Number(sentryMatch[1]),
      eventId: decodePathSegment(sentryMatch[2]),
      returnPath: undefined,
    };
  }
  if (location.pathname !== "/") return null;
  const issueId = query.get("issue");
  if (issueId === null || !/^[1-9]\d*$/u.test(issueId)) return null;
  const eventId = query.get("event") ?? undefined;
  query.delete("issue");
  query.delete("event");
  query.delete("cursor");
  query.delete("asOf");
  const stored: unknown = window.history.state?.returnTo;
  const returnPath =
    typeof stored === "string" && stored.startsWith("/?")
      ? stored
      : query.has("project") || query.has("scope")
        ? "/?" + consoleQuery(query, location.search)
        : undefined;
  return { issueId: Number(issueId), eventId, returnPath };
}

function decodePathSegment(value: string | undefined): string | undefined {
  if (value === undefined) return undefined;
  try {
    return decodeURIComponent(value);
  } catch {
    return value;
  }
}
