import {
  closeSync,
  constants,
  fstatSync,
  lstatSync,
  openSync,
  readSync,
  realpathSync,
} from "node:fs";
import type { IncomingMessage, ServerResponse } from "node:http";
import { request as requestHttps } from "node:https";
import { dirname, isAbsolute, join, relative, sep } from "node:path";
import { fileURLToPath } from "node:url";
import { defineConfig, loadEnv, type Plugin } from "vite";
import react from "@vitejs/plugin-react";

const API_PATH = /^\/api(?:\/|\?|$)/u;
const LOCAL_BINDING = { host: "127.0.0.1", port: 4173, strictPort: true };
const LOCAL_HOST = LOCAL_BINDING.host + ":" + String(LOCAL_BINDING.port);
const TARGET_ERROR =
  "Development API target must match the pinned HTTPS origin";
const TOKEN_ERROR =
  "SENTRYBOX_DEV_TOKEN_FILE and its origin pin must be protected files outside the checkout";

function readProtectedFile(path: string): string {
  const descriptor = openSync(
    path,
    constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK,
  );
  try {
    const file = fstatSync(descriptor);
    if (
      !file.isFile() ||
      file.uid !== process.getuid?.() ||
      file.nlink !== 1 ||
      (file.mode & 0o7777) !== 0o600 ||
      file.size < 1 ||
      file.size > 4096
    )
      throw new Error();
    const bytes = Buffer.alloc(file.size + 1);
    const length = readSync(descriptor, bytes);
    if (length !== file.size) throw new Error();
    return new TextDecoder("utf-8", { fatal: true })
      .decode(bytes.subarray(0, length))
      .replace(/\r?\n$/u, "");
  } finally {
    closeSync(descriptor);
  }
}

function readProxyCredential(target: URL, tokenPath: string): string {
  const directory = dirname(tokenPath);
  let pin: string;
  try {
    const repo = realpathSync(
      fileURLToPath(new URL("../../", import.meta.url)),
    );
    const fromRepo = relative(repo, directory);
    if (
      !isAbsolute(tokenPath) ||
      tokenPath.endsWith(sep) ||
      realpathSync(directory) !== directory ||
      (fromRepo !== ".." && !fromRepo.startsWith(".." + sep))
    )
      throw new Error();
    const parent = lstatSync(directory);
    if (
      !parent.isDirectory() ||
      parent.uid !== process.getuid?.() ||
      (parent.mode & 0o7777) !== 0o700
    )
      throw new Error();
    pin = readProtectedFile(join(directory, "origin"));
  } catch {
    throw new Error(TOKEN_ERROR);
  }
  if (
    target.protocol !== "https:" ||
    target.href !== target.origin + "/" ||
    target.origin !== pin
  )
    throw new Error(TARGET_ERROR);
  try {
    const token = readProtectedFile(tokenPath);
    if (!/^[A-Za-z0-9_-]{43}$/u.test(token)) throw new Error();
    return token;
  } catch {
    throw new Error(TOKEN_ERROR);
  }
}

function reject(response: ServerResponse, status: number, message: string) {
  response.writeHead(status, {
    "cache-control": "no-store",
    "content-type": "application/json",
  });
  response.end(JSON.stringify({ error: { message } }));
}

function isLocalRequest(request: IncomingMessage): boolean {
  const host = request.headersDistinct.host;
  const { origin, "sec-fetch-site": fetchSite } = request.headers;
  return (
    host?.length === 1 &&
    host[0] === LOCAL_HOST &&
    (origin === undefined || origin === "http://" + LOCAL_HOST) &&
    (fetchSite === undefined ||
      fetchSite === "same-origin" ||
      fetchSite === "none")
  );
}

export function configureReadProxy(target: URL, tokenPath: string): Plugin {
  const origin = new URL(target.href);
  const authorization = "Bearer " + readProxyCredential(origin, tokenPath);
  return {
    name: "sentrybox-read-only-api-proxy",
    apply: "serve",
    config: () => ({ server: { ...LOCAL_BINDING, cors: false } }),
    configResolved({ server }) {
      if (
        server.host !== LOCAL_BINDING.host ||
        server.port !== LOCAL_BINDING.port ||
        !server.strictPort
      )
        throw new Error("Development API proxy requires 127.0.0.1:4173");
    },
    configureServer(server) {
      server.middlewares.use((request, response, next) => {
        const path = request.url ?? "";
        if (!API_PATH.test(path)) return next();
        if (!isLocalRequest(request)) {
          reject(
            response,
            403,
            "Development API proxy requires a local request.",
          );
          return;
        }
        const { method } = request;
        if (method !== "GET" && method !== "HEAD") {
          reject(
            response,
            405,
            "Mutations are disabled by the local development proxy.",
          );
          return;
        }
        const { accept, "accept-encoding": acceptEncoding } = request.headers;
        // The socket destination and Host come from the pin. Only forward
        // representation headers so browser credentials never reach the API.
        const upstream = requestHttps(
          origin,
          {
            path,
            method,
            agent: false,
            timeout: 15_000,
            rejectUnauthorized: true,
            headers: {
              authorization,
              ...(accept === undefined ? {} : { accept }),
              ...(acceptEncoding === undefined
                ? {}
                : { "accept-encoding": acceptEncoding }),
            },
          },
          (incoming) => {
            const status = incoming.statusCode ?? 502;
            if (status >= 300 && status < 400) {
              incoming.destroy();
              reject(response, 502, "Development API redirects are disabled.");
              return;
            }
            response.setHeader("cache-control", "no-store");
            for (const name of [
              "content-type",
              "content-encoding",
              "content-disposition",
              "content-length",
            ]) {
              const value = incoming.headers[name];
              if (value !== undefined) response.setHeader(name, value);
            }
            response.writeHead(status);
            incoming.on("error", () => response.destroy());
            incoming.pipe(response);
          },
        );
        upstream.once("timeout", () => upstream.destroy(new Error("Timeout")));
        upstream.on("error", () => {
          if (response.destroyed) return;
          if (response.headersSent) response.destroy();
          else reject(response, 502, "Development API is unavailable.");
        });
        response.on("close", () => upstream.destroy());
        upstream.end();
      });
    },
  };
}

function parseTarget(value: string): URL {
  try {
    return new URL(value);
  } catch {
    throw new Error(TARGET_ERROR);
  }
}

export default defineConfig(({ command, isPreview, mode }) => {
  const env = loadEnv(mode, process.cwd(), [
    "VITE_SENTRYBOX_",
    "SENTRYBOX_DEV_API_TARGET",
  ]);
  const dev = command === "serve" && !isPreview;
  const mobile =
    command === "build" && process.env.VITE_SENTRYBOX_MOBILE === "1";
  const fixtures = !mobile && env.VITE_SENTRYBOX_FIXTURES === "1";
  const apiTarget = dev && !fixtures ? env.SENTRYBOX_DEV_API_TARGET : undefined;
  const proxy = apiTarget
    ? configureReadProxy(
        parseTarget(apiTarget),
        process.env.SENTRYBOX_DEV_TOKEN_FILE ?? "",
      )
    : undefined;
  return {
    ...(mobile ? { base: "./" } : {}),
    define: {
      "import.meta.env.VITE_SENTRYBOX_MOBILE": JSON.stringify(
        mobile ? "1" : "0",
      ),
      "import.meta.env.VITE_SENTRYBOX_FIXTURES": JSON.stringify(
        fixtures ? "1" : "0",
      ),
      __SENTRYBOX_READ_ONLY_PROXY__: JSON.stringify(
        dev &&
          (proxy !== undefined || env.VITE_SENTRYBOX_ALLOW_MUTATIONS !== "1"),
      ),
    },
    plugins: [
      react(),
      ...(proxy ? [proxy] : []),
      ...(mobile
        ? [
            {
              name: "sentrybox-local-assets",
              transformIndexHtml: (html: string) =>
                html.replace(
                  /<script data-fixture-bootstrap>[\s\S]*?<\/script>/u,
                  "",
                ),
            },
          ]
        : []),
    ],
    server: LOCAL_BINDING,
  };
});
