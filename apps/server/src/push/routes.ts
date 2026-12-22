import type { FastifyInstance, FastifyRequest } from "fastify";
import type { ErrorHubDatabase } from "../storage/database.js";
import type { Sessions } from "../auth/sessions.js";
import { mobileSessionId } from "../auth/guard.js";
import { PrivateApiError } from "../api/query.js";
import { findAlert, receiptAge } from "./queue.js";
import { validInstallationId, type Pair } from "./subscriptions.js";

export function registerPushRoutes(
  app: FastifyInstance,
  db: ErrorHubDatabase,
  sessions: Sessions,
  enabled: boolean,
  now: () => Date,
) {
  const available = () =>
    db
      .prepare<[], Pair>(
        `SELECT p.slug AS project,k.environment FROM project_ingest_keys k JOIN projects p ON p.id=k.project_id WHERE p.enabled=1 ORDER BY p.slug,k.environment`,
      )
      .all();
  function identity(request: FastifyRequest) {
    const id = mobileSessionId(request);
    if (!id || request.identity?.kind !== "human")
      throw new PrivateApiError(403, "forbidden", "Access denied");
    return { id, owner: request.identity };
  }
  app.get("/api/mobile/subscriptions", async (request) => {
    const { owner } = identity(request);
    const pairs = available();
    return {
      available: pairs,
      selected: sessions.push
        .selected(owner)
        .filter((pair) =>
          pairs.some(
            (candidate) =>
              candidate.project === pair.project &&
              candidate.environment === pair.environment,
          ),
        ),
      enabled,
    };
  });
  app.put(
    "/api/mobile/subscriptions",
    { bodyLimit: 65_536 },
    async (request) => {
      const { owner } = identity(request);
      const options = available();
      const { selected } =
        (request.body as { selected?: unknown } | null) ?? {};
      if (
        !Array.isArray(selected) ||
        selected.length > 256 ||
        new Set(
          selected.map((pair) =>
            JSON.stringify([pair?.project, pair?.environment]),
          ),
        ).size !== selected.length ||
        selected.some(
          (pair) =>
            !pair ||
            Object.keys(pair).length !== 2 ||
            !options.some(
              (p) =>
                pair.project === p.project &&
                pair.environment === p.environment,
            ),
        )
      )
        throw new PrivateApiError(
          400,
          "invalid_subscription",
          "Choose known project and environment pairs",
        );
      sessions.push.update(owner, selected as Pair[], now().getTime());
      return {
        available: options,
        selected: sessions.push.selected(owner),
        enabled,
      };
    },
  );
  app.put("/api/mobile/device", { bodyLimit: 4096 }, async (request) => {
    const { owner, id } = identity(request);
    if (!enabled)
      throw new PrivateApiError(
        503,
        "push_disabled",
        "Push notifications are not configured",
      );
    const body = request.body as { id?: unknown; address?: unknown } | null;
    if (
      !body ||
      Object.keys(body).length !== 2 ||
      !validInstallationId(body.id) ||
      typeof body.address !== "string" ||
      !/^[a-zA-Z0-9_:.-]{20,2048}$/u.test(body.address)
    )
      throw new PrivateApiError(
        400,
        "invalid_installation",
        "Invalid installation registration",
      );
    return sessions.push.register(
      owner,
      id,
      body.id,
      body.address,
      now().getTime(),
    );
  });
  app.delete(
    "/api/mobile/device",
    { bodyLimit: 512 },
    async (request, reply) => {
      const { owner, id } = identity(request);
      const body = request.body as { id?: unknown } | null;
      if (
        !body ||
        Object.keys(body).length !== 1 ||
        !validInstallationId(body.id)
      )
        throw new PrivateApiError(
          400,
          "invalid_installation",
          "Invalid installation registration",
        );
      sessions.push.remove(owner, id, body.id);
      return reply.code(204).send();
    },
  );
  app.get<{ Params: { id: string } }>(
    "/api/mobile/alerts/:id",
    async (request) => {
      const { owner } = identity(request);
      const alertId = request.params.id,
        time = now().getTime();
      if (
        !validInstallationId(alertId) ||
        !sessions.push.entitled(owner, alertId, time)
      )
        throw new PrivateApiError(404, "not_found", "Alert not found");
      const alert = findAlert(db, alertId);
      if (!alert || Date.parse(alert.receivedAt) + receiptAge <= time)
        throw new PrivateApiError(
          410,
          "expired_alert",
          "This alert is no longer retained",
        );
      return {
        project: alert.project,
        issueId: alert.issueId,
        eventId: alert.eventId,
      };
    },
  );
}
