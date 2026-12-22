import { constants } from "node:fs";
import { lstat, open, type FileHandle } from "node:fs/promises";
import { join } from "node:path";
import type { FastifyInstance, FastifyRequest } from "fastify";
import { PrivateApiError } from "../api/query.js";
import { mobileSessionId } from "../auth/guard.js";

export const PREVIEW_DIRECTORY = "/run/sentrybox-auth/preview";
export const PREVIEW_INDEX = "/api/mobile/preview/index.json";
export const PREVIEW_ASSETS = "/api/mobile/preview/assets/";
const VERSION = /^(0|[1-9]\d{0,5})(\.(0|[1-9]\d{0,5})){2}$/u;
const MAX_INDEX = 65_536;
const MAX_APK = 256 * 1024 * 1024;

interface PreviewOffer {
  version: string;
  versionCode: number;
  size: number;
  sha256: string;
  url: string;
}

const fileName = (version: string) => `SentryBox-${version}-android.apk`;
function unavailable() {
  return new PrivateApiError(404, "not_found", "Preview is not available");
}
async function file(
  path: string,
  maximum: number,
): Promise<{ handle: FileHandle; size: number }> {
  // Nonblocking open avoids waiting on a misconfigured named pipe before fstat.
  const handle = await open(
    path,
    constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK,
  );
  try {
    const stat = await handle.stat();
    if (
      !stat.isFile() ||
      stat.nlink !== 1 ||
      stat.uid !== process.getuid?.() ||
      (stat.mode & 0o7777) !== 0o600 ||
      stat.size === 0 ||
      stat.size > maximum
    )
      throw unavailable();
    return { handle, size: stat.size };
  } catch (error) {
    await handle.close();
    throw error;
  }
}
function validated(value: unknown, origin: string): PreviewOffer {
  if (
    !value ||
    typeof value !== "object" ||
    Object.keys(value).length !== 3 ||
    !("schemaVersion" in value) ||
    value.schemaVersion !== 1 ||
    !("channel" in value) ||
    value.channel !== "preview" ||
    !("android" in value) ||
    !value.android ||
    typeof value.android !== "object" ||
    Object.keys(value.android).length !== 5
  )
    throw unavailable();
  const offer = value.android as PreviewOffer;
  if (
    typeof offer.version !== "string" ||
    !VERSION.test(offer.version) ||
    !Number.isSafeInteger(offer.versionCode) ||
    offer.versionCode < 1 ||
    offer.versionCode > 2_100_000_000 ||
    !Number.isSafeInteger(offer.size) ||
    offer.size < 1 ||
    offer.size > MAX_APK ||
    typeof offer.sha256 !== "string" ||
    !/^[a-f0-9]{64}$/u.test(offer.sha256) ||
    offer.url !== origin + PREVIEW_ASSETS + fileName(offer.version)
  )
    throw unavailable();
  return offer;
}
async function selected(
  directory: string,
  origin: string,
): Promise<PreviewOffer> {
  const stat = await lstat(directory);
  if (
    !stat.isDirectory() ||
    stat.uid !== process.getuid?.() ||
    (stat.mode & 0o7777) !== 0o700
  )
    throw unavailable();
  const { handle } = await file(join(directory, "index.json"), MAX_INDEX);
  try {
    const bytes = Buffer.alloc(MAX_INDEX + 1);
    const { bytesRead } = await handle.read(bytes);
    if (bytesRead > MAX_INDEX) throw unavailable();
    return validated(
      JSON.parse(bytes.subarray(0, bytesRead).toString("utf8")) as unknown,
      origin,
    );
  } finally {
    await handle.close();
  }
}

export function registerPreviewRoutes(
  app: FastifyInstance,
  origin: URL,
  directory?: string,
) {
  function authorized(request: FastifyRequest) {
    if (!mobileSessionId(request) || request.identity?.kind !== "human")
      throw new PrivateApiError(403, "forbidden", "Access denied");
    if (directory === undefined || request.url.includes("?"))
      throw unavailable();
    return directory;
  }
  app.get(PREVIEW_INDEX, async (request, reply) => {
    const root = authorized(request);
    try {
      const offer = await selected(root, origin.origin);
      const asset = await file(join(root, fileName(offer.version)), MAX_APK);
      await asset.handle.close();
      if (asset.size !== offer.size) throw unavailable();
      return reply.header("Cache-Control", "private, no-store").send({
        schemaVersion: 1,
        channel: "preview",
        android: offer,
      });
    } catch {
      throw unavailable();
    }
  });
  app.get<{ Params: { filename: string } }>(
    PREVIEW_ASSETS + ":filename",
    async (request, reply) => {
      const root = authorized(request);
      try {
        const offer = await selected(root, origin.origin);
        const name = fileName(offer.version);
        if (
          request.params.filename !== name ||
          request.url !== PREVIEW_ASSETS + name
        )
          throw unavailable();
        const { handle, size } = await file(join(root, name), MAX_APK);
        if (size !== offer.size) {
          await handle.close();
          throw unavailable();
        }
        return reply
          .header("Cache-Control", "private, no-store")
          .header("Content-Length", size)
          .header("X-Content-Type-Options", "nosniff")
          .type("application/vnd.android.package-archive")
          .send(handle.createReadStream());
      } catch {
        throw unavailable();
      }
    },
  );
}
