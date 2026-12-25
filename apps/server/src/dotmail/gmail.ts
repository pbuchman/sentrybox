import { randomBytes } from "node:crypto";
import { z } from "zod";
import { INTERNET_ORIGIN } from "../config.js";
import {
  createDotStore,
  createGrantStore,
  gmailId,
  matches,
  type Binding,
  type DotBinding,
  type BindingRef,
  type GoogleConfig,
  type Attempt,
} from "./grants.js";
import { createConsent, refreshSender } from "./oauth.js";
import { renderTest, type RenderedMail } from "./render.js";

const SEND_URL = "https://gmail.googleapis.com/gmail/v1/users/me/messages/send";

export type SendOutcome =
  | { kind: "accepted"; id: string }
  | { kind: "unknown"; reason: "uncertain" | "attempt_spent" }
  | { kind: "limited"; retryAfterMs: number }
  | { kind: "held"; reason: "changed" }
  | {
      kind: "rejected";
      reason:
        | "grant_lost"
        | "grant_store_unavailable"
        | "api_disabled"
        | "access_denied"
        | "unavailable"
        | "refused";
    };

const held = { kind: "held", reason: "changed" } as const;
const unknown = { kind: "unknown", reason: "uncertain" } as const;

// Fold RFC 2047 encoded words only between complete Unicode code points.
function subjectHeader(subject: string) {
  const words: string[] = [];
  let chunk = "";
  for (const char of subject) {
    if (Buffer.byteLength(chunk + char) > 42) {
      words.push(chunk);
      chunk = "";
    }
    chunk += char;
  }
  words.push(chunk);
  return words
    .map((w) => "=?UTF-8?B?" + Buffer.from(w).toString("base64") + "?=")
    .join("\r\n ");
}

function mime(b: Binding | DotBinding, mail: RenderedMail) {
  const boundary = randomBytes(24).toString("hex");
  function part(type: string, content: string) {
    return [
      "--" + boundary,
      "Content-Type: " + type + "; charset=UTF-8",
      "Content-Transfer-Encoding: base64",
      "",
      ...(Buffer.from(content)
        .toString("base64")
        .match(/.{1,76}/g) ?? []),
    ];
  }
  const lines = [
    "From: " + b.sender,
    "To: " + b.recipient,
    "Subject: " + subjectHeader(mail.subject),
    "MIME-Version: 1.0",
    'Content-Type: multipart/alternative; boundary="' + boundary + '"',
    "",
    ...part("text/plain", mail.text),
    ...part("text/html", mail.html),
    "--" + boundary + "--",
    "",
  ];
  return JSON.stringify({
    raw: Buffer.from(lines.join("\r\n")).toString("base64url"),
  });
}

function limited(response: Response): SendOutcome {
  const value = response.headers.get("retry-after") ?? "";
  const ms = /^\d+$/u.test(value)
    ? Number(value) * 1000
    : Date.parse(value) - Date.now();
  return {
    kind: "limited",
    retryAfterMs: Number.isFinite(ms) ? Math.max(0, ms) : 0,
  };
}

const rejection = z.object({
  error: z.object({
    details: z.array(z.object({ reason: z.string().optional() })).optional(),
    errors: z.array(z.object({ reason: z.string().optional() })).optional(),
  }),
});

export function createGmail(
  config: GoogleConfig,
  request: typeof fetch = fetch,
) {
  const store = createGrantStore(config);
  const direct = createDotStore(config);
  function invalidate(
    ref: Binding | DotBinding,
    reason: "grant_lost" | "api_disabled" | "access_denied",
  ): SendOutcome {
    const result = direct.invalidate(ref, reason);
    return {
      kind: "rejected",
      reason: result === "unavailable" ? "grant_store_unavailable" : reason,
    };
  }

  async function submit(
    body: string,
    token: string,
    signal: AbortSignal,
    b: Binding | DotBinding,
  ): Promise<SendOutcome> {
    // Exactly one POST. Once it starts, transport and server failures are ambiguous.
    try {
      const response = await request(SEND_URL, {
        method: "POST",
        redirect: "error",
        signal,
        body,
        headers: {
          "content-type": "application/json",
          authorization: "Bearer " + token,
        },
      });
      const data: unknown = await response.json().catch(() => null);
      if (response.status === 200) {
        const result = z.object({ id: gmailId }).safeParse(data);
        return result.success
          ? { kind: "accepted", id: result.data.id }
          : unknown;
      }
      if (response.status === 429) return limited(response);
      if (response.status === 401) return invalidate(b, "grant_lost");
      if (response.status === 403) {
        const result = rejection.safeParse(data);
        const error = result.data?.error;
        const reasons = [
          ...(error?.details ?? []),
          ...(error?.errors ?? []),
        ].map((item) => item.reason);
        if (
          reasons.includes("SERVICE_DISABLED") ||
          reasons.includes("accessNotConfigured")
        )
          return invalidate(b, "api_disabled");
        if (
          reasons.some(
            (r) => r === "rateLimitExceeded" || r === "userRateLimitExceeded",
          )
        )
          return limited(response);
        return invalidate(b, "access_denied");
      }
      if ([400, 404, 413].includes(response.status))
        return { kind: "rejected", reason: "refused" };
      return unknown;
    } catch {
      return unknown;
    }
  }

  async function send(
    mail: RenderedMail,
    signal: AbortSignal,
    ref: BindingRef,
    preflight: () => boolean,
    attempt?: Attempt,
  ): Promise<SendOutcome> {
    const b = store.current();
    if (
      !matches(b, ref) ||
      !b.grant ||
      b.mode === "off" ||
      (attempt && b.mode !== "active") ||
      signal.aborted
    )
      return held;
    const body = mime(b, mail);
    const deadline = AbortSignal.any([signal, AbortSignal.timeout(15000)]);
    // Reserve the attempt before any provider I/O. Otherwise a 429 while
    // refreshing could turn an already-spent restored attempt into a retry.
    if (attempt) {
      const guard = store.spend(b, attempt);
      if (guard === "spent")
        return { kind: "unknown", reason: "attempt_spent" };
      if (guard !== "ok") return held;
    }
    const identity = await refreshSender(config, request, b, deadline);
    if (identity.kind === "grant_lost") return invalidate(b, "grant_lost");
    if (identity.kind === "limited") return limited(identity.response);
    if (identity.kind !== "verified")
      return { kind: "rejected", reason: "unavailable" };
    try {
      if (
        deadline.aborted ||
        preflight() !== true ||
        deadline.aborted ||
        !matches(store.current(), b)
      )
        return held;
    } catch {
      return held;
    }
    return submit(body, identity.token, deadline, b);
  }

  return {
    ...createConsent(config, request),
    async sendDirect(
      mail: RenderedMail,
      ref: BindingRef,
      preflight: () => boolean,
    ): Promise<SendOutcome> {
      const stopped = { kind: "rejected", reason: "unavailable" } as const;
      const b = direct.current();
      if (!matches(b, ref) || !b.enabled || !b.grant || !b.recipient)
        return stopped;
      const body = mime(b, mail);
      const deadline = AbortSignal.timeout(15000);
      const identity = await refreshSender(config, request, b, deadline);
      if (identity.kind === "grant_lost") return invalidate(b, "grant_lost");
      if (identity.kind !== "verified") return stopped;
      try {
        if (deadline.aborted || preflight() !== true) return stopped;
        const current = direct.current();
        if (
          !matches(current, b) ||
          !current.enabled ||
          !current.grant ||
          current.recipient !== b.recipient ||
          current.grantId !== b.grantId ||
          deadline.aborted
        )
          return stopped;
      } catch {
        return stopped;
      }
      const result = await submit(body, identity.token, deadline, b);
      return result.kind === "limited"
        ? { kind: "rejected", reason: "refused" }
        : result;
    },
    sendNotice(
      mail: RenderedMail,
      signal: AbortSignal,
      ref: BindingRef & Attempt,
      preflight: () => boolean,
    ) {
      return send(mail, signal, ref, preflight, ref);
    },
    sendTest(code: string, ref: BindingRef, preflight: () => boolean) {
      return send(
        renderTest(code, new URL(INTERNET_ORIGIN)),
        new AbortController().signal,
        ref,
        preflight,
      );
    },
  };
}
