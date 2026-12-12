import { createHash, timingSafeEqual } from "node:crypto";
import {
  closeSync,
  constants,
  fstatSync,
  openSync,
  readFileSync,
  readSync,
  statSync,
} from "node:fs";
import { isAbsolute } from "node:path";
import { TextDecoder } from "node:util";
import type { ProjectProvisionAuthority } from "./api/projects.js";
import {
  makeReceiptDeriver,
  type ProjectProvisionConfiguration,
} from "./storage/project-provisioning.js";

export interface SecretStore {
  resolve(reference: string): string;
  references(): readonly string[];
}

export interface LoadSecretStoreOptions {
  readonly environment?: Readonly<Record<string, string | undefined>>;
  readonly requiredReferences: readonly string[];
}

const SECRET_NAME = /^[A-Z][A-Z0-9_]*$/u;

export function loadSecretStore(options: LoadSecretStoreOptions): SecretStore {
  const environment = options.environment ?? process.env;
  const path = environment.ERROR_HUB_ENV_FILE?.trim();
  if (path === undefined || path.length === 0) {
    throw new Error("ERROR_HUB_ENV_FILE must be configured");
  }
  const required = validatedReferences(options.requiredReferences);
  const status = statSync(path);
  if (!status.isFile()) {
    throw new Error("ERROR_HUB_ENV_FILE must reference a regular file");
  }
  if ((status.mode & 0o077) !== 0) {
    throw new Error(
      "ERROR_HUB_ENV_FILE permissions must not allow group or world access",
    );
  }
  const values = parseCredentialFile(readFileSync(path, "utf8"));
  for (const reference of required) {
    if (!values.has(reference)) {
      throw new Error(`required credential reference is missing: ${reference}`);
    }
  }
  for (const name of values.keys()) {
    if (!required.has(name)) {
      throw new Error(`unreferenced credential entry: ${name}`);
    }
  }
  return new LoadedSecretStore(values, [...required].sort(compareCodePoints));
}

class LoadedSecretStore implements SecretStore {
  readonly #values: ReadonlyMap<string, string>;
  readonly #references: readonly string[];

  public constructor(
    values: ReadonlyMap<string, string>,
    references: readonly string[],
  ) {
    this.#values = new Map(values);
    this.#references = Object.freeze([...references]);
    Object.freeze(this);
  }

  public resolve(reference: string): string {
    const value = this.#values.get(reference);
    if (value === undefined) {
      throw new Error(`credential reference is not configured: ${reference}`);
    }
    return value;
  }

  public references(): readonly string[] {
    return this.#references;
  }

  public toJSON(): { readonly references: readonly string[] } {
    return { references: this.#references };
  }
}

function parseCredentialFile(contents: string): ReadonlyMap<string, string> {
  const values = new Map<string, string>();
  const lines = contents.split(/\r?\n/u);
  for (let index = 0; index < lines.length; index += 1) {
    const line = lines[index] ?? "";
    if (line.length === 0 || line.startsWith("#")) continue;
    const equals = line.indexOf("=");
    if (equals <= 0) {
      throw new Error(
        `credential file line ${String(index + 1)} must use KEY=VALUE`,
      );
    }
    const name = line.slice(0, equals);
    const value = line.slice(equals + 1);
    if (!SECRET_NAME.test(name)) {
      throw new Error(
        `credential file line ${String(index + 1)} has an invalid key`,
      );
    }
    if (values.has(name)) {
      throw new Error(`duplicate credential entry: ${name}`);
    }
    if (value.length === 0) {
      throw new Error(`credential entry is empty: ${name}`);
    }
    values.set(name, value);
  }
  return values;
}

function validatedReferences(references: readonly string[]): Set<string> {
  const result = new Set<string>();
  for (const reference of references) {
    if (!SECRET_NAME.test(reference)) {
      throw new Error(`invalid credential reference: ${reference}`);
    }
    if (result.has(reference)) {
      throw new Error(`duplicate required credential reference: ${reference}`);
    }
    result.add(reference);
  }
  return result;
}

function compareCodePoints(left: string, right: string): number {
  return left < right ? -1 : left > right ? 1 : 0;
}

const PROVISION_TOKEN = "SENTRYBOX_PROJECT_PROVISION_TOKEN";
const RECEIPT_SEED = "SENTRYBOX_PROJECT_RECEIPT_SEED_V1";
const PROD_PROVISION_TOKEN = "SENTRYBOX_PROJECT_PROVISION_PROD_TOKEN";
const PROD_RECEIPT_SEED = "SENTRYBOX_PROJECT_PROD_RECEIPT_SEED";
const secretPattern = /^[0-9a-f]{64}$/u;

export function loadProjectProvisionAuthority(
  environment: Readonly<Record<string, string | undefined>>,
  publicIngestHosts: readonly string[],
): ProjectProvisionAuthority | undefined {
  const secretPath = environment.ERROR_HUB_PROJECT_PROVISION_SECRETS_FILE;
  if (secretPath === undefined) return undefined;
  let grants: Omit<ProjectProvisionAuthority, "configuration">;
  try {
    const values = parseCredentialFile(
      decodeUtf8(readBoundFile(secretPath, 4096, true)),
    );
    const token = values.get(PROVISION_TOKEN);
    const seed = values.get(RECEIPT_SEED);
    const prodToken = values.get(PROD_PROVISION_TOKEN);
    const prodSeed = values.get(PROD_RECEIPT_SEED);
    if (
      token === undefined ||
      seed === undefined ||
      (values.size !== 2 &&
        (values.size !== 4 ||
          prodToken === undefined ||
          prodSeed === undefined)) ||
      new Set(values.values()).size !== values.size ||
      [...values.values()].some((value) => !secretPattern.test(value))
    )
      throw new Error();
    grants = {
      staging: makeProvisionGrant(token, seed),
      ...(prodToken !== undefined && prodSeed !== undefined
        ? { prod: makeProvisionGrant(prodToken, prodSeed) }
        : {}),
    };
  } catch {
    throw new Error("Invalid project provision credentials");
  }

  let configuration: ProjectProvisionConfiguration;
  try {
    configuration = readMountedProjectProjection(
      environment.ERROR_HUB_PROJECT_CONFIG_FILE,
      publicIngestHosts,
    );
  } catch {
    throw new Error("Invalid admitted project configuration");
  }
  return { configuration, ...grants };
}

function makeProvisionGrant(
  token: string,
  seed: string,
): ProjectProvisionAuthority["staging"] {
  const tokenDigest = createHash("sha256").update(token, "utf8").digest();
  return {
    authorize: (token) =>
      secretPattern.test(token) &&
      timingSafeEqual(
        createHash("sha256").update(token, "utf8").digest(),
        tokenDigest,
      ),
    derive: makeReceiptDeriver(Buffer.from(seed, "hex")),
  };
}

// The protected tools validate the complete profile and admit this exact digest.
// The server needs only the validated receiver and every project reservation.
function readMountedProjectProjection(
  path: string | undefined,
  publicIngestHosts: readonly string[],
): ProjectProvisionConfiguration {
  if (path === undefined) throw new Error();
  const raw = readBoundFile(path, 1024 * 1024, false);
  const input = JSON.parse(decodeUtf8(raw)) as unknown;
  if (
    !isRecord(input) ||
    ![1, 2, 3].includes(input.version as number) ||
    !Array.isArray(input.projects) ||
    input.projects.length === 0 ||
    typeof input.publicBaseUrl !== "string"
  )
    throw new Error();
  const url = new URL(input.publicBaseUrl);
  if (
    url.protocol !== "https:" ||
    input.publicBaseUrl !== url.origin ||
    !publicIngestHosts.includes(url.host)
  )
    throw new Error();
  const ids = new Set<number>();
  const slugs = new Set<string>();
  const reservations = input.projects.map((project: unknown) => {
    if (
      !isRecord(project) ||
      typeof project.id !== "number" ||
      !Number.isSafeInteger(project.id) ||
      project.id <= 0 ||
      typeof project.slug !== "string" ||
      project.slug.trim() !== project.slug ||
      project.slug.length === 0 ||
      ids.has(project.id) ||
      slugs.has(project.slug)
    )
      throw new Error();
    ids.add(project.id);
    slugs.add(project.slug);
    return Object.freeze({ id: project.id, slug: project.slug });
  });
  return Object.freeze({
    manifestSha256: createHash("sha256").update(raw).digest("hex"),
    publicOrigin: url.origin,
    reservations: Object.freeze(reservations),
  });
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function decodeUtf8(bytes: Buffer): string {
  return new TextDecoder("utf-8", { fatal: true, ignoreBOM: true }).decode(
    bytes,
  );
}

function readBoundFile(
  path: string,
  maximumBytes: number,
  protectedSecret: boolean,
): Buffer {
  if (!isAbsolute(path)) throw new Error();
  const descriptor = openSync(
    path,
    constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK,
  );
  try {
    const status = fstatSync(descriptor);
    if (
      !status.isFile() ||
      status.size < 1 ||
      status.size > maximumBytes ||
      (protectedSecret &&
        (status.uid !== process.getuid?.() || (status.mode & 0o7777) !== 0o600))
    )
      throw new Error();
    const buffer = Buffer.alloc(status.size + 1);
    let read = 0;
    while (read < buffer.length) {
      const current = readSync(
        descriptor,
        buffer,
        read,
        buffer.length - read,
        null,
      );
      if (current === 0) break;
      read += current;
    }
    const last = fstatSync(descriptor);
    if (
      read !== status.size ||
      last.size !== status.size ||
      last.mtimeMs !== status.mtimeMs ||
      last.ctimeMs !== status.ctimeMs
    )
      throw new Error();
    return buffer.subarray(0, read);
  } finally {
    closeSync(descriptor);
  }
}
