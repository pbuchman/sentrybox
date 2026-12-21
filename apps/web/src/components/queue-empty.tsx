import type { ReactNode, Ref } from "react";
import type { ScopeState } from "../project-scope.js";
import type { Queue } from "../use-issue-page.js";
import type { ProjectNavigation } from "../use-project-catalogue.js";
import { Icon } from "./icons.js";
import {
  IntegrationInstructions,
  type useIngestState,
} from "./integration-guide.js";
import { ProjectPicker } from "./project-picker.js";

interface QueueEmptyProps {
  readonly headingRef: Ref<HTMLHeadingElement>;
  readonly navigation: ProjectNavigation;
  readonly context: ScopeState;
  readonly filters: URLSearchParams;
  readonly queue: Queue;
  readonly failedPoll: boolean;
  readonly loaded: number;
  readonly hiddenCount: number;
  readonly resultLabel: string;
  readonly ingest: ReturnType<typeof useIngestState>;
  readonly clearFilters: () => void;
  readonly showAll: () => void;
  readonly showOpen: () => void;
  readonly refreshResults: () => void;
  readonly interactionDisabled: boolean;
}

export function QueueEmpty(props: QueueEmptyProps): ReactNode {
  const {
    headingRef,
    navigation,
    context,
    filters,
    queue,
    failedPoll,
    loaded,
    hiddenCount,
    resultLabel,
    ingest,
    clearFilters,
    showAll,
    showOpen,
    refreshResults,
    interactionDisabled,
  } = props;
  const { items, unavailable, onRetry } = navigation;

  if (unavailable) {
    return (
      <section
        className="project-chooser"
        role="alert"
        aria-labelledby="catalogue-error"
      >
        <h1 id="catalogue-error" ref={headingRef} tabIndex={-1}>
          Projects are unavailable
        </h1>
        <p>
          {items
            ? context.reason
            : "SentryBox could not reach the private project catalog."}
        </p>
        <button
          className="button button-primary"
          type="button"
          onClick={onRetry}
        >
          Retry
        </button>
      </section>
    );
  }
  if (!items) {
    return (
      <section
        className="project-chooser"
        role="status"
        aria-label="Loading projects…"
      >
        <Icon name="box" size={38} />
        <p>Loading projects…</p>
      </section>
    );
  }
  if (!context.scope && (filters.has("project") || filters.has("scope"))) {
    const missing = filters
      .getAll("project")
      .find((slug) => !items.some((project) => project.slug === slug));
    return (
      <section className="project-chooser first-project">
        <h1 ref={headingRef} tabIndex={-1}>
          Project unavailable
        </h1>
        <p>
          {missing ? (
            <>
              The project <strong>{missing}</strong> is not in this catalog.
            </>
          ) : (
            "The link contains an invalid project selection."
          )}
        </p>
        <ProjectPicker
          navigation={navigation}
          scope={null}
          apply={navigation.apply}
          variant="primary"
        />
        {items.length === 0 ? (
          <button type="button" className="button" onClick={onRetry}>
            Refresh projects
          </button>
        ) : null}
      </section>
    );
  }
  if (!items.length)
    return <FirstProject navigation={navigation} headingRef={headingRef} />;
  if (
    !context.scope ||
    (context.scope.kind === "all" && !items.some((project) => project.enabled))
  ) {
    return (
      <section className="project-chooser">
        <Icon name="box" size={42} />
        <h1 ref={headingRef} tabIndex={-1}>
          No active projects
        </h1>
        <p>Select a disabled project to view its issues in read-only mode.</p>
        <div className="project-choice-list">
          {items.map((project) => (
            <button
              key={project.id}
              type="button"
              onClick={() =>
                navigation.apply({ kind: "single", slug: project.slug })
              }
            >
              <span className="project-avatar" aria-hidden="true">
                {Array.from(project.name)[0]?.toUpperCase()}
              </span>
              <span>{project.name} (disabled)</span>
            </button>
          ))}
        </div>
      </section>
    );
  }

  const { page, failure, busy, restart, loadMore } = queue;
  // Pagination errors already offer an explicit retry or restart on the list.
  if (failure === "more" || failure === "restart") return null;
  if (failure || (failedPoll && !busy)) {
    return (
      <div
        className="empty-state state-error"
        role="alert"
        aria-labelledby="queue-error"
      >
        <h2 id="queue-error">Unable to load issues</h2>
        <p>Check the private deployment connection and try again.</p>
        <button
          className="button button-primary"
          type="button"
          onClick={
            failure === "initial" ? () => void restart() : refreshResults
          }
        >
          Retry
        </button>
      </div>
    );
  }
  if (!page || busy === "initial" || busy === "refresh") {
    return (
      <div
        className="issue-skeleton"
        role="status"
        aria-label="Loading issues…"
      >
        <span>Loading issues…</span>
        {[1, 2, 3, 4].map((row) => (
          <span key={row} className="skeleton-row" aria-hidden="true" />
        ))}
      </div>
    );
  }

  function result(
    title: string,
    action: string,
    onClick: () => void,
    content?: ReactNode,
  ) {
    return (
      <div className="empty-state">
        <p>{resultLabel}</p>
        <h2>{title}</h2>
        {content}
        <button
          className="button button-primary"
          type="button"
          onClick={onClick}
        >
          {action}
        </button>
        {page?.nextCursor ? (
          <button
            className="button"
            type="button"
            disabled={busy === "more" || interactionDisabled}
            onClick={() => void loadMore()}
          >
            {busy === "more" ? "Loading…" : "Load more"}
          </button>
        ) : null}
      </div>
    );
  }

  const status = filters.get("status");
  if (status === "unresolved" && loaded > 0 && hiddenCount === loaded)
    return result(
      "Loaded issues are hidden on this browser",
      "Show all",
      showAll,
    );
  if (status === "archived")
    return result(
      "No hidden issues in these results",
      "Show open issues",
      loaded ? showOpen : clearFilters,
    );
  if (page.empty === "retention") {
    switch (ingest.state) {
      case "checking":
        return (
          <p role="status" aria-label="Checking integration…">
            Checking integration…
          </p>
        );
      case "failed":
        return (
          <div
            className="empty-state state-error"
            role="alert"
            aria-labelledby="integration-error"
          >
            <h2 id="integration-error">Unable to verify integration</h2>
            <button className="button" type="button" onClick={ingest.check}>
              Retry
            </button>
          </div>
        );
      case "waiting":
        return result(
          "Waiting for your first event",
          "Check again",
          refreshResults,
          <IntegrationInstructions />,
        );
      default:
        return result(
          "No events in the retention period",
          "Check again",
          refreshResults,
        );
    }
  }
  if (page.empty === "resolved")
    return result("No open issues", "Show all", showAll);
  return result(
    "No issues match these filters",
    "Clear filters",
    clearFilters,
    <p>Clear filters to return to open issues.</p>,
  );
}

function FirstProject({
  headingRef,
  navigation,
}: {
  readonly headingRef: QueueEmptyProps["headingRef"];
  readonly navigation: ProjectNavigation;
}) {
  const { onCreate, onRetry } = navigation;
  return (
    <section className="project-chooser first-project">
      <Icon name="box" size={42} />
      <h1 ref={headingRef} tabIndex={-1}>
        {onCreate ? "Connect your first application" : "No projects available"}
      </h1>
      {onCreate ? (
        <>
          <p>
            Create a project for your staging backend, then send a test error.
            You’ll need a provisioning token from your installation operator.
          </p>
          <button
            type="button"
            className="button button-primary"
            onClick={(event) => onCreate(event.currentTarget)}
          >
            Create project
          </button>
          <IntegrationInstructions />
        </>
      ) : (
        <>
          <p>
            Ask your installation operator to create a project, then refresh
            this list.
          </p>
          <button type="button" className="button" onClick={onRetry}>
            Refresh projects
          </button>
        </>
      )}
    </section>
  );
}
