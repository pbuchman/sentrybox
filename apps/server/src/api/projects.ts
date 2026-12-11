import { TextDecoder } from "node:util";
import type { FastifyInstance, FastifyReply, FastifyRequest } from "fastify";
import type { ErrorHubDatabase } from "../storage/database.js";
import {
  ProjectProvisionError,
  projectProvisionReady,
  provisionOperationPattern,
  provisionProject,
  readProjectCatalogue,
  receiptSeedMatches,
  type ProjectProvisionConfiguration,
  type ReceiptDeriver,
} from "../storage/project-provisioning.js";

export interface ProjectProvisionAuthority {
  readonly authorize: (token: string) => boolean;
  readonly configuration: ProjectProvisionConfiguration;
  readonly derive: ReceiptDeriver;
}

interface Options {
  readonly database: ErrorHubDatabase;
  readonly privateOrigin: URL;
  readonly authority?: ProjectProvisionAuthority;
  readonly storageMayAccept: () => boolean;
  readonly now: () => Date;
}

const PATH = "/api/projects";
const BODY_LIMIT = 4_096;
const utf8 = new TextDecoder("utf-8", { fatal: true, ignoreBOM: true });
const jsonString = String.raw`("(?:[^"\\]|\\[\s\S])*")`;
const fields = new RegExp(
  String.raw`^[ \t\r\n]*\{[ \t\r\n]*${jsonString}[ \t\r\n]*:[ \t\r\n]*${jsonString}[ \t\r\n]*,[ \t\r\n]*${jsonString}[ \t\r\n]*:[ \t\r\n]*${jsonString}[ \t\r\n]*\}[ \t\r\n]*$`,
  "u",
);

export function markProvisionResponse(
  request: FastifyRequest,
  reply: FastifyReply,
): void {
  if (request.method === "POST" && request.routeOptions.url === PATH)
    reply.header("cache-control", "no-store");
}

export function registerProjectRoutes(
  app: FastifyInstance,
  options: Options,
): void {
  const { database, authority, storageMayAccept } = options;
  app.get(PATH, async (_request, reply) => {
    reply.header("cache-control", "no-store");
    return database.transaction(() => ({
      items: readProjectCatalogue(database),
      canCreate:
        authority !== undefined &&
        projectProvisionReady(
          database,
          authority.configuration.manifestSha256,
        ) &&
        storageMayAccept() &&
        receiptSeedMatches(database, authority.derive),
    }))();
  });
  if (authority === undefined) return;

  // Encapsulation keeps the exact-keys parser and errors local to this mutation.
  void app.register((scope, _opts, done) => {
    scope.removeContentTypeParser("application/json");
    scope.addContentTypeParser(
      "application/json",
      { parseAs: "buffer", bodyLimit: BODY_LIMIT },
      (_request, body, parsed) => {
        try {
          if (!Buffer.isBuffer(body))
            throw new ProjectProvisionError("invalid");
          parsed(null, closedBody(body));
        } catch {
          parsed(new ProjectProvisionError("invalid"));
        }
      },
    );
    scope.post<{ Body: { slug: string; name: string } }>(
      PATH,
      {
        bodyLimit: BODY_LIMIT,
        onRequest: async (request, reply) => {
          const bearer = oneHeader(request, "authorization");
          if (
            oneHeader(request, "host") !== options.privateOrigin.host ||
            oneHeader(request, "origin") !== options.privateOrigin.origin ||
            bearer === undefined ||
            !/^Bearer [0-9a-f]{64}$/u.test(bearer) ||
            !authority.authorize(bearer.slice(7))
          )
            return failure(reply, 403);
          if (request.raw.url !== PATH) return failure(reply, 400);
          const media = oneHeader(request, "content-type");
          if (
            media === undefined ||
            !/^application\/json(?:[ \t]*;[ \t]*charset=utf-8)?$/iu.test(
              media,
            ) ||
            headerPresent(request, "content-encoding")
          )
            return failure(reply, 415);
          const operationId = oneHeader(request, "idempotency-key");
          if (
            operationId === undefined ||
            !provisionOperationPattern.test(operationId)
          ) {
            return failure(reply, 400);
          }
        },
        errorHandler: (error, _request, reply) => {
          if (error instanceof ProjectProvisionError) {
            return failure(
              reply,
              error.kind === "conflict"
                ? 409
                : error.kind === "invalid"
                  ? 400
                  : error.kind === "denied"
                    ? 403
                    : 503,
            );
          }
          const status = error.statusCode;
          return failure(
            reply,
            status === 403 || status === 413 || status === 415
              ? status
              : status !== undefined && status < 500
                ? 400
                : 503,
          );
        },
      },
      async (request, reply) => {
        const operationId = oneHeader(request, "idempotency-key");
        if (operationId === undefined || request.body === undefined) {
          return failure(reply, 400);
        }
        const { created, ...response } = provisionProject(
          database,
          { operationId, ...request.body },
          authority.configuration,
          authority.derive,
          options.now,
          storageMayAccept,
          () => {
            const bearer = oneHeader(request, "authorization");
            return bearer !== undefined && authority.authorize(bearer.slice(7));
          },
        );
        return reply.code(created ? 201 : 200).send(response);
      },
    );
    done();
  });
}

function oneHeader(request: FastifyRequest, name: string): string | undefined {
  const raw = request.raw.rawHeaders;
  let observed: string | undefined;
  for (let index = 0; index < raw.length; index += 2) {
    if (raw[index]?.toLowerCase() !== name) continue;
    if (observed !== undefined) return undefined;
    observed = raw[index + 1];
  }
  return observed;
}

function headerPresent(request: FastifyRequest, name: string): boolean {
  return request.raw.rawHeaders.some(
    (part, position) => position % 2 === 0 && part.toLowerCase() === name,
  );
}

// This route accepts precisely two string members. JSON.parse only receives
// string tokens, so aliased/escaped duplicate names cannot disappear in a map.
function closedBody(body: Buffer): { slug: string; name: string } {
  const text = utf8.decode(body);
  const match = fields.exec(text);
  if (match === null || match[0] !== text)
    throw new ProjectProvisionError("invalid");
  const parts: unknown[] = match
    .slice(1)
    .map((token) => JSON.parse(token) as unknown);
  const [first, a, second, b] = parts;
  if (typeof a !== "string" || typeof b !== "string") {
    throw new ProjectProvisionError("invalid");
  }
  if (first === "slug" && second === "name") return { slug: a, name: b };
  if (first === "name" && second === "slug") return { slug: b, name: a };
  throw new ProjectProvisionError("invalid");
}

function failure(reply: FastifyReply, status: number): FastifyReply {
  const code =
    status === 403
      ? "provision_denied"
      : status === 409
        ? "provision_conflict"
        : status === 503
          ? "provision_unavailable"
          : "provision_invalid";
  const message =
    status === 403
      ? "Project provisioning is not authorized"
      : status === 409
        ? "Project cannot be provisioned with this request"
        : status === 503
          ? "Project provisioning is temporarily unavailable"
          : "Invalid project provisioning request";
  return reply
    .header("cache-control", "no-store")
    .code(status)
    .send({ error: { code, message } });
}
