import { randomUUID } from "node:crypto";
import { isDeepStrictEqual } from "node:util";
import { z } from "zod";
import { checkIssueValidator, withIssueMatch } from "../api/issue-validator.js";
import { badRequest, conflict, PrivateApiError } from "../api/query.js";
import type { ErrorHubDatabase } from "../storage/database.js";
import { finishDecision, reserveDecision } from "../storage/dot-assignments.js";
import type { createGmail } from "./gmail.js";
import { matches, type createDotStore, type DotBinding } from "./grants.js";
import { readAssignmentEvidence } from "./notice.js";
import { renderAssignment } from "./render.js";

export const assignInput = z.strictObject({
  id: z.uuidv4(),
  projectId: z.int().positive(),
  environment: z.string().min(1).max(64),
  eventId: z.string().min(1).max(64),
  bindingVersion: z.int().positive(),
  instructions: z
    .string()
    .trim()
    .max(2000)
    .nullable()
    .transform((value) => value || null),
});
export type AssignInput = z.infer<typeof assignInput>;
export interface DotResult {
  id: string;
  outcome: "accepted" | "rejected" | "unknown";
  sentAt: string | null;
}

export function createDotAssignments(
  db: ErrorHubDatabase,
  store: Pick<ReturnType<typeof createDotStore>, "current">,
  gmail: Pick<ReturnType<typeof createGmail>, "sendDirect">,
  now = () => new Date(),
) {
  function lastSentAt(b: DotBinding): string | null {
    return db
      .prepare<[string, number], { sentAt: string | null }>(
        `SELECT MAX(sent_at) AS sentAt FROM dot_assignments
       WHERE owner_key=? AND recipient_version=? AND outcome='accepted'`,
      )
      .get(b.ownerKey, b.recipientVersion)!.sentAt;
  }

  async function assignIssue(
    issueId: number,
    ifMatch: string | undefined,
    input: AssignInput,
    ownerKey: string,
    stillOwner: () => boolean = () => true,
  ): Promise<DotResult> {
    if (ifMatch === undefined)
      throw new PrivateApiError(
        428,
        "precondition_required",
        "If-Match is required",
      );
    checkIssueValidator(ifMatch);
    const parsed = assignInput.safeParse(input);
    if (!parsed.success) throw badRequest("Invalid Dot assignment");
    const {
      id,
      projectId,
      environment,
      eventId,
      bindingVersion,
      instructions,
    } = parsed.data;
    const ref = { ownerKey, bindingVersion };
    const prepare = db
      .transaction(() => {
        const b = store.current();
        if (!b || b.ownerKey !== ownerKey)
          throw new PrivateApiError(403, "forbidden", "Dot access denied");
        if (!matches(b, ref) || !b.enabled || !b.grant || !b.recipient)
          throw conflict(
            "Review the current Gmail connection and Dot settings",
          );
        // A lost response can be replayed after another occurrence advances the
        // validator. Under this write lock an existing UUID cannot become new.
        const recorded = db
          .prepare<[string], DotResult>(
            "SELECT id, outcome, sent_at AS sentAt FROM dot_assignments WHERE id=?",
          )
          .get(id);
        const decide = () => {
          const evidence = readAssignmentEvidence(
            db,
            issueId,
            eventId,
            instructions,
          );
          const { notice } = evidence;
          if (
            notice.projectId !== projectId ||
            notice.environment !== environment
          )
            throw conflict(
              "The selected occurrence does not match the issue scope",
            );
          const assignmentId = randomUUID();
          const state = reserveDecision(db, {
            ...parsed.data,
            assignmentId,
            issueId,
            ownerKey,
            recipientVersion: b.recipientVersion,
            generation: notice.generation,
            eventRowId: notice.eventRowId,
            createdAt: now().toISOString(),
          });
          if (recorded && state === "duplicate") return recorded;
          if (recorded || state !== "new")
            throw conflict("Review the existing Dot assignment");
          return {
            evidence,
            assignmentId,
            mail: renderAssignment(notice, assignmentId),
          };
        };
        return recorded
          ? decide()
          : withIssueMatch(db, issueId, ifMatch, decide);
      })
      .immediate();
    if ("outcome" in prepare) return prepare;

    // The durable unknown decision already blocks a second send. No lock is
    // held during OAuth or Gmail I/O. Recheck the exact row after refreshing.
    const preflight = () =>
      stillOwner() &&
      withIssueMatch(db, issueId, ifMatch, () =>
        isDeepStrictEqual(
          prepare.evidence,
          readAssignmentEvidence(db, issueId, eventId, instructions),
        ),
      );
    const result = await gmail.sendDirect(prepare.mail, ref, preflight);
    const outcome = result.kind;
    const sentAt = outcome === "accepted" ? now().toISOString() : null;
    try {
      finishDecision(
        db,
        {
          assignmentId: prepare.assignmentId,
          issueId,
          generation: prepare.evidence.notice.generation,
        },
        outcome,
        sentAt,
      );
    } catch {
      // Never offer another confirmation after an uncertain local write.
      return { id, outcome: "unknown", sentAt: null };
    }
    if (
      result.kind === "rejected" &&
      result.reason === "grant_store_unavailable"
    )
      throw new PrivateApiError(
        503,
        "grant_store_unavailable",
        "Gmail access could not be cleared. Check protected storage.",
      );
    return { id, outcome, sentAt };
  }

  return { assignIssue, lastSentAt };
}
