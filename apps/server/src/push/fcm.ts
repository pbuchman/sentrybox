import { GoogleAuth } from "google-auth-library";
import type { SecretStore } from "../secrets.js";
import type { MobilePushConfig } from "../config.js";
import type { PushSender, SendResult } from "./dispatch.js";
const scope = "https://www.googleapis.com/auth/firebase.messaging";
function retryAfter(value: string | null, time: number): number {
  if (value === null) return 0;
  const delay = /^\d+$/u.test(value)
    ? Number(value) * 1000
    : Date.parse(value) - time;
  return Number.isFinite(delay) ? Math.max(0, delay) : 0;
}
export function createFcmSender(
  config: MobilePushConfig,
  secrets: Pick<SecretStore, "resolve">,
  request: typeof fetch = fetch,
): PushSender {
  // Resolves only the explicitly approved reference. Never use ambient ADC or
  // follow a credential-supplied token endpoint in this listener.
  const fields: unknown = JSON.parse(secrets.resolve(config.credentialRef));
  const key = fields as {
    type?: unknown;
    client_email?: unknown;
    private_key?: unknown;
  } | null;
  if (
    !key ||
    key.type !== "service_account" ||
    typeof key.client_email !== "string" ||
    typeof key.private_key !== "string"
  )
    throw new Error("Invalid explicit SentryBox FCM credentials");
  const auth = new GoogleAuth({
    scopes: [scope],
    credentials: {
      type: "service_account",
      client_email: key.client_email,
      private_key: key.private_key,
    },
  });
  return async (message, signal): Promise<SendResult> => {
    const token = await auth.getAccessToken();
    if (!token) return "retry";
    const ttlMs = message.remainingLifetimeMs();
    if (ttlMs <= 0) return "retry";
    const response = await request(
      `https://fcm.googleapis.com/v1/projects/${config.projectId}/messages:send`,
      {
        method: "POST",
        redirect: "error",
        signal: signal
          ? AbortSignal.any([signal, AbortSignal.timeout(10_000)])
          : AbortSignal.timeout(10_000),
        headers: {
          authorization: "Bearer " + token,
          "content-type": "application/json",
        },
        body: JSON.stringify({
          message: {
            token: message.address,
            data: message.data,
            android: {
              priority: "HIGH",
              ttl: `${(ttlMs / 1000).toFixed(3)}s`,
              restricted_package_name: "com.sentrybox.mobile",
            },
          },
        }),
      },
    );
    if (response.ok) {
      void response.body?.cancel();
      return "accepted";
    }
    if (
      response.status === 429 ||
      response.status >= 500 ||
      response.status === 401 ||
      response.status === 403
    ) {
      void response.body?.cancel();
      return {
        kind: "retry",
        retryAfterMs: retryAfter(
          response.headers.get("retry-after"),
          Date.now(),
        ),
      };
    }
    if (response.status === 404) {
      const body = (await response.json().catch(() => null)) as {
        error?: { details?: unknown };
      } | null;
      if (
        Array.isArray(body?.error?.details) &&
        body.error.details.some(
          (d: unknown) =>
            d !== null &&
            typeof d === "object" &&
            "errorCode" in d &&
            d.errorCode === "UNREGISTERED",
        )
      )
        return "unregistered";
    } else void response.body?.cancel();
    return "rejected";
  };
}
