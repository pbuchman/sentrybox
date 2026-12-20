import { spawnSync } from "node:child_process";
import { once } from "node:events";
import { readFile, writeFile, mkdtemp, realpath, rm } from "node:fs/promises";
import { request as bridgeRequest } from "node:http";
import { createServer } from "node:https";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { openDatabase } from "../../apps/server/dist/src/storage/database.js";
import { migrateDatabase } from "../../apps/server/dist/src/storage/migrate.js";
import { loadProjectProvisionAuthority } from "../../apps/server/dist/src/secrets.js";
import { readOptionalProjectProvisionAuthority } from "../../apps/server/dist/src/main.js";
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
  runtimeProjects = null,
} = {}) {
  const webhookAttempts = [];
  const directory = await mkdtemp(
    join(await realpath(tmpdir()), "sentrybox-mixed-"),
  );
  const database = join(directory, "events.sqlite");
  const key = join(directory, "tls.key");
  const ca = join(directory, "tls.crt");
  let runtime;
  let runtimeStarts = 0;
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
          surface === "public"
            ? runtime?.publicUrl
            : surface === "worker"
              ? runtime?.workerUrl
              : runtime?.privateUrl;
        if (!target) {
          outgoing.writeHead(503).end();
          return;
        }
        const upstream = bridgeRequest(
          target,
          {
            path: incoming.url,
            method: incoming.method,
            headers:
              surface === "worker"
                ? {
                    ...incoming.headers,
                    host:
                      runtimeProjects === null
                        ? incoming.headers.host
                        : operator.host,
                  }
                : incoming.headers,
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
    const worker = runtimeProjects === null ? null : await gateway("worker");
    let provision;
    const provisionSecrets = join(directory, "project-provision.env");
    const loadGrants = () =>
      loadProjectProvisionAuthority(
        {
          ERROR_HUB_PROJECT_PROVISION_SECRETS_FILE: provisionSecrets,
          ERROR_HUB_PROJECT_CONFIG_FILE: baseline,
        },
        [ingest.host],
      );
    const createRuntime = () => {
      runtimeStarts += 1;
      return startRuntime({
        auth: { mode: "local" },
        ...(provision === undefined ? {} : { projectProvisioning: provision }),
        ...(worker === null
          ? {}
          : {
              worker: {
                listener: { host: "127.0.0.1", port: 0 },
                projectSlug: "intexuraos-backend",
              },
            }),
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
    };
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
    let baseline;
    if (runtimeProjects !== null) {
      const conn = openDatabase(database);
      try {
        migrateDatabase(conn);
        baseline =
          runtimeProjects.profile === "standalone"
            ? join(directory, "standalone.json")
            : mixed;
        if (runtimeProjects.profile === "standalone") {
          const standalone = JSON.parse(
            await readFile(
              join(repository, "deploy/standalone/projects.json"),
              "utf8",
            ),
          );
          standalone.publicBaseUrl = ingest.origin;
          await writeFile(baseline, JSON.stringify(standalone), {
            mode: 0o600,
          });
        }
        const seed = admin({ database }, "generate-project-config", baseline);
        runtimeProjects.onReference(seed);
        await writeFile(
          provisionSecrets,
          `SENTRYBOX_PROJECT_PROVISION_TOKEN=${runtimeProjects.token}\nSENTRYBOX_PROJECT_RECEIPT_SEED_V1=${runtimeProjects.seed}\n` +
            (runtimeProjects.prodToken
              ? `SENTRYBOX_PROJECT_PROVISION_PROD_TOKEN=${runtimeProjects.prodToken}\nSENTRYBOX_PROJECT_PROD_RECEIPT_SEED=${runtimeProjects.prodSeed}\n`
              : ""),
          { mode: 0o600 },
        );
        provision = loadGrants();
        const admission = spawnSync(
          process.execPath,
          [
            join(repository, "scripts/admin/project-provision-control.mjs"),
            "init",
            "--database",
            database,
            "--config",
            baseline,
            "--mounted-sha256",
            provision.configuration.manifestSha256,
          ],
          { encoding: "utf8" },
        );
        if (admission.status !== 0 || admission.stdout.trim() !== "ready") {
          throw new Error(
            "could not initialize fixture admission through the packaged control",
          );
        }
      } finally {
        conn.close();
      }
    }
    runtime = await createRuntime();
    return {
      directory,
      baseline,
      worker,
      generation: () => ({
        pid: process.pid,
        starts: runtimeStarts,
        public: runtime.publicUrl.href,
        private: runtime.privateUrl.href,
      }),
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
        if (runtimeProjects !== null) provision = loadGrants();
        runtime = await createRuntime();
      },
      async recreateWithInvalidProvisionCredentials() {
        if (provision === undefined || baseline === undefined)
          throw new Error("Missing fixture provision setup");
        await runtime.close();
        const warnings = [];
        provision = readOptionalProjectProvisionAuthority(
          {
            ERROR_HUB_PROJECT_PROVISION_SECRETS_FILE: join(
              directory,
              "deliberately-missing.env",
            ),
            ERROR_HUB_PROJECT_CONFIG_FILE: baseline,
          },
          [ingest.host],
          (warning) => warnings.push(warning),
        );
        runtime = await createRuntime();
        return warnings;
      },
    };
  } catch (error) {
    await close();
    throw error;
  }
}
