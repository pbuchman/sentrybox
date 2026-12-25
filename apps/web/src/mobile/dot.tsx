import { Glyph } from "./glyph.js";
import { createContext, useContext } from "react";
import type { OperatorApi, Project } from "../api/client.js";
import type { DotDetail, DotSummary } from "../api/dotmail.js";
import { validValidator } from "../api/operator-contract.js";
import { DotAssignment, type DotTarget } from "../components/dot-assignment.js";
import { useActiveMail } from "../components/dotmail-context.js";
import {
  canAssignDot,
  resolveScope,
  scopeParams,
  type ScopeState,
} from "../project-scope.js";

export const DotScope = createContext<{
  api: OperatorApi;
  scope: ScopeState;
  retry(): void;
} | null>(null);

export function MobileDot({
  project,
  issueId,
  selection,
  detail,
  onChange,
}: {
  project: Project;
  issueId: number;
  selection: Pick<DotTarget, "eventId" | "environment" | "validator"> | null;
  detail: DotSummary | DotDetail | undefined;
  onChange(): void;
}) {
  const context = useContext(DotScope);
  const mail = useActiveMail();
  if (!mail || !context || !canAssignDot(context.scope, project, true, false))
    return null;
  return (
    <div className="sb-dot">
      <DotAssignment
        assignLabel={
          <>
            <Glyph name="sparkles" size={16} />
            Assign to Dot
          </>
        }
        assignedLabel={
          <>
            <Glyph name="check" size={16} />
            Assigned to Dot
          </>
        }
        detail={detail ?? null}
        target={
          selection && validValidator(selection.validator)
            ? {
                ...selection,
                projectId: Number(project.id),
                projectName: project.name,
                issueId,
                bindingVersion: mail.connection.bindingVersion,
              }
            : null
        }
        verifyProject={async (signal) => {
          // The native request has its own deadline. Pass the dialog signal
          // directly so this works on WebViews without AbortSignal.any.
          const selected = context.scope.scope;
          if (!selected) return false;
          const { items } = await context.api.listProjects(signal);
          const fresh = resolveScope(scopeParams(selected), items, null);
          const allowed = canAssignDot(fresh, project, true, false);
          if (!allowed && !signal.aborted) context.retry();
          return allowed;
        }}
        onChange={onChange}
      />
    </div>
  );
}
