import { randomBytes } from "node:crypto";
import { expect } from "vitest";
import { mailFixture } from "./dotmail.fixture.js";
import { seedClock, seedOperatorDatabase } from "./operator-seed.fixture.js";
import { issueValidator } from "../src/api/issue-validator.js";
import { createOperationsContext } from "../src/operations.js";
import { createPrivateApp, INTERNET_ORIGIN } from "../src/private-app.js";
import {
  openDatabase,
  type ErrorHubDatabase,
} from "../src/storage/database.js";
import { createDotmail } from "../src/dotmail/routes.js";

export const path = "/api/operator/dotmail";
export const machines = {
  dev: randomBytes(32).toString("base64url"),
  skill: randomBytes(32).toString("base64url"),
};
export function fixture() {
  let time = 0;
  const f = mailFixture();
  const database = openDatabase(":memory:");
  const facts = seedOperatorDatabase(database, seedClock, "queue");
  const now = () => new Date(seedClock.getTime() + time);
  const dotmail = createDotmail(database, f.config, {
    request: f.request,
    now,
  });
  const auth = {
    mode: "google" as const,
    sessions: f.sessions,
    google: {
      begin: async () => {
        throw new Error();
      },
      finish: async () => {
        throw new Error();
      },
    },
    registry: {
      reload() {},
      verify(token: string) {
        const client = (["dev", "skill"] as const).find(
          (k) => machines[k] === token,
        );
        return client ? { kind: "machine" as const, id: client, client } : null;
      },
    },
  };
  const host = new URL(INTERNET_ORIGIN).host;
  const options = {
    auth,
    database,
    dotmail,
    now,
    organizationSlug: "demo",
    operations: createOperationsContext(),
    grafanaExploreUrl: new URL("https://grafana.invalid/explore"),
    privateOrigin: new URL("https://private.invalid"),
    allowedHosts: ["private.invalid"],
    allowedOrigins: ["https://private.invalid"],
    publicIngestHosts: ["ingest.invalid"],
  };
  const web = createPrivateApp({
    ...options,
    privateOrigin: new URL(INTERNET_ORIGIN),
    internetOperator: true,
  });
  const internal = createPrivateApp(options);
  const local = createPrivateApp({ ...options, auth: { mode: "local" } });
  const owner = { host, cookie: "__Host-sentrybox=" + f.id };
  const get = (headers: Record<string, string> = owner, url = path) =>
    web.inject({ url, headers });
  const post = async (
    command: string,
    payload: object,
    headers: Record<string, string> = owner,
    server = web,
    extra: Record<string, string> = {},
  ) => {
    const session = await server.inject({ url: "/auth/session", headers });
    const origin = server === web ? INTERNET_ORIGIN : "https://private.invalid";
    return server.inject({
      url: command.startsWith("/") ? command : path + "/" + command,
      method: "POST",
      headers: {
        ...headers,
        origin,
        "x-csrf-token": String(session.json().csrf),
        ...extra,
      },
      payload,
    });
  };
  const version = () => ({ bindingVersion: f.store.current()!.bindingVersion });
  const consent = async () => {
    const response = await post("connect", version());
    expect(response.statusCode).toBe(200);
    expect(response.body).not.toContain(f.config.clientSecret);
    const auth = new URL(response.json().url);
    f.provider.authorization = auth.searchParams;
    const transaction = response.cookies.find(
      (c) => c.name === "__Host-sentrybox-dotmail",
    )!;
    expect(transaction).toMatchObject({
      httpOnly: true,
      secure: true,
      sameSite: "Lax",
    });
    const url =
      "/auth/google/callback?state=" +
      auth.searchParams.get("state") +
      "&code=fictional-code";
    return (id = f.id, otherUrl = url) =>
      get(
        {
          host,
          cookie:
            "__Host-sentrybox=" +
            id +
            "; " +
            transaction.name +
            "=" +
            transaction.value,
        },
        otherUrl,
      );
  };
  const connect = async () => {
    const callback = await consent();
    const response = await callback();
    expect(response.headers.location).toBe("/?settings=dot");
    return callback;
  };
  const settings = (enabled = true, recipient = f.recipient) => ({
    ...version(),
    enabled,
    recipient,
  });
  const active = async () => {
    await connect();
    expect((await post("settings", settings())).statusCode).toBe(200);
  };
  const validator = () => issueValidator(database, facts.webhookId)!;
  const issue = "/api/issues/" + facts.webhookId;
  const decision = () => ({
    ...version(),
    id: "9824a6bc-a8dc-4d06-b0a2-bc7695d5303f",
    projectId: 1,
    environment: "staging",
    eventId: facts.lastMatchId,
    instructions: "Żółć",
  });
  const assign = (
    data: object = decision(),
    headers: Record<string, string> = owner,
    server = web,
    extra: Record<string, string> = {},
  ) =>
    post(issue + "/dot", data, headers, server, {
      "if-match": validator(),
      ...extra,
    });
  return {
    ...f,
    get database(): ErrorHubDatabase {
      return database;
    },
    web,
    internal,
    local,
    get,
    post,
    owner,
    consent,
    connect,
    active,
    version,
    facts,
    issue,
    decision,
    assign,
    settings,
    advance(ms: number) {
      time += ms;
    },
    validator,
    async close() {
      await Promise.all([web.close(), internal.close(), local.close()]);
      database.close();
      f.close();
    },
  };
}
