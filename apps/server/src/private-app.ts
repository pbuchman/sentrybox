import { registerPreviewRoutes } from "./preview/routes.js";
import { registerPushRoutes } from "./push/routes.js";
import { randomUUID } from "node:crypto";
import Fastify, { LogController, type FastifyInstance } from "fastify";
import type { SecretStore } from "./secrets.js";
import type { ErrorHubDatabase } from "./storage/database.js";
import { registerAgentQueueRoutes } from "./api/agent-queue.js";
import { registerEventRoutes } from "./api/events.js";
import { registerExportRoutes } from "./api/exports.js";
import { registerFacetRoutes } from "./api/facets.js";
import { registerOperatorRoutes } from "./api/operator-routes.js";
import { registerIssueRoutes } from "./api/issues.js";
import { installAuth, type AuthServices } from "./auth/guard.js";
import {
  installPrivateRequestGuard,
  installMutationGuard,
} from "./api/private-request-guard.js";
import {
  registerProjectRoutes,
  type ProjectProvisionAuthority,
} from "./api/projects.js";
import { PrivateApiError } from "./api/query.js";
import { registerSystemRoutes } from "./api/system.js";
import { registerSentryEventRoutes } from "./sentry-api/events.js";
import { registerSentryIssueRoutes } from "./sentry-api/issues.js";
import { registerSentryProjectRoutes } from "./sentry-api/projects.js";
import {
  sentryNotFound,
  type SentryFacadeOptions,
} from "./sentry-api/model.js";
import { HealthStatusService } from "./health/status.js";
import type { OperationsContext } from "./operations.js";
import { INTERNET_ORIGIN } from "./config.js";
import { registerDotmailRoutes, type Dotmail } from "./dotmail/routes.js";

export { INTERNET_ORIGIN };

export interface PrivateAppOptions {
  readonly dotmail?: Dotmail;
  readonly internetOperator?: boolean;
  readonly auth: AuthServices;
  readonly pushEnabled?: boolean;
  readonly previewDirectory?: string;
  readonly database: ErrorHubDatabase;
  readonly projectProvisioning?: ProjectProvisionAuthority;
  readonly operations: OperationsContext;
  readonly privateOrigin: URL;
  readonly organizationSlug: string;
  readonly allowedHosts: readonly string[];
  readonly allowedOrigins: readonly string[];
  readonly publicIngestHosts: readonly string[];
  readonly grafanaExploreUrl?: URL | null;
  readonly secrets?: Pick<SecretStore, "references" | "resolve">;
  readonly now?: () => Date;
  readonly createDeliveryId?: () => string;
  readonly workerScope?: NonNullable<SentryFacadeOptions["workerScope"]>;
  readonly exportBatchSize?: number;
  readonly onExportBatch?: (size: number) => void;
}

export function createPrivateApp(options: PrivateAppOptions): FastifyInstance {
  if (
    options.internetOperator &&
    (options.auth.mode !== "google" ||
      options.workerScope !== undefined ||
      options.privateOrigin.origin !== INTERNET_ORIGIN)
  )
    throw new TypeError(
      "Internet operator requires Google and the approved HTTPS origin",
    );
  validatePrivateOrigin(options.privateOrigin);
  validateOrganizationSlug(options.organizationSlug);
  const app = Fastify({
    logger: false,
    logController: new LogController({ disableRequestLogging: true }),
    exposeHeadRoutes: false,
  });
  installPrivateRequestGuard(
    app,
    options.internetOperator
      ? {
          allowedHosts: [options.privateOrigin.host],
          allowedOrigins: [INTERNET_ORIGIN],
          publicIngestHosts: options.publicIngestHosts,
        }
      : options,
  );
  installAuth(app, {
    ...options.auth,
    ...(options.dotmail === undefined
      ? {}
      : { dotmailCallback: options.dotmail.complete }),
    internetOperator: options.internetOperator === true,
    listener: options.workerScope === undefined ? "operator" : "worker",
    origin: options.privateOrigin.origin,
  });
  installMutationGuard(app);
  app.setErrorHandler((error: unknown, _request, reply) => {
    if (error instanceof PrivateApiError) {
      return reply.code(error.statusCode).send({
        error: { code: error.code, message: error.message },
      });
    }
    const errorRecord =
      typeof error === "object" && error !== null
        ? (error as { statusCode?: unknown; message?: unknown })
        : {};
    const statusCode =
      typeof errorRecord.statusCode === "number" ? errorRecord.statusCode : 500;
    return reply.code(statusCode).send({
      error: {
        code: statusCode === 404 ? "not_found" : "internal_error",
        message:
          statusCode >= 500
            ? "Internal server error"
            : typeof errorRecord.message === "string"
              ? errorRecord.message
              : "Request failed",
      },
    });
  });
  const now = options.now ?? (() => new Date());
  const sentryOptions = {
    database: options.database,
    privateOrigin: new URL(options.privateOrigin.origin),
    organizationSlug: options.organizationSlug,
    now,
    ...(options.workerScope === undefined
      ? {}
      : { workerScope: options.workerScope }),
  };
  if (!options.internetOperator) {
    registerSentryIssueRoutes(app, sentryOptions);
    registerSentryEventRoutes(app, sentryOptions);
    registerSentryProjectRoutes(app, sentryOptions);
  }
  app.all("/api/0", async (_request, reply) => sentryNotFound(reply));
  app.all("/api/0/*", async (_request, reply) => sentryNotFound(reply));
  if (options.workerScope !== undefined) {
    app.get("/health/live", async () => ({ role: "worker", status: "live" }));
    app.get("/health/ready", async () => {
      options.database.prepare("SELECT 1").get();
      return { role: "worker", status: "ready" };
    });
    if (options.auth.mode === "google") {
      const project = options.workerScope.projectSlug;
      app.get("/health/probe-issue", async () => {
        if (!project)
          throw new PrivateApiError(403, "forbidden", "Access denied");
        const row = options.database
          .prepare(
            `SELECT issues.id
             FROM projects JOIN issues ON issues.project_id = projects.id
             WHERE projects.slug = ?
               AND issues.id BETWEEN 1 AND ?
               AND EXISTS (SELECT 1 FROM events WHERE events.issue_id = issues.id)
             ORDER BY issues.last_seen DESC, issues.id DESC
             LIMIT 1`,
          )
          .get(project, Number.MAX_SAFE_INTEGER) as { id: number } | undefined;
        return { project, issueId: row?.id ?? null };
      });
    }
    return app;
  }
  const health = new HealthStatusService({
    database: options.database,
    operations: options.operations,
    ...(options.secrets === undefined ? {} : { secrets: options.secrets }),
  });
  if (options.auth.mode === "google")
    registerPreviewRoutes(app, options.privateOrigin, options.previewDirectory);
  if (options.auth.mode === "google")
    registerPushRoutes(
      app,
      options.database,
      options.auth.sessions,
      options.pushEnabled === true,
      now,
    );
  const dotmail = options.auth.mode === "google" ? options.dotmail : undefined;
  registerDotmailRoutes(app, dotmail);
  registerOperatorRoutes(app, options.database, now);
  registerAgentQueueRoutes(app, options.database, now, dotmail);
  registerIssueRoutes(app, { database: options.database, now });
  registerEventRoutes(app, options.database, options.grafanaExploreUrl ?? null);
  registerFacetRoutes(app, options.database);
  registerProjectRoutes(app, {
    database: options.database,
    privateOrigin: options.privateOrigin,
    ...(options.projectProvisioning === undefined
      ? {}
      : { authority: options.projectProvisioning }),
    storageMayAccept: () =>
      options.operations.storageSafety.snapshot().acceptingIngest,
    now,
  });
  // Browsers transparently decode Content-Encoding before saving a download.
  // Keep the legacy wire contract unless the UI requests the gzip file itself.
  app.addHook("onSend", (request, reply, payload, done) => {
    if (
      request.routeOptions.url === "/api/issues/:id/download" &&
      (request.query as { archive?: unknown }).archive === "gzip" &&
      reply.statusCode === 200 &&
      reply.getHeader("content-encoding") === "gzip"
    ) {
      reply.removeHeader("content-encoding");
      reply.header("content-type", "application/gzip");
      reply.header("cache-control", "no-store");
    }
    done(null, payload);
  });
  registerExportRoutes(app, {
    database: options.database,
    ...(options.exportBatchSize === undefined
      ? {}
      : { batchSize: options.exportBatchSize }),
    ...(options.onExportBatch === undefined
      ? {}
      : { onBatch: options.onExportBatch }),
  });
  registerSystemRoutes(app, {
    internetOperator: options.internetOperator === true,
    database: options.database,
    now,
    createDeliveryId: options.createDeliveryId ?? randomUUID,
    ...(options.secrets === undefined ? {} : { secrets: options.secrets }),
    health,
    metrics: options.operations.metrics,
    storageSafety: options.operations.storageSafety,
  });
  return app;
}

function validatePrivateOrigin(value: URL): void {
  if (
    value.protocol !== "https:" ||
    value.username.length > 0 ||
    value.password.length > 0 ||
    value.pathname !== "/" ||
    value.search.length > 0 ||
    value.hash.length > 0
  ) {
    throw new TypeError("private origin must be an HTTPS origin");
  }
}

function validateOrganizationSlug(value: string): void {
  if (!/^[a-z0-9][a-z0-9_-]*$/u.test(value))
    throw new TypeError("organization slug is invalid");
}
