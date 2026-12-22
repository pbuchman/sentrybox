import { chmodSync, mkdtempSync, rmSync, symlinkSync } from "node:fs";
import { createServer } from "node:http";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, expect, it, vi } from "vitest";
import { loadMobilePushConfig } from "../config.js";
import { readOptionalMobilePushSender } from "../main.js";
import { createFcmSender } from "./fcm.js";
import { createFcmTokenProvider } from "./fcm-token.js";

const projectId = "fixture-project";
const environment = { ERROR_HUB_FCM_PROJECT_ID: projectId };
const scope = "https://www.googleapis.com/auth/firebase.messaging";
const accessToken = "synthetic-fcm-oauth-token";
const closing: Array<() => Promise<void>> = [];
afterEach(async () => {
  for (const close of closing.splice(0)) await close();
});

it("leaves FCM disabled when unconfigured or the explicit broker is unavailable", () => {
  const report = vi.fn();
  expect(
    readOptionalMobilePushSender({}, "google", "/nonexistent", report),
  ).toBeUndefined();
  expect(report).not.toHaveBeenCalled();
  expect(
    readOptionalMobilePushSender(environment, "google", "/nonexistent", report),
  ).toBeUndefined();
  expect(report).toHaveBeenCalledExactlyOnceWith(
    "SentryBox FCM disabled: approved local token provider is unavailable",
  );
  expect(() => loadMobilePushConfig({ ERROR_HUB_FCM_PROJECT_ID: "" })).toThrow(
    /project ID/,
  );
  expect(() =>
    loadMobilePushConfig({
      ...environment,
      ERROR_HUB_FCM_CREDENTIAL_REF: "FIXTURE",
    }),
  ).toThrow(/does not accept/);
});

async function broker() {
  const directory = mkdtempSync(join(tmpdir(), "sb-fcm-"));
  const path = join(directory, "tokens.sock");
  let reply: Record<string, unknown> = {
    projectId,
    scope,
    accessToken,
    expiresIn: 100,
  };
  let requests = 0,
    endpoint = "";
  const server = createServer((request, response) => {
    requests++;
    endpoint = request.url ?? "";
    response.writeHead(200, { "content-type": "application/json" });
    response.end(JSON.stringify(reply));
  });
  await new Promise<void>((resolve, reject) => {
    server.once("error", reject);
    server.listen(path, resolve);
  });
  chmodSync(path, 0o600);
  closing.push(
    () =>
      new Promise<void>((resolve, reject) => {
        server.close((error) => {
          rmSync(directory, { recursive: true, force: true });
          if (error) reject(error);
          else resolve();
        });
      }),
  );
  return {
    path,
    link: join(directory, "alias.sock"),
    summary: () => ({ requests, endpoint }),
    change: (fields: Record<string, unknown>) => {
      reply = { ...reply, ...fields };
    },
  };
}

it("sends through a bounded private broker and passes only the token to the fixed FCM endpoint", async () => {
  const local = await broker();
  let time = 0;
  const provider = createFcmTokenProvider(local.path, projectId, () => time);
  expect(
    readOptionalMobilePushSender(
      environment,
      "local",
      local.path,
      () => undefined,
    ),
  ).toBeUndefined();
  expect(
    readOptionalMobilePushSender(environment, "google", local.path),
  ).toBeTypeOf("function");
  const fetch = vi.fn<typeof globalThis.fetch>(
    async () => new Response(null, { status: 200 }),
  );
  const send = createFcmSender({ projectId }, provider, fetch);
  const message = {
    address: "fixture-device",
    installationId: "fixture-installation",
    data: {
      alertId: "test",
      installationBinding: "fixture",
      project: "A",
      environment: "prod",
      cause: "created" as const,
    },
    remainingLifetimeMs: () => 10_000,
  };
  expect(await send(message)).toBe("accepted");
  expect(await send(message)).toBe("accepted");
  expect(local.summary()).toEqual({ requests: 1, endpoint: "/v1/fcm-token" });
  expect(fetch.mock.calls[0]?.[0]).toBe(
    "https://fcm.googleapis.com/v1/projects/fixture-project/messages:send",
  );
  expect(fetch.mock.calls[0]?.[1]).toMatchObject({
    redirect: "error",
    headers: { authorization: `Bearer ${accessToken}` },
  });
  time = 80_000;
  expect(await send(message)).toBe("accepted");
  expect(local.summary().requests).toBe(2);
  expect(await send({ ...message, remainingLifetimeMs: () => 0 })).toBe(
    "retry",
  );
  expect(fetch).toHaveBeenCalledTimes(3);
});

it("rejects foreign projects, bad scope, long-lived tokens, unprotected sockets and symlinks", async () => {
  const local = await broker();
  const provider = createFcmTokenProvider(local.path, projectId);
  local.change({ projectId: "different-project" });
  expect(await provider()).toBeNull();
  local.change({ projectId, scope: "different-scope" });
  expect(await provider()).toBeNull();
  local.change({ scope, expiresIn: 86_400 });
  expect(await provider()).toBeNull();
  local.change({ expiresIn: 300 });
  symlinkSync(local.path, local.link);
  expect(await createFcmTokenProvider(local.link, projectId)()).toBeNull();
  chmodSync(local.path, 0o666);
  expect(await provider()).toBeNull();
  expect(local.summary().requests).toBe(3);
});
