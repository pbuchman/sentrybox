import { MobileDot } from "./dot.js";
import type { ProjectEntry } from "../api/project-contract.js";
import {
  ageText,
  cardTitle,
  utcText,
  type Highlight,
} from "./dashboard-model.js";
import { Environment } from "./environment.js";
import { Glyph } from "./glyph.js";
import type { MobileRoute } from "./navigation.js";
import { ProjectName } from "./project-name.js";

const causeLabel = { created: "New", regressed: "Reopened" };

export function issueDestination(issue: Highlight): MobileRoute {
  return {
    kind: "detail",
    project: issue.project,
    issueId: issue.id,
    eventId: issue.matchingEventId,
  };
}

export function IssueCard({
  issue,
  project,
  refreshDot,
  projectName,
  hidden,
  nowMs,
  navigate,
}: {
  issue: Highlight;
  project: ProjectEntry | undefined;
  refreshDot: (() => void) | null;
  projectName: string | null;
  hidden: boolean;
  nowMs: number;
  navigate(route: MobileRoute): void;
}) {
  return (
    <>
      <button
        type="button"
        className="sb-quiet sb-issue-card"
        onClick={() => navigate(issueDestination(issue))}
      >
        <span className="sb-issue-card-content">
          <span className="sb-issue-card-meta">
            <span className="sb-level" data-level={issue.matchingLevel}>
              {issue.matchingLevel}
            </span>
            <b>#{issue.id}</b>
            <b className={issue.cause ? "sb-visually-hidden" : undefined}>
              {issue.status === "resolved" ? "Resolved" : "Open"}
            </b>
            {issue.cause && (
              <b className="sb-issue-card-cause">{causeLabel[issue.cause]}</b>
            )}
            <time dateTime={issue.lastMatchingAt}>
              {utcText(issue.lastMatchingAt).slice(11)}
            </time>
          </span>
          <b className="sb-issue-card-title">{cardTitle(issue.title)}</b>
          {projectName !== null && <ProjectName compact name={projectName} />}
          <span className="sb-issue-card-meta">
            <span>{issue.service || "Unknown service"}</span>
            <span>
              Env: <Environment name={issue.environment} />
            </span>
            {hidden && <b>Hidden here</b>}
          </span>
          <span className="sb-issue-card-meta">
            <span>
              {issue.matchingCount}{" "}
              {issue.matchingCount === 1 ? "event" : "events"} · 24h
            </span>
            <time
              dateTime={issue.lastMatchingAt}
              aria-label={
                "Last received " +
                ageText(issue.lastMatchingAt, nowMs, "spoken")
              }
            >
              {ageText(issue.lastMatchingAt, nowMs)}
            </time>
          </span>
        </span>
        <Glyph name="next" size={18} />
      </button>
      {refreshDot && project && (
        <MobileDot
          project={issue.row?.project ?? project}
          issueId={issue.id}
          detail={issue.dot}
          selection={
            issue.status === "unresolved" && issue.row
              ? {
                  eventId: issue.matchingEventId,
                  environment: issue.environment,
                  validator: issue.row.validator,
                }
              : null
          }
          onChange={refreshDot}
        />
      )}
    </>
  );
}
