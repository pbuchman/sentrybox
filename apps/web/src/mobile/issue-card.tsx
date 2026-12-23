import { ageText, cardTitle, type Highlight } from "./dashboard-model.js";
import { Environment } from "./environment.js";
import { Glyph } from "./glyph.js";
import type { MobileRoute } from "./navigation.js";
import { ProjectName } from "./project-name.js";

const causeLabel = { created: "New", regressed: "Reopened" };

export function IssueCard({
  issue,
  projectName,
  hidden,
  nowMs,
  navigate,
}: {
  issue: Highlight;
  projectName: string | null;
  hidden: boolean;
  nowMs: number;
  navigate: (route: MobileRoute) => void;
}) {
  const occurrenceLabel =
    issue.matchingCount === 1 ? "occurrence" : "occurrences";
  return (
    <button
      type="button"
      className="sb-quiet sb-issue-card"
      onClick={() =>
        navigate({
          kind: "detail",
          project: issue.project,
          issueId: issue.id,
          eventId: issue.matchingEventId,
        })
      }
    >
      <span className="sb-issue-card-content">
        <span className="sb-issue-card-meta">
          <span className="sb-level" data-level={issue.matchingLevel}>
            {issue.matchingLevel}
          </span>
          <span>
            <Environment name={issue.environment} />
          </span>
          <b>{issue.status === "resolved" ? "Resolved" : "Open"}</b>
          {issue.cause && (
            <b className="sb-issue-card-cause" data-cause={issue.cause}>
              {causeLabel[issue.cause]}
            </b>
          )}
        </span>
        <b className="sb-issue-card-title">{cardTitle(issue.title)}</b>
        {projectName !== null && <ProjectName compact name={projectName} />}
        <span className="sb-issue-card-meta">
          <span>{issue.service || "Unknown service"}</span>
          <span>#{issue.id}</span>
          {hidden && <span>Hidden here</span>}
        </span>
        <span className="sb-issue-card-meta">
          <b>
            {issue.matchingCount} {occurrenceLabel}
          </b>
          <time
            dateTime={issue.lastMatchingAt}
            aria-label={
              "Last received " + ageText(issue.lastMatchingAt, nowMs, "spoken")
            }
          >
            Last received {ageText(issue.lastMatchingAt, nowMs)}
          </time>
        </span>
      </span>
      <Glyph name="next" size={18} />
    </button>
  );
}
