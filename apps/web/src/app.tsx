import { useBatchGate } from "./use-batch-gate.js";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { createApiClient, type OperatorApi } from "./api/client.js";
import { IssueDetail } from "./routes/issue-detail.js";
import { IssueList } from "./routes/issue-list.js";
import "./styles/tokens.css";
import "./styles/app.css";

interface AppProps {
  readonly api?: OperatorApi;
  readonly readOnly?: boolean;
}

const SENTRY_ISSUE_PATH =
  /^\/organizations\/[^/]+\/issues\/([1-9]\d*)\/(?:events\/([^/]+)\/)?$/u;

interface LocationState {
  readonly pathname: string;
  readonly search: string;
}

interface IssueRoute {
  readonly issueId: number;
  readonly eventId: string | undefined;
  readonly returnPath: string | undefined;
}

export function App({ api: suppliedApi, readOnly = false }: AppProps) {
  const batchGate = useBatchGate();
  const { invalidate } = batchGate;
  const api = useMemo(() => suppliedApi ?? createApiClient(), [suppliedApi]);
  const [location, setLocation] = useState(readLocation);
  const focusOnRoute = useRef(issueRoute(location) !== null);
  const headingRef = useCallback((heading: HTMLHeadingElement | null): void => {
    if (heading === null || !focusOnRoute.current) return;
    focusOnRoute.current = false;
    heading.focus({ preventScroll: true });
  }, []);

  useEffect(() => {
    const navigate = (): void => {
      invalidate();
      focusOnRoute.current = true;
      setLocation(readLocation());
    };
    window.addEventListener("popstate", navigate);
    return () => window.removeEventListener("popstate", navigate);
  }, [invalidate]);

  const navigate = (next: string): void => {
    invalidate();
    window.history.pushState({}, "", next);
    focusOnRoute.current = true;
    setLocation(readLocation());
    if (!navigator.userAgent.includes("jsdom")) {
      window.scrollTo({ top: 0, behavior: "instant" });
    }
  };

  const route = issueRoute(location);
  return (
    <>
      <a className="skip-link" href="#main-content">
        Skip to main content
      </a>
      {route === null ? (
        <IssueList
          key={location.search}
          api={api}
          batchGate={batchGate}
          readOnly={readOnly}
          headingRef={headingRef}
          onNavigate={navigate}
        />
      ) : (
        <IssueDetail
          key={`${String(route.issueId)}:${route.eventId ?? ""}`}
          api={api}
          issueId={route.issueId}
          requestedEventId={route.eventId}
          returnPath={route.returnPath}
          headingRef={headingRef}
          readOnly={readOnly}
          onNavigate={navigate}
        />
      )}
    </>
  );
}

function readLocation(): LocationState {
  return {
    pathname: window.location.pathname,
    search: window.location.search,
  };
}

function issueRoute(location: LocationState): IssueRoute | null {
  const sentryMatch = location.pathname.match(SENTRY_ISSUE_PATH);
  if (sentryMatch?.[1] !== undefined) {
    return {
      issueId: Number(sentryMatch[1]),
      eventId: decodePathSegment(sentryMatch[2]),
      returnPath: undefined,
    };
  }
  if (location.pathname !== "/") return null;
  const query = new URLSearchParams(location.search);
  const issueId = query.get("issue");
  if (issueId === null || !/^[1-9]\d*$/u.test(issueId)) return null;
  const eventId = query.get("event") ?? undefined;
  query.delete("issue");
  query.delete("event");
  query.delete("cursor");
  const returnPath = query.has("project") ? `/?${query.toString()}` : undefined;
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
