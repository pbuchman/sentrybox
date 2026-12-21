import {
  chmodSync,
  mkdtempSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { describe, expect, it } from "vitest";
import { loadAuth } from "./auth/config.js";
import { loadPrivateOrigin, loadPublicServerConfig } from "./config.js";
import { runMain } from "./main.js";

const googleCredentials = {
  domain: "workspace.example",
  clientId: "synthetic-client.apps.googleusercontent.com",
  clientSecret: "synthetic-client-secret",
};

function withGoogleConfig(
  test: (environment: NodeJS.ProcessEnv, path: string) => void,
): void {
  const directory = mkdtempSync(join(tmpdir(), "sentrybox-auth-config-"));
  const path = join(directory, "google.json");
  try {
    writeFileSync(path, JSON.stringify(googleCredentials), { mode: 0o600 });
    test(
      {
        ERROR_HUB_AUTH_MODE: "google",
        ERROR_HUB_PRIVATE_ORIGIN: "https://hub.example.ts.net:8443",
        ERROR_HUB_GOOGLE_CONFIG_FILE: path,
        ERROR_HUB_MACHINE_REGISTRY_PATH: join(directory, "machines.json"),
        ERROR_HUB_SESSION_PATH: join(directory, "sessions.sqlite"),
        ERROR_HUB_DATABASE_PATH: join(directory, "events.sqlite"),
      },
      path,
    );
  } finally {
    rmSync(directory, { recursive: true, force: true });
  }
}

describe("operator authentication configuration", () => {
  it("rejects implicit local mode", () => {
    expect(() => loadAuth({})).toThrow();
  });

  it("selects local mode only when explicit", () => {
    expect(loadAuth({ ERROR_HUB_AUTH_MODE: "local" })).toEqual({
      mode: "local",
    });
    for (const mode of ["", "LOCAL", "local ", "production"]) {
      expect(() => loadAuth({ ERROR_HUB_AUTH_MODE: mode })).toThrow(
        "ERROR_HUB_AUTH_MODE",
      );
    }
  });

  it("accepts the explicit default HTTPS port used by the standalone starter", () => {
    expect(
      loadPrivateOrigin(
        { ERROR_HUB_PRIVATE_ORIGIN: "https://localhost:443" },
        "local",
      ).origin,
    ).toBe("https://localhost");
  });

  it("loads Google credentials from the protected file", () => {
    withGoogleConfig((environment) => {
      expect(loadAuth(environment)).toEqual({
        mode: "google",
        ...googleCredentials,
        registryPath: environment.ERROR_HUB_MACHINE_REGISTRY_PATH,
        sessionPath: environment.ERROR_HUB_SESSION_PATH,
      });
    });
  });

  it.each([
    "ERROR_HUB_PRIVATE_ORIGIN",
    "ERROR_HUB_GOOGLE_CONFIG_FILE",
    "ERROR_HUB_MACHINE_REGISTRY_PATH",
    "ERROR_HUB_SESSION_PATH",
  ])("fails closed without %s in Google mode", (name) => {
    withGoogleConfig((environment) => {
      delete environment[name];
      expect(() => loadAuth(environment)).toThrow(name);
    });
  });

  it.each([
    "http://hub.example.ts.net:8443",
    "https://hub.example.ts.net:8443/",
    "https://hub.example.ts.net:8443/#",
    "https://hub.example.ts.net:8443?",
    "https://hub.example.ts.net:0",
    "https://hub.example.ts.net:99999",
    "https://hub.example.ts.net:443",
    " https://hub.example.ts.net:8443 ",
    "https://credentials@hub.example.ts.net:8443",
    "invalid-origin-containing-private-value",
  ])("rejects a malformed private HTTPS origin", (origin) => {
    withGoogleConfig((environment) => {
      expect(() =>
        loadAuth({ ...environment, ERROR_HUB_PRIVATE_ORIGIN: origin }),
      ).toThrow(/^ERROR_HUB_PRIVATE_ORIGIN must be an exact HTTPS origin$/u);
    });
  });

  it("rejects relative, ambiguous and shared auth file paths", () => {
    withGoogleConfig((environment) => {
      for (const path of [
        "sessions.sqlite",
        "/sessions/../sessions.sqlite",
        "/sessions.sqlite\0",
      ]) {
        expect(() =>
          loadAuth({ ...environment, ERROR_HUB_SESSION_PATH: path }),
        ).toThrow("ERROR_HUB_SESSION_PATH");
      }
      expect(() =>
        loadAuth({
          ...environment,
          ERROR_HUB_SESSION_PATH: environment.ERROR_HUB_DATABASE_PATH,
        }),
      ).toThrow("paths must be distinct");
    });
  });

  it("rejects partial, malformed and extra Google settings without reporting credentials", () => {
    withGoogleConfig((environment, path) => {
      const invalid = [
        JSON.stringify({ ...googleCredentials, domain: "*.example" }),
        JSON.stringify({ ...googleCredentials, clientId: "synthetic-invalid" }),
        JSON.stringify({
          ...googleCredentials,
          clientSecret: "synthetic invalid",
        }),
        JSON.stringify({ ...googleCredentials, clientSecret: undefined }),
        JSON.stringify({ ...googleCredentials, extra: true }),
        JSON.stringify(googleCredentials).slice(0, -1),
      ];
      for (const content of invalid) {
        writeFileSync(path, content);
        expect(() => loadAuth(environment)).toThrow(
          /^ERROR_HUB_GOOGLE_CONFIG_FILE must contain valid Google credentials in a protected file$/u,
        );
      }
    });
  });

  it("rejects symlinks, missing files and overly broad Google config permissions", () => {
    withGoogleConfig((environment, path) => {
      const link = join(dirname(path), "link.json");
      symlinkSync(path, link);
      expect(() =>
        loadAuth({ ...environment, ERROR_HUB_GOOGLE_CONFIG_FILE: link }),
      ).toThrow("protected file");
      chmodSync(path, 0o640);
      expect(() => loadAuth(environment)).toThrow("protected file");
      rmSync(path);
      expect(() => loadAuth(environment)).toThrow("protected file");
    });
  });

  it("validates authentication before service startup", async () => {
    await expect(runMain({})).rejects.toThrow("ERROR_HUB_AUTH_MODE");
    await expect(runMain({ ERROR_HUB_AUTH_MODE: "google" })).rejects.toThrow(
      "ERROR_HUB_PRIVATE_ORIGIN",
    );
  });
});

describe("public server configuration", () => {
  it("loads bounded defaults and the credential-file location", () => {
    expect(
      loadPublicServerConfig({
        ERROR_HUB_ENV_FILE: "/run/secrets/error-hub",
      }),
    ).toEqual({
      envFile: "/run/secrets/error-hub",
      requestTimeoutMs: 10_000,
      globalRateLimit: 5_000,
      sourceRateLimit: 120,
      maxSourceKeys: 10_000,
      projectRateLimit: 1_000,
      rateWindowMs: 60_000,
      retryAfterSeconds: 60,
      maxConcurrentParses: 16,
      shadowQueueCapacity: 100,
      shadowConcurrency: 2,
    });
  });

  it("accepts explicit positive safe-integer guard values", () => {
    expect(
      loadPublicServerConfig({
        ERROR_HUB_ENV_FILE: "/run/secrets/error-hub",
        ERROR_HUB_INGEST_REQUEST_TIMEOUT_MS: "2500",
        ERROR_HUB_INGEST_GLOBAL_RATE_LIMIT: "2000",
        ERROR_HUB_INGEST_SOURCE_RATE_LIMIT: "20",
        ERROR_HUB_INGEST_MAX_SOURCE_KEYS: "500",
        ERROR_HUB_INGEST_PROJECT_RATE_LIMIT: "200",
        ERROR_HUB_INGEST_RATE_WINDOW_MS: "30000",
        ERROR_HUB_INGEST_RETRY_AFTER_SECONDS: "30",
        ERROR_HUB_INGEST_MAX_CONCURRENT_PARSES: "4",
        ERROR_HUB_SHADOW_QUEUE_CAPACITY: "8",
        ERROR_HUB_SHADOW_CONCURRENCY: "1",
      }),
    ).toMatchObject({
      requestTimeoutMs: 2_500,
      globalRateLimit: 2_000,
      sourceRateLimit: 20,
      maxSourceKeys: 500,
      projectRateLimit: 200,
      rateWindowMs: 30_000,
      retryAfterSeconds: 30,
      maxConcurrentParses: 4,
      shadowQueueCapacity: 8,
      shadowConcurrency: 1,
    });
  });

  it.each([
    ["ERROR_HUB_INGEST_REQUEST_TIMEOUT_MS", "0"],
    ["ERROR_HUB_INGEST_GLOBAL_RATE_LIMIT", "0"],
    ["ERROR_HUB_INGEST_SOURCE_RATE_LIMIT", "-1"],
    ["ERROR_HUB_INGEST_MAX_SOURCE_KEYS", "0"],
    ["ERROR_HUB_INGEST_PROJECT_RATE_LIMIT", "1.5"],
    ["ERROR_HUB_INGEST_RATE_WINDOW_MS", "NaN"],
    ["ERROR_HUB_INGEST_RETRY_AFTER_SECONDS", "9007199254740992"],
    ["ERROR_HUB_INGEST_MAX_CONCURRENT_PARSES", ""],
    ["ERROR_HUB_SHADOW_QUEUE_CAPACITY", "value"],
    ["ERROR_HUB_SHADOW_CONCURRENCY", "0"],
  ])("rejects invalid %s=%s", (name, value) => {
    expect(() =>
      loadPublicServerConfig({
        ERROR_HUB_ENV_FILE: "/run/secrets/error-hub",
        [name]: value,
      }),
    ).toThrow(name);
  });
});
