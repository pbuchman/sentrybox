import { spawnSync } from "node:child_process";
import { once } from "node:events";
import { readFile, writeFile, mkdtemp, rm } from "node:fs/promises";
import { request as bridgeRequest } from "node:http";
import { createServer } from "node:https";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { startRuntime } from "../../apps/server/dist/src/runtime.js";

const repository = fileURLToPath(new URL("../../", import.meta.url));

export function admin(fixture, name, config, args = [], input, profile) {
  const result = spawnSync(
    process.execPath,
    [
      join(repository, "scripts/admin", `${name}.mjs`),
      "--config",
      config,
      "--database",
      fixture.database,
      ...args,
    ],
    {
      encoding: "utf8",
      input,
      env: profile
        ? { ...process.env, SENTRYBOX_PROJECT_PROFILE: profile }
        : process.env,
    },
  );
  if (result.status !== 0) throw new Error(`${name} failed: ${result.stderr}`);
  return result.stdout;
}

export async function startMixedFixture({
  customEnvironments = ["staging"],
} = {}) {
  const webhookAttempts = [];
  const directory = await mkdtemp(join(tmpdir(), "sentrybox-mixed-"));
  const database = join(directory, "events.sqlite");
  const key = join(directory, "tls.key");
  const ca = join(directory, "tls.crt");
  let runtime;
  const gateways = [];
  const close = async () => {
    await Promise.all(
      gateways.map((server) => new Promise((resolve) => server.close(resolve))),
    );
    await runtime?.close();
    await rm(directory, { recursive: true, force: true });
  };
  try {
    const openssl = spawnSync(
      "openssl",
      [
        "req",
        "-x509",
        "-newkey",
        "rsa:2048",
        "-nodes",
        "-days",
        "1",
        "-subj",
        "/CN=127.0.0.1",
        "-addext",
        "subjectAltName=IP:127.0.0.1",
        "-keyout",
        key,
        "-out",
        ca,
      ],
      { stdio: "ignore" },
    );
    if (openssl.status !== 0)
      throw new Error("could not create fixture certificate");
    const tls = { key: await readFile(key), cert: await readFile(ca) };
    async function gateway(surface) {
      const server = createServer(tls, (incoming, outgoing) => {
        if (
          surface === "public" &&
          (!["POST", "OPTIONS"].includes(incoming.method) ||
            !/^\/api\/[1-9][0-9]*\/envelope\/(?:\?|$)/u.test(incoming.url))
        ) {
          outgoing.writeHead(404).end();
          return;
        }
        const target =
          surface === "public" ? runtime?.publicUrl : runtime?.privateUrl;
        if (!target) {
          outgoing.writeHead(503).end();
          return;
        }
        const upstream = bridgeRequest(
          target,
          {
            path: incoming.url,
            method: incoming.method,
            headers: incoming.headers,
          },
          (response) => {
            outgoing.writeHead(response.statusCode, response.headers);
            response.pipe(outgoing);
          },
        );
        upstream.on("error", () => outgoing.destroy());
        incoming.pipe(upstream);
      });
      server.listen(0, "127.0.0.1");
      await once(server, "listening");
      gateways.push(server);
      return new URL(`https://127.0.0.1:${server.address().port}`);
    }
    const ingest = await gateway("public");
    const operator = await gateway("private");
    const createRuntime = () =>
      startRuntime({
        databasePath: database,
        dataDirectory: directory,
        staticRoot: join(repository, "apps/server/dist/private-ui"),
        publicListener: { host: "127.0.0.1", port: 0 },
        privateListener: { host: "127.0.0.1", port: 0 },
        privateOrigin: operator,
        organizationSlug: "synthetic",
        allowedHosts: [operator.host],
        allowedOrigins: [operator.origin],
        publicIngestHosts: [ingest.host],
        cadence: { dispatchMs: 50 },
        secrets: {
          references: () => ["CODE_AGENT_HMAC_DEV", "CODE_AGENT_HMAC_PROD"],
          resolve(reference) {
            if (
              reference !== "CODE_AGENT_HMAC_DEV" &&
              reference !== "CODE_AGENT_HMAC_PROD"
            )
              throw new Error("unexpected fixture HMAC reference");
            return "fictional-signature-material-for-isolated-test-only";
          },
        },
        webhookHttp: {
          async send(request) {
            const payload = JSON.parse(request.body.toString("utf8"));
            webhookAttempts.push(payload.data.event);
            return { statusCode: 204 };
          },
        },
      });
    runtime = await createRuntime();
    const reference = JSON.parse(
      await readFile(
        join(repository, "deploy/home-dev/config.example.json"),
        "utf8",
      ),
    );
    reference.publicBaseUrl = ingest.origin;
    const legacy = join(directory, "legacy.json");
    await writeFile(legacy, JSON.stringify(reference), { mode: 0o600 });
    const mixed = join(directory, "mixed.json");
    await writeFile(
      mixed,
      JSON.stringify({
        ...reference,
        version: 3,
        profile: "home-dev-mixed",
        projects: [
          ...reference.projects,
          { id: 73, slug: "mdc-api", name: "Synthetic MDC", enabled: true },
        ],
        ingestKeys: [
          ...reference.ingestKeys,
          ...customEnvironments.map((environment) => ({
            id: `mdc-api-${environment}`,
            projectId: 73,
            environment,
            allowedOrigins: [],
          })),
        ],
      }),
      { mode: 0o600 },
    );
    return {
      directory,
      database,
      ca,
      ingest,
      operator,
      legacy,
      mixed,
      webhookAttempts,
      close,
      async recreate() {
        await runtime.close();
        runtime = await createRuntime();
      },
    };
  } catch (error) {
    await close();
    throw error;
  }
}
