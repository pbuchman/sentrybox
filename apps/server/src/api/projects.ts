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
  type ProjectProvisionEnvironment,
  type ReceiptDeriver,
} from "../storage/project-provisioning.js";

interface ProjectProvisionGrant {
  readonly authorize: (token: string) => boolean;
  readonly derive: ReceiptDeriver;
}

export interface ProjectProvisionAuthority {
  readonly configuration: ProjectProvisionConfiguration;
  readonly staging: ProjectProvisionGrant;
  readonly prod?: ProjectProvisionGrant;
}

interface ProvisionBody {
  readonly slug: string;
  readonly name: string;
  readonly environment: ProjectProvisionEnvironment;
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
const space = String.raw`[ \t\r\n]*`;
const member = `${jsonString}${space}:${space}${jsonString}`;
const fields = new RegExp(
  String.raw`^${space}\{${space}${member}${space},${space}${member}(?:${space},${space}${member})?${space}\}${space}$`,
  "u",
);

// A provisioning grant authorizes this operation only. It cannot authenticate
// a private request, and the original local profile retains its wire contract.
function provisionToken(request: FastifyRequest): string | undefined {
  if (request.identity?.kind === "human") {
    const value = oneHeader(request, "x-sentrybox-provision-token");
    return value && /^[0-9a-f]{64}$/u.test(value) ? value : undefined;
  }
  if (request.identity?.kind !== "local") return undefined;
  return /^Bearer ([0-9a-f]{64})$/u.exec(
    oneHeader(request, "authorization") ?? "",
  )?.[1];
}

export function registerProjectRoutes(
  app: FastifyInstance,
  options: Options,
): void {
  const { database, authority, storageMayAccept } = options;
  app.get(PATH, async (request, reply) => {
    if (
      request.identity?.kind === "machine" &&
      request.identity.client === "skill"
    ) {
      return {
        items: readProjectCatalogue(database).map(({ slug, enabled }) => ({
          slug,
          enabled,
        })),
      };
    }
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
        receiptSeedMatches(database, authority.staging.derive, "staging"),
    }))();
  });
  if (authority === undefined) return;

  // Encapsulation keeps the exact-keys parser and errors local to this mutation.
  void app.register((scope, _opts, done) => {
    const grantedEnvironment = new WeakMap<
      FastifyRequest,
      ProjectProvisionEnvironment
    >();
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
    scope.post<{ Body: ProvisionBody }>(
      PATH,
      {
        bodyLimit: BODY_LIMIT,
        onRequest: async (request, reply) => {
          const token = provisionToken(request);
          if (
            oneHeader(request, "host") !== options.privateOrigin.host ||
            oneHeader(request, "origin") !== options.privateOrigin.origin ||
            token === undefined
          )
            return failure(reply, 403);
          if (authority.staging.authorize(token))
            grantedEnvironment.set(request, "staging");
          else if (authority.prod?.authorize(token))
            grantedEnvironment.set(request, "prod");
          else return failure(reply, 403);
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
        const { environment } = request.body;
        const grant = authority[environment];
        if (
          grant === undefined ||
          grantedEnvironment.get(request) !== environment
        ) {
          return failure(reply, 403);
        }
        const { created, ...response } = provisionProject(
          database,
          { operationId, ...request.body },
          authority.configuration,
          grant.derive,
          options.now,
          storageMayAccept,
          () => {
            const token = provisionToken(request);
            return token !== undefined && grant.authorize(token);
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

// Only string tokens reach JSON.parse, keeping escaped duplicate names visible.
function closedBody(body: Buffer): ProvisionBody {
  const text = utf8.decode(body);
  const match = fields.exec(text);
  if (match === null || match[0] !== text)
    throw new ProjectProvisionError("invalid");
  const members = new Map<string, string>();
  for (let index = 1; index < match.length; index += 2) {
    const keyToken = match[index];
    const valueToken = match[index + 1];
    if (keyToken === undefined || valueToken === undefined) break;
    const key = JSON.parse(keyToken) as string;
    if (members.has(key) || !["slug", "name", "environment"].includes(key))
      throw new ProjectProvisionError("invalid");
    members.set(key, JSON.parse(valueToken) as string);
  }
  const slug = members.get("slug");
  const name = members.get("name");
  const environment = members.get("environment") ?? "staging";
  if (
    slug === undefined ||
    name === undefined ||
    (environment !== "staging" && environment !== "prod")
  ) {
    throw new ProjectProvisionError("invalid");
  }
  return { slug, name, environment };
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
