import type { FastifyInstance } from "fastify";
import { z } from "zod";
import { forbidden, readAgentTaskById } from "../api/agent-queue-read.js";
import { badRequest, positiveId, PrivateApiError } from "../api/query.js";
import type { ErrorHubDatabase } from "../storage/database.js";
import type { BindingRef } from "./grants.js";

interface Source {
  database: ErrorHubDatabase;
  now: () => Date;
  binding: () => BindingRef | null;
}

const query = z.strictObject({ taskId: z.string(), revision: z.string() });
const uuid = z.uuidv4().lowercase();
const unavailable = () =>
  new PrivateApiError(404, "notice_unavailable", "Notice unavailable");

export function registerNoticeRead(app: FastifyInstance, source?: Source) {
  app.get<{ Params: { deliveryId: string } }>(
    "/api/operator/dotmail/notices/:deliveryId",
    async (request) => {
      const { identity } = request;
      if (identity?.kind !== "machine" || identity.client !== "skill")
        throw forbidden();
      const { deliveryId } = request.params;
      const input = query.safeParse(request.query);
      if (!input.success || !uuid.safeParse(deliveryId).success)
        throw badRequest("Invalid notice request");
      const taskId = positiveId(input.data.taskId, "task id");
      const revision = positiveId(input.data.revision, "revision");
      const binding = source?.binding();
      if (!source || !binding) throw unavailable();
      const { database, now } = source;
      return database.transaction(() => {
        // Check the original decision and current scope before reading any
        // instructions. A claim advances the revision even after it expires.
        const target = database
          .prepare<
            [string, number, number, string, number],
            {
              projectId: number;
              status: string;
              leaseUntil: string | null;
              revision: number;
            }
          >(
            `SELECT t.project_id AS projectId,t.status,t.lease_until AS leaseUntil,t.revision
           FROM agent_mail_deliveries d JOIN agent_tasks t ON t.id=d.task_id
           JOIN projects p ON p.id=t.project_id AND p.enabled=1
           JOIN issues i ON i.id=t.issue_id AND i.project_id=t.project_id
             AND i.generation=t.generation AND i.status='unresolved'
           WHERE d.delivery_id=? AND d.task_id=? AND d.task_revision=?
             AND d.owner_key=? AND d.binding_version=? AND d.status='accepted'`,
          )
          .get(
            deliveryId,
            taskId,
            revision,
            binding.ownerKey,
            binding.bindingVersion,
          );
        if (!target) throw unavailable();
        const date = now();
        if (
          target.status === "in_progress" &&
          target.leaseUntil &&
          target.leaseUntil > date.toISOString()
        )
          throw new PrivateApiError(
            409,
            "task_claimed",
            "Check the existing worker",
          );
        if (target.status !== "queued" || target.revision !== revision)
          throw new PrivateApiError(409, "task_changed", "Assignment changed");
        const task = readAgentTaskById(database, taskId, date);
        if (!task) throw unavailable();
        if (!task.evidenceAvailable)
          throw new PrivateApiError(
            410,
            "evidence_missing",
            "Original occurrence unavailable",
          );
        return {
          v: 1,
          deliveryId,
          projectId: target.projectId,
          task: {
            id: task.id,
            revision,
            issueId: task.issueId,
            generation: task.generation,
            project: task.project,
            environment: task.environment,
            eventId: task.eventId,
            status: task.status,
            evidenceAvailable: task.evidenceAvailable,
            issueAvailable: task.issueAvailable,
            instructions: task.instructions,
          },
        };
      })();
    },
  );
}
