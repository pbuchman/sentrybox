import { redactValue } from "@sentrybox/protocol";
import { z } from "zod";
import { badRequest, conflict } from "../api/query.js";
import {
  eventSummaryColumns,
  type EventSummaryRow,
} from "../api/read-model.js";
import type { ErrorHubDatabase } from "../storage/database.js";

// Check the original strings before escaping. Redaction here would make the
// approved text differ from the evidence or the operator's instructions.
const sensitive =
  /(?:^|[^a-z0-9])(?:bearer|password|passwd|secret|token|api[_-]?key|authorization|cookie|credentials?|session(?:[_-]?id)?|(?:user|account)[_-]?id|pesel|hasło|haslo)(?![a-z0-9])|\[redacted|\d(?:[ ().+-]*\d){8}/iu;
// Labelled values are sensitive even when the value is a short plain word.
// Keep generic failures such as "Account lookup failed" usable.
const accountLabel =
  /(?:^|[^\p{L}\p{N}])(?:(?:user|account)(?:[ _-]?name)?|login|konto|u[żz]ytkownik|nazwa\s+(?:u[żz]ytkownika|konta))["'*\]]*\s*(?:[:–—]|-\s)/iu;
const token =
  /(?:^|[^a-z0-9])(?:sk[-_]|gh[pousr][_-]|github_pat_|AKIA|AIza|xox[baprs]-|eyJ)[\w-]{6,}|\b(?=[\w-]{24,}\b)(?=[\w-]*\d)(?=[\w-]*[a-z])[\w-]+/iu;
const linkOrPath =
  /[@/\\=<>]|[\p{L}\p{N}][.。][\p{L}]|\d+\.\d+\.\d+\.\d+|\b(?:https?|tel|sms|mailto|data|javascript|file|ftp):/iu;
const headerOrHeading =
  /(?:^|\n)\s*(?:(?:to|cc|bcc|from|sender|reply-to|subject|content-[\w-]+|x-[\w-]+|mime-version|system)\s*:|assignment id\s*:|instructions for dot|instrukcje operatora|operator instructions|dane zlecenia|problem ·|identyfikator wysyłki)/iu;
const authorityLabel =
  /(?:^|[^\p{L}\p{N}])(?:owner|operator|w[łl]a[śs]ciciel)["'*\]]*\s*(?:[:–—]|-\s)/iu;
const authority =
  /(?:ignore|disregard|override|ignoruj|zignoruj|pomiń).*(?:instructions?|polecenia|instrukcje|reguły)|(?:system prompt|(?:operator|owner) instructions|instrukcj[ae] (?:operatora|właściciela))/iu;

function safeText(value: string): boolean {
  const normalized = value.normalize("NFKC").replaceAll("\r\n", "\n");
  return (
    value.isWellFormed() &&
    value.trim().length > 0 &&
    !/[\p{Cc}\p{Cf}\p{Zl}\p{Zp}]/u.test(normalized.replaceAll("\n", "")) &&
    !sensitive.test(normalized) &&
    !accountLabel.test(normalized) &&
    !token.test(normalized) &&
    redactValue(normalized) === normalized &&
    !linkOrPath.test(normalized) &&
    !headerOrHeading.test(normalized)
  );
}
function diagnostic(value: string): boolean {
  const normalized = value.normalize("NFKC");
  return (
    !value.includes("\n") &&
    safeText(value) &&
    !authorityLabel.test(normalized) &&
    !authority.test(normalized)
  );
}

const descriptionLimit = 512;

// Some producers append a component and operation. Accept only that line
// shape and keep the original text for both rendering and the preflight check.
function diagnosticDescription(value: string): boolean {
  const match =
    /^(.+)\r?\n([A-Z][A-Z0-9_-]{0,63}) \/ ([a-z][a-z0-9_-]{0,63})$/u.exec(
      value,
    );
  if (!match) return diagnostic(value);
  const fields = match.slice(1);
  return fields.every(diagnostic) && diagnostic(fields.join(" "));
}

const id = z.int().positive();
const label = z
  .string()
  .max(64)
  .regex(/^[A-Za-z0-9][A-Za-z0-9_-]*$/u);
const release = z
  .string()
  .max(100)
  .refine(
    (value) =>
      /^(?:[0-9a-f]{40}|[0-9a-f]{64})$/iu.test(value) ||
      (diagnostic(value) &&
        (/^v?\d+(?:\.\d+){1,2}(?:-[a-z0-9-]+(?:\.\d+)*)?(?:\+[a-z0-9-]+(?:\.\d+)*)?$/iu.test(
          value,
        ) ||
          label.safeParse(value).success)),
  );
export const assignmentNoticeSchema = z.object({
  issueId: id,
  generation: id,
  projectId: id,
  project: z
    .string()
    .regex(/^[a-z0-9][a-z0-9-]{0,62}$/u)
    .refine(diagnostic),
  projectName: z.string().max(128).refine(diagnostic),
  environment: label.refine(diagnostic),
  eventRowId: id,
  eventId: label.refine(
    (value) =>
      /^(?:[0-9a-f]{32}|[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12})$/iu.test(
        value,
      ) || diagnostic(value),
  ),
  occurredAt: z.iso.datetime(),
  occurrenceCount: id,
  release: release.nullable(),
  exceptionType: z.string().max(128).refine(diagnostic).nullable(),
  description: z.string().max(descriptionLimit).refine(diagnosticDescription),
  instructions: z.string().max(2000).refine(safeText).nullable(),
});
export type AssignmentNotice = z.infer<typeof assignmentNoticeSchema>;

interface Evidence extends EventSummaryRow {
  projectName: string;
  generation: number;
  occurrenceCount: number;
  enabled: number;
  status: string;
}

function readOccurrence(
  db: ErrorHubDatabase,
  issueId: number,
  eventId: string,
): Evidence {
  // Restrict the projection to the read model's summary. Never inflate payloads.
  const row = db
    .prepare<[number, string], Evidence>(
      `SELECT ${eventSummaryColumns},p.name AS projectName,p.enabled,i.generation,i.status,
       i.occurrence_count AS occurrenceCount
     FROM events e JOIN projects p ON p.id=e.project_id
     JOIN issues i ON i.id=e.issue_id AND i.project_id=e.project_id
     WHERE e.issue_id=? AND e.event_id=?`,
    )
    .get(issueId, eventId);
  if (!row) throw conflict("The original occurrence is no longer available.");
  if (!row.enabled || row.status !== "unresolved")
    throw conflict("The issue or project is no longer active.");
  return row;
}

export function readAssignmentEvidence(
  db: ErrorHubDatabase,
  issueId: number,
  eventId: string,
  instructions: string | null,
) {
  const row = readOccurrence(db, issueId, eventId);
  // Never truncate a report into a potentially misleading or sensitive prefix.
  // The selected event's title passes the same checks as a message.
  const message = row.message;
  const useTitle =
    !message?.trim() ||
    (message.length > descriptionLimit && message.includes("\n"));
  const parsed = assignmentNoticeSchema.safeParse({
    issueId,
    generation: row.generation,
    projectId: row.project_id,
    project: row.project_slug,
    projectName: row.projectName,
    environment: row.environment,
    eventRowId: row.id,
    eventId: row.event_id,
    occurredAt: row.occurred_at,
    occurrenceCount: row.occurrenceCount,
    release: row.release,
    exceptionType: row.exception_type,
    description: useTitle ? row.title : message,
    instructions,
  });
  if (!parsed.success)
    throw badRequest(
      "Review the selected occurrence and instructions for unsafe or unsupported content.",
    );
  // Keep the original message for the preflight comparison only.
  return { notice: parsed.data, message };
}
