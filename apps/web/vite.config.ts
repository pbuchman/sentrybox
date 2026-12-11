import { defineConfig, loadEnv, type Plugin } from "vite";
import react from "@vitejs/plugin-react";

const API_PATH = /^\/api(?:\/|\?|$)/u;

function readOnlyApiProxy(): Plugin {
  return {
    name: "sentrybox-read-only-api-proxy",
    configureServer(server) {
      server.middlewares.use((request, response, next) => {
        const isApiRequest = API_PATH.test(request.url ?? "");
        const isRead = request.method === "GET" || request.method === "HEAD";
        if (!isApiRequest || isRead) {
          next();
          return;
        }
        response.statusCode = 405;
        response.setHeader("Content-Type", "application/json");
        response.end(
          JSON.stringify({
            error: {
              message: "Mutations are disabled by the local development proxy.",
            },
          }),
        );
      });
    },
  };
}

export default defineConfig(({ mode }) => {
  const env = loadEnv(mode, process.cwd(), "");
  const apiTarget =
    env.VITE_SENTRYBOX_FIXTURES === "1"
      ? undefined
      : env.SENTRYBOX_DEV_API_TARGET;
  return {
    define: {
      __SENTRYBOX_READ_ONLY_PROXY__: JSON.stringify(Boolean(apiTarget)),
    },
    plugins: apiTarget ? [readOnlyApiProxy(), react()] : [react()],
    server: {
      host: "127.0.0.1",
      port: 4173,
      strictPort: true,
      ...(apiTarget
        ? {
            proxy: {
              [API_PATH.source]: {
                target: apiTarget,
                changeOrigin: true,
                secure: true,
                configure(proxy) {
                  proxy.on("proxyReq", (request) => {
                    // Read-only local requests must not inherit localhost as their
                    // origin when the private deployment validates browser origins.
                    request.removeHeader("origin");
                  });
                },
              },
            },
          }
        : {}),
    },
  };
});
