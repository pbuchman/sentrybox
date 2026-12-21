// @vitest-environment node
import { once } from "node:events";
import {
  chmodSync,
  mkdtempSync,
  realpathSync,
  renameSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from "node:fs";
import {
  createServer as createHttpServer,
  request as httpRequest,
  type IncomingHttpHeaders,
  type Server,
} from "node:http";
import { request as httpsRequest } from "node:https";
import type { AddressInfo } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { build, createServer, resolveConfig } from "vite";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { configureReadProxy } from "../../vite.config.js";

vi.mock("node:https", { spy: true });

const target = new URL("https://operator.example.test:8443");
const localHost = "127.0.0.1:4173";
const localOrigin = "http://" + localHost;
const token = "A".repeat(43);
let settings: string;
let tokenPath: string;
const upstreamRequests: {
  headers: IncomingHttpHeaders;
  method: string | undefined;
  url: string | undefined;
}[] = [];
const closeServers: (() => Promise<unknown>)[] = [];

beforeEach(() => {
  settings = mkdtempSync(join(realpathSync(tmpdir()), "sentrybox-dev-proxy-"));
  tokenPath = join(settings, "token");
  writeFileSync(join(settings, "origin"), target.origin + "\n", {
    mode: 0o600,
  });
  writeFileSync(tokenPath, token + "\n", { mode: 0o600 });
});

afterEach(async () => {
  await Promise.all(
    closeServers
      .splice(0)
      .reverse()
      .map((close) => close()),
  );
  rmSync(settings, { recursive: true, force: true });
  upstreamRequests.length = 0;
  vi.unstubAllEnvs();
  vi.mocked(httpsRequest).mockReset();
});

async function listen(server: Server): Promise<number> {
  server.listen(0, "127.0.0.1");
  await once(server, "listening");
  closeServers.push(
    () => new Promise<void>((resolve) => server.close(() => resolve())),
  );
  return (server.address() as AddressInfo).port;
}

async function startProxy() {
  const upstreamPort = await listen(
    createHttpServer((request, response) => {
      upstreamRequests.push({
        headers: request.headers,
        method: request.method,
        url: request.url,
      });
      if (request.url === "/api/stalled") {
        setTimeout(() => response.end("{}"), 300);
        return;
      }
      if (request.url === "/api/redirect") {
        response
          .writeHead(302, { location: "/api/redirect-destination" })
          .end();
        return;
      }
      response
        .writeHead(200, {
          "content-type": "application/json",
          "set-cookie": "upstream=fixture",
          "access-control-allow-origin": "*",
        })
        .end("{}");
    }),
  );
  // Exercise actual HTTP requests locally while checking the HTTPS options.
  vi.mocked(httpsRequest).mockImplementation((...args) => {
    const [url, options, callback] = args as unknown as [
      URL,
      import("node:https").RequestOptions,
      (incoming: import("node:http").IncomingMessage) => void,
    ];
    expect(url.origin).toBe(target.origin);
    expect(options.rejectUnauthorized).toBe(true);
    // Shorten the actual socket timeout only for the stalled fixture.
    if (options.path === "/api/stalled" && options.timeout === 15_000)
      options.timeout = 30;
    return httpRequest("http://127.0.0.1:" + upstreamPort, options, callback);
  });

  const vite = await createServer({
    root: fileURLToPath(new URL("../../", import.meta.url)),
    configFile: false,
    logLevel: "silent",
    server: { middlewareMode: true, ws: false, watch: null },
    plugins: [configureReadProxy(target, tokenPath)],
  });
  closeServers.push(() => vite.close());
  expect(vite.config.server).toMatchObject({
    host: "127.0.0.1",
    port: 4173,
    strictPort: true,
  });
  const port = await listen(createHttpServer(vite.middlewares));
  return (path: string, method = "GET", headers: Record<string, string> = {}) =>
    new Promise<{
      status: number | undefined;
      headers: IncomingHttpHeaders;
    }>((resolve, reject) => {
      const request = httpRequest(
        {
          host: "127.0.0.1",
          port,
          path,
          method,
          headers: { host: localHost, ...headers },
        },
        (response) => {
          response.resume();
          response.on("end", () =>
            resolve({ status: response.statusCode, headers: response.headers }),
          );
          response.on("error", reject);
        },
      );
      request.on("error", reject);
      request.end();
    });
}

it("rejects mutations before forwarding", async () => {
  const send = await startProxy();
  for (const method of ["POST", "PUT", "PATCH", "DELETE", "OPTIONS"]) {
    const response = await send("/api/issues/1/resolve", method, {
      authorization: "Bearer supplied-by-browser",
      origin: localOrigin,
    });
    expect(response.status).toBe(405);
  }
  expect(upstreamRequests).toHaveLength(0);
});

it("forwards GET and HEAD with only server-owned authentication", async () => {
  const send = await startProxy();
  const response = await send("/api/issues?project=demo", "GET", {
    origin: localOrigin,
    "sec-fetch-site": "same-origin",
    authorization: "Bearer supplied-by-browser",
    "proxy-authorization": "Basic supplied-by-browser",
    cookie: "session=browser",
    "x-csrf-token": "browser",
    "x-forwarded-host": "remote.example.test",
    accept: "application/json",
  });
  expect(response.status).toBe(200);
  expect(response.headers["set-cookie"]).toBeUndefined();
  expect(response.headers["access-control-allow-origin"]).toBeUndefined();
  expect((await send("/api/issues", "HEAD")).status).toBe(200);
  expect(upstreamRequests.map(({ method, url }) => ({ method, url }))).toEqual([
    { method: "GET", url: "/api/issues?project=demo" },
    { method: "HEAD", url: "/api/issues" },
  ]);
  const headers = upstreamRequests[0]!.headers;
  expect(headers.authorization).toBe("Bearer " + token);
  expect(headers.accept).toBe("application/json");
  for (const name of [
    "origin",
    "cookie",
    "proxy-authorization",
    "x-csrf-token",
    "x-forwarded-host",
  ]) {
    expect(headers[name]).toBeUndefined();
  }
});

it("rejects cross-origin and nonlocal requests without contacting the API", async () => {
  const send = await startProxy();
  for (const headers of [
    { origin: "http://127.0.0.1:4174" },
    { origin: "null" },
    { "sec-fetch-site": "same-site" },
    { "sec-fetch-site": "cross-site" },
    { host: "remote.example.test:4173", origin: localOrigin },
  ]) {
    expect((await send("/api/issues", "GET", headers)).status).toBe(403);
  }
  expect(upstreamRequests).toHaveLength(0);
});

it.each([
  "https://other.example.test:8443",
  "https://operator.example.test",
  "http://operator.example.test:8443",
  "https://operator.example.test:8443/api",
  "https://operator.example.test:8443/?x=1",
  "https://username@operator.example.test:8443",
])("rejects an unpinned or non-origin target %s", (unapproved) => {
  expect(() => configureReadProxy(new URL(unapproved), tokenPath)).toThrow(
    "Development API target must match the pinned HTTPS origin",
  );
});

it("rejects insecure, symlinked and malformed protected settings", () => {
  const fail = () =>
    expect(() => configureReadProxy(target, tokenPath)).toThrow(
      "SENTRYBOX_DEV_TOKEN_FILE and its origin pin must be protected files",
    );
  chmodSync(join(settings, "origin"), 0o644);
  fail();
  chmodSync(join(settings, "origin"), 0o600);
  chmodSync(tokenPath, 0o644);
  fail();
  chmodSync(tokenPath, 0o600);
  renameSync(tokenPath, join(settings, "token-real"));
  symlinkSync(join(settings, "token-real"), tokenPath);
  fail();
  rmSync(tokenPath);
  writeFileSync(tokenPath, "malformed bearer", { mode: 0o600 });
  fail();
});

it("enables the proxy through Vite's normal development configuration", async () => {
  vi.stubEnv("VITE_SENTRYBOX_FIXTURES", "0");
  vi.stubEnv("VITE_SENTRYBOX_ALLOW_MUTATIONS", "1");
  vi.stubEnv("SENTRYBOX_DEV_API_TARGET", target.origin);
  vi.stubEnv("SENTRYBOX_DEV_TOKEN_FILE", tokenPath);
  const root = fileURLToPath(new URL("../../", import.meta.url));
  const options = { root, configFile: join(root, "vite.config.ts") };
  const proxy = await resolveConfig(options, "serve");
  expect(proxy.plugins.map(({ name }) => name)).toContain(
    "sentrybox-read-only-api-proxy",
  );
  expect(proxy.define?.__SENTRYBOX_READ_ONLY_PROXY__).toBe("true");
  vi.stubEnv("VITE_SENTRYBOX_FIXTURES", "1");
  vi.stubEnv("SENTRYBOX_DEV_TOKEN_FILE", "");
  const fixtures = await resolveConfig(options, "serve");
  expect(fixtures.plugins.map(({ name }) => name)).not.toContain(
    "sentrybox-read-only-api-proxy",
  );
});

it("closes a stalled upstream without retrying", async () => {
  const send = await startProxy();
  expect((await send("/api/stalled")).status).toBe(502);
  expect(upstreamRequests.map(({ url }) => url)).toEqual(["/api/stalled"]);
});

it("refuses upstream redirects without returning a Location header", async () => {
  const send = await startProxy();
  const response = await send("/api/redirect");
  expect(response.status).toBe(502);
  expect(response.headers.location).toBeUndefined();
  expect(upstreamRequests.map(({ url }) => url)).toEqual(["/api/redirect"]);
});

it.each([undefined, "0", "1"])(
  "omits development credentials and targets from the built client (fixtures=%s)",
  async (fixtures) => {
    vi.stubEnv("NODE_ENV", "production");
    vi.stubEnv("VITE_SENTRYBOX_FIXTURES", fixtures);
    vi.stubEnv("SENTRYBOX_DEV_API_TARGET", target.origin);
    vi.stubEnv("SENTRYBOX_DEV_TOKEN_FILE", tokenPath);
    const root = fileURLToPath(new URL("../../", import.meta.url));
    const result = await build({
      root,
      configFile: join(root, "vite.config.ts"),
      logLevel: "silent",
      build: { write: false, sourcemap: true },
    });
    const output = (Array.isArray(result) ? result : [result]).flatMap(
      (entry) => ("output" in entry ? entry.output : []),
    );
    const bundled = output.map((entry) =>
      entry.type === "chunk" ? entry.code : String(entry.source),
    );
    expect(bundled.length).toBeGreaterThan(0);
    for (const content of bundled) {
      expect(content).not.toContain("%VITE_SENTRYBOX_FIXTURES%");
      expect(content).not.toContain(token);
      expect(content).not.toContain(tokenPath);
      expect(content).not.toContain(target.origin);
    }
    const scripts = output.flatMap((entry) =>
      entry.type === "chunk" ? [entry.code] : [],
    );
    expect(scripts.some((script) => script.includes("/auth/session"))).toBe(
      fixtures !== "1",
    );
  },
);
