import { access, mkdtemp, realpath, rm, writeFile } from "node:fs/promises";
import { createServer, request } from "node:http";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { openDatabase } from "./storage/database.js";
import { startRuntime, type ErrorHubRuntime } from "./runtime.js";

const temporaryDirectories: string[] = [];
const runtimes: ErrorHubRuntime[] = [];

afterEach(async () => {
  for (const runtime of runtimes.splice(0).reverse()) await runtime.close();
  for (const directory of temporaryDirectories.splice(0).reverse()) {
    await rm(directory, { recursive: true, force: true });
  }
});

describe("Error Hub runtime", () => {
  it("starts independent ephemeral loopback listeners and closes idempotently", async () => {
    const directory = await mkdtemp(join(tmpdir(), "error-hub-runtime-"));
    temporaryDirectories.push(directory);
    await writeFile(join(directory, "index.html"), "<h1>Error Hub</h1>");

    const runtime = await startRuntime({
      auth: { mode: "local" },
      databasePath: join(directory, "error-hub.sqlite"),
      dataDirectory: directory,
      staticRoot: directory,
      publicListener: { port: 0 },
      privateListener: { port: 0 },
      worker: { listener: { port: 0 }, projectSlug: null },
      privateOrigin: new URL("https://hub.test:8443"),
      organizationSlug: "intexuraos",
      allowedHosts: ["hub.test:8443"],
      allowedOrigins: ["https://hub.test:8443"],
      publicIngestHosts: ["errors.test"],
      secrets: { references: () => [], resolve: () => "unused" },
      readPhysicalUsage: () => safeUsage(),
    });
    runtimes.push(runtime);

    expect(runtime.publicUrl.hostname).toBe("127.0.0.1");
    expect(runtime.privateUrl.hostname).toBe("127.0.0.1");
    expect(runtime.publicUrl.port).not.toBe(runtime.privateUrl.port);
    expect(
      (await fetch(new URL("/health/live", runtime.publicUrl))).status,
    ).toBe(200);

    expect(runtime.workerUrl).toBeInstanceOf(URL);
    const worker = runtime.workerUrl;
    if (worker === null) throw new Error("worker listener missing");
    expect(
      await (
        await runtimePrivateRequest(runtime, "/health/ready", worker)
      ).json(),
    ).toEqual({ role: "worker", status: "ready" });
    expect(
      (await runtimePrivateRequest(runtime, "/api/export", worker)).status,
    ).toBe(404);
    expect((await runtimePrivateRequest(runtime, "/api/export")).status).toBe(
      200,
    );
    await runtime.close();
    await runtime.close();
    runtimes.pop();
  });

  it("rejects listeners resolving to the same address and port before touching storage", async () => {
    const directory = await mkdtemp(join(tmpdir(), "error-hub-collision-"));
    temporaryDirectories.push(directory);
    const databasePath = join(directory, "must-not-exist.sqlite");
    const port = await availablePort();

    await expect(
      startRuntime({
        ...baseOptions(directory, databasePath),
        publicListener: { host: "localhost", port },
        privateListener: { host: "127.0.0.1", port },
      }),
    ).rejects.toThrow("independent");
    await expect(access(databasePath)).rejects.toThrow();
  });

  it("aborts a hanging physical sample and closes both listeners and SQLite within the shutdown bound", async () => {
    const directory = await mkdtemp(join(tmpdir(), "error-hub-shutdown-"));
    temporaryDirectories.push(directory);
    await writeFile(join(directory, "index.html"), "<h1>Error Hub</h1>");
    const databasePath = join(directory, "error-hub.sqlite");
    let hang = false;
    let sampleStarted: (() => void) | undefined;
    const started = new Promise<void>((resolve) => {
      sampleStarted = resolve;
    });
    const runtime = await startRuntime({
      ...baseOptions(directory, databasePath),
      cadence: { physicalMonitorMs: 1 },
      shutdownTimeoutMs: 100,
      readPhysicalUsage: (signal?: AbortSignal) => {
        if (!hang) return safeUsage();
        sampleStarted?.();
        return new Promise<ReturnType<typeof safeUsage>>((_resolve, reject) => {
          signal?.addEventListener(
            "abort",
            () => reject(new Error("sample aborted")),
            { once: true },
          );
        });
      },
    });
    runtimes.push(runtime);
    hang = true;
    await started;
    const publicUrl = new URL(runtime.publicUrl);
    const privateUrl = new URL(runtime.privateUrl);
    const closeStarted = Date.now();

    await expect(
      Promise.race([
        runtime.close().then(() => "closed"),
        new Promise<string>((resolve) =>
          setTimeout(() => resolve("timed_out"), 400),
        ),
      ]),
    ).resolves.toBe("closed");
    expect(Date.now() - closeStarted).toBeLessThan(400);
    runtimes.pop();
    await expect(fetch(new URL("/health/live", publicUrl))).rejects.toThrow();
    await expect(fetch(new URL("/health/live", privateUrl))).rejects.toThrow();
    const reopened = openDatabase(databasePath);
    expect(reopened.open).toBe(true);
    reopened.close();
    await expect(runtime.close()).resolves.toBeUndefined();
  });
});

function baseOptions(directory: string, databasePath: string) {
  return {
    auth: { mode: "local" as const },
    databasePath,
    dataDirectory: directory,
    staticRoot: directory,
    publicListener: { port: 0 },
    privateListener: { port: 0 },
    privateOrigin: new URL("https://hub.test:8443"),
    organizationSlug: "intexuraos",
    allowedHosts: ["hub.test:8443"],
    allowedOrigins: ["https://hub.test:8443"],
    publicIngestHosts: ["errors.test"],
    secrets: { references: () => [], resolve: () => "unused" },
    readPhysicalUsage: () => safeUsage(),
  };
}

async function availablePort(): Promise<number> {
  const server = createServer();
  await new Promise<void>((resolveListen) =>
    server.listen(0, "127.0.0.1", resolveListen),
  );
  const address = server.address();
  if (address === null || typeof address === "string") {
    throw new Error("test listener address is unavailable");
  }
  await new Promise<void>((resolveClose) => server.close(() => resolveClose()));
  return address.port;
}

function runtimePrivateRequest(
  runtime: ErrorHubRuntime,
  path: string,
  listener = runtime.privateUrl,
): Promise<Response> {
  const url = new URL(path, listener);
  return new Promise((resolveResponse, rejectResponse) => {
    const outgoing = request(url, { headers: { Host: "hub.test:8443" } });
    outgoing.once("response", (incoming) => {
      const chunks: Buffer[] = [];
      incoming.on("data", (chunk: Buffer) => chunks.push(chunk));
      incoming.once("end", () => {
        resolveResponse(
          new Response(Buffer.concat(chunks), {
            status: incoming.statusCode ?? 500,
            headers: incoming.headers as Record<string, string>,
          }),
        );
      });
    });
    outgoing.once("error", rejectResponse);
    outgoing.end();
  });
}

function safeUsage() {
  return {
    databaseBytes: 0,
    walBytes: 0,
    shmBytes: 0,
    temporaryBytes: 0,
    dataDirectoryOtherBytes: 0,
    totalBytes: 0,
    freeBytes: 10 * 1024 ** 3,
  };
}

it("starts the Google profile offline and closes the session store on shutdown and failed startup", async () => {
  const directory = await mkdtemp(
    join(await realpath(tmpdir()), "runtime-auth-"),
  );
  temporaryDirectories.push(directory);
  const registryPath = join(directory, "registry");
  const sessionPath = join(directory, "sessions.sqlite");
  await writeFile(registryPath, "[]", { mode: 0o600 });
  const options = {
    ...baseOptions(directory, join(directory, "events.sqlite")),
    auth: {
      mode: "google" as const,
      domain: "example.test",
      clientId: "test",
      clientSecret: "test",
      registryPath,
      sessionPath,
    },
    worker: { listener: { port: 0 }, projectSlug: "demo" },
  };
  const runtime = await startRuntime(options);
  runtimes.push(runtime);
  expect((await runtimePrivateRequest(runtime, "/api/projects")).status).toBe(
    401,
  );
  expect((await runtimePrivateRequest(runtime, "/login")).status).toBe(200);
  expect(
    (await runtimePrivateRequest(runtime, "/health/ready", runtime.workerUrl!))
      .status,
  ).toBe(401);
  expect((await fetch(new URL("/health/live", runtime.publicUrl))).status).toBe(
    200,
  );
  await access(sessionPath + "-wal");
  await runtime.close();
  runtimes.pop();
  await expect(access(sessionPath + "-wal")).rejects.toThrow();
  await expect(
    startRuntime({ ...options, organizationSlug: "!" }),
  ).rejects.toThrow("organization slug");
  await expect(access(sessionPath + "-wal")).rejects.toThrow();
});
