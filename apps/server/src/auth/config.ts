import {
  closeSync,
  constants,
  fstatSync,
  lstatSync,
  openSync,
  readSync,
} from "node:fs";
import { dirname, isAbsolute, normalize, resolve } from "node:path";
import { loadPrivateOrigin } from "../config.js";

export type AuthConfig =
  | { readonly mode: "local" }
  | {
      readonly mode: "google";
      readonly domain: string;
      readonly clientId: string;
      readonly clientSecret: string;
      readonly registryPath: string;
      readonly sessionPath: string;
    };

type GoogleCredentials = Pick<
  Extract<AuthConfig, { mode: "google" }>,
  "domain" | "clientId" | "clientSecret"
>;

const MAXIMUM_GOOGLE_CONFIG_BYTES = 4096;
const DOMAIN_LABEL = /^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?$/u;
const GOOGLE_CLIENT_ID =
  /^[A-Za-z0-9_-]{1,256}\.apps\.googleusercontent\.com$/u;
const GOOGLE_CLIENT_SECRET = /^[A-Za-z0-9_-]{1,256}$/u;

export function loadAuth(environment: NodeJS.ProcessEnv): AuthConfig {
  const mode = environment.ERROR_HUB_AUTH_MODE;
  if (mode === "local") return { mode };
  if (mode !== "google") {
    throw new Error(
      "ERROR_HUB_AUTH_MODE must be explicitly set to local or google",
    );
  }

  loadPrivateOrigin(environment, mode);
  const configPath = configuredPath(
    environment,
    "ERROR_HUB_GOOGLE_CONFIG_FILE",
  );
  const registryPath = configuredPath(
    environment,
    "ERROR_HUB_MACHINE_REGISTRY_PATH",
  );
  const sessionPath = configuredPath(environment, "ERROR_HUB_SESSION_PATH");
  const databasePath = resolve(
    environment.ERROR_HUB_DATABASE_PATH ?? "data/error-hub.sqlite",
  );
  if (
    new Set([configPath, registryPath, sessionPath, databasePath]).size !== 4
  ) {
    throw new Error(
      "Google config, machine registry, session and event database paths must be distinct",
    );
  }

  return {
    mode,
    ...readGoogleCredentials(configPath),
    registryPath,
    sessionPath,
  };
}

function configuredPath(environment: NodeJS.ProcessEnv, name: string): string {
  const path = environment[name];
  if (
    path === undefined ||
    !isAbsolute(path) ||
    path !== normalize(path) ||
    path.endsWith("/") ||
    path !== path.trim() ||
    /[\0\r\n]/u.test(path)
  ) {
    throw new Error(`${name} must be an absolute file path`);
  }
  return path;
}

function readGoogleCredentials(path: string): GoogleCredentials {
  try {
    const owner = process.getuid?.();
    const parent = lstatSync(dirname(path));
    if (
      !parent.isDirectory() ||
      parent.uid !== owner ||
      (parent.mode & 0o7777) !== 0o700
    ) {
      throw new Error();
    }
    const descriptor = openSync(
      path,
      constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK,
    );
    try {
      const file = fstatSync(descriptor);
      if (
        !file.isFile() ||
        file.uid !== owner ||
        file.nlink !== 1 ||
        (file.mode & 0o7777) !== 0o600 ||
        file.size < 1 ||
        file.size > MAXIMUM_GOOGLE_CONFIG_BYTES
      ) {
        throw new Error();
      }
      const bytes = Buffer.alloc(file.size + 1);
      const length = readSync(descriptor, bytes);
      if (length !== file.size) throw new Error();
      return parseGoogleCredentials(
        new TextDecoder("utf-8", { fatal: true }).decode(
          bytes.subarray(0, length),
        ),
      );
    } finally {
      closeSync(descriptor);
    }
  } catch {
    throw new Error(
      "ERROR_HUB_GOOGLE_CONFIG_FILE must contain valid Google credentials in a protected file",
    );
  }
}

function parseGoogleCredentials(content: string): GoogleCredentials {
  const config: unknown = JSON.parse(content);
  if (
    config === null ||
    typeof config !== "object" ||
    Array.isArray(config) ||
    Object.keys(config).length !== 3
  ) {
    throw new Error();
  }
  const { domain, clientId, clientSecret } = config as Record<string, unknown>;
  if (
    typeof domain !== "string" ||
    domain.length > 253 ||
    !domain.includes(".") ||
    !domain.split(".").every((label) => DOMAIN_LABEL.test(label)) ||
    typeof clientId !== "string" ||
    !GOOGLE_CLIENT_ID.test(clientId) ||
    typeof clientSecret !== "string" ||
    !GOOGLE_CLIENT_SECRET.test(clientSecret)
  ) {
    throw new Error();
  }
  return { domain, clientId, clientSecret };
}
