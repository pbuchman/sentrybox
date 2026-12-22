import { lstatSync } from "node:fs";
import { get } from "node:http";

export const FCM_TOKEN_SOCKET = "/run/sentrybox-auth/fcm-token.sock";
const MAX_RESPONSE = 16_384;
const MAX_TTL = 3_600;
const SCOPE = "https://www.googleapis.com/auth/firebase.messaging";

export function isFcmTokenSocket(path: string): boolean {
  try {
    const status = lstatSync(path);
    return (
      status.isSocket() &&
      status.uid === process.getuid?.() &&
      status.nlink === 1 &&
      (status.mode & 0o7777) === 0o600
    );
  } catch {
    return false;
  }
}

function providerResponse(
  path: string,
  projectId: string,
  signal?: AbortSignal,
): Promise<{ token: string; seconds: number } | null> {
  if (!isFcmTokenSocket(path) || signal?.aborted) return Promise.resolve(null);
  return new Promise((resolve) => {
    const request = get(
      {
        socketPath: path,
        path: "/v1/fcm-token",
        headers: { accept: "application/json" },
        signal: signal
          ? AbortSignal.any([signal, AbortSignal.timeout(5_000)])
          : AbortSignal.timeout(5_000),
      },
      (response) => {
        response.on("error", () => resolve(null));
        if (
          response.statusCode !== 200 ||
          response.headers["content-type"]?.split(";")[0] !== "application/json"
        ) {
          response.destroy();
          resolve(null);
          return;
        }
        const chunks: Buffer[] = [];
        let bytes = 0;
        response.on("data", (chunk: Buffer) => {
          bytes += chunk.length;
          if (bytes > MAX_RESPONSE) {
            response.destroy();
            resolve(null);
          } else chunks.push(chunk);
        });
        response.on("end", () => {
          let body: Record<string, unknown> | null;
          try {
            body = JSON.parse(
              Buffer.concat(chunks).toString("utf8"),
            ) as typeof body;
          } catch {
            body = null;
          }
          if (
            body === null ||
            typeof body !== "object" ||
            Object.keys(body).length !== 4 ||
            body.projectId !== projectId ||
            body.scope !== SCOPE ||
            typeof body.accessToken !== "string" ||
            !/^[A-Za-z0-9._~+/=-]{16,8192}$/u.test(body.accessToken) ||
            typeof body.expiresIn !== "number" ||
            !Number.isInteger(body.expiresIn) ||
            body.expiresIn < 1 ||
            body.expiresIn > MAX_TTL
          )
            resolve(null);
          else resolve({ token: body.accessToken, seconds: body.expiresIn });
        });
      },
    );
    request.on("error", () => resolve(null));
  });
}

/** Uses only an owner-provisioned SentryBox broker on the read-only auth mount. */
export function createFcmTokenProvider(
  socketPath: string,
  projectId: string,
  clock: () => number = Date.now,
): (signal?: AbortSignal) => Promise<string | null> {
  let cached: { token: string; expiresAt: number } | undefined;
  return async (signal) => {
    if (signal?.aborted || !isFcmTokenSocket(socketPath)) return null;
    const start = clock();
    if (cached && start + 30_000 < cached.expiresAt) return cached.token;
    const next = await providerResponse(socketPath, projectId, signal);
    const expiresAt = start + (next?.seconds ?? 0) * 1000;
    if (!next || signal?.aborted || expiresAt <= clock()) return null;
    cached = { token: next.token, expiresAt };
    return cached.token;
  };
}
