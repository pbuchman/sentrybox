import { createHash } from "node:crypto";
import {
  closeSync,
  constants,
  fstatSync,
  lstatSync,
  openSync,
  readSync,
  realpathSync,
} from "node:fs";
import type { BigIntStats } from "node:fs";
import { dirname, resolve } from "node:path";

const CLIENTS = ["skill", "monitor", "probe", "worker", "dev"] as const;
const MAX_REGISTRY_BYTES = 64 * 1024;
const MACHINE_ID = /^[a-z0-9][a-z0-9._-]{0,63}$/u;
const DIGEST = /^[a-f0-9]{64}$/u;
const TOKEN = /^[A-Za-z0-9_-]{42}[AEIMQUYcgkosw048]$/u;

export const PROBE_IDS = {
  operator: "probe-operator",
  worker: "probe-worker",
  selector: "worker-selector",
} as const;

export interface Machine {
  readonly kind: "machine";
  readonly id: string;
  readonly client: (typeof CLIENTS)[number];
}

export interface MachineRegistry {
  verify(token: string): Machine | null;
  reload(): void;
}

interface MachineEntry {
  readonly id: string;
  readonly client: Machine["client"];
  readonly digest: string;
}

export function digestMachineToken(token: string): string {
  return createHash("sha256").update(token).digest("hex");
}

export function validateMachineEntries(entries: unknown): MachineEntry[] {
  if (!Array.isArray(entries)) throw invalidRegistry();

  const digests = new Set<string>();
  const clientsById = new Map<string, Machine["client"]>();
  return entries.map((entry: unknown) => {
    if (
      entry === null ||
      typeof entry !== "object" ||
      Object.keys(entry).length !== 3 ||
      !("id" in entry && "client" in entry && "digest" in entry)
    ) {
      throw invalidRegistry();
    }

    const { id, client, digest } = entry;
    if (
      typeof id !== "string" ||
      !MACHINE_ID.test(id) ||
      !isMachineClient(client) ||
      typeof digest !== "string" ||
      !DIGEST.test(digest) ||
      digests.has(digest) ||
      (clientsById.has(id) && clientsById.get(id) !== client)
    ) {
      throw invalidRegistry();
    }
    digests.add(digest);
    clientsById.set(id, client);
    return { id, client, digest };
  });
}

function isMachineClient(value: unknown): value is Machine["client"] {
  return CLIENTS.some((client) => client === value);
}

export function validateMachineDirectory(path: string): void {
  if (resolve(path) !== path || realpathSync.native(path) !== path) {
    throw invalidRegistry();
  }
  const directory = lstatSync(path);
  if (
    !directory.isDirectory() ||
    directory.uid !== process.geteuid?.() ||
    (directory.mode & 0o7777) !== 0o700
  ) {
    throw invalidRegistry();
  }
}

function invalidRegistry(): Error {
  return new Error("Invalid machine registry.");
}

function snapshot(stat: BigIntStats): string {
  return [stat.dev, stat.ino, stat.size, stat.ctimeNs, stat.mtimeNs].join(":");
}

function withRegistryFile<Result>(
  path: string,
  read: (descriptor: number, stat: BigIntStats) => Result,
): Result {
  try {
    validateMachineDirectory(dirname(path));
    const descriptor = openSync(
      path,
      constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK,
    );
    try {
      const file = fstatSync(descriptor, { bigint: true });
      const owner = process.geteuid?.();
      if (
        !file.isFile() ||
        owner === undefined ||
        file.uid !== BigInt(owner) ||
        file.nlink !== 1n ||
        (file.mode & 0o7777n) !== 0o600n ||
        file.size < 1n ||
        file.size > MAX_REGISTRY_BYTES
      ) {
        throw invalidRegistry();
      }
      return read(descriptor, file);
    } finally {
      closeSync(descriptor);
    }
  } catch {
    throw invalidRegistry();
  }
}

function readEntries(descriptor: number, file: BigIntStats): MachineEntry[] {
  const bytes = Buffer.alloc(Number(file.size) + 1);
  const length = readSync(descriptor, bytes);
  if (
    length !== Number(file.size) ||
    snapshot(fstatSync(descriptor, { bigint: true })) !== snapshot(file)
  ) {
    throw invalidRegistry();
  }
  const contents = new TextDecoder("utf-8", { fatal: true }).decode(
    bytes.subarray(0, length),
  );
  return validateMachineEntries(JSON.parse(contents));
}

export function readMachineEntries(path: string): MachineEntry[] {
  return withRegistryFile(path, readEntries);
}

export function serializeMachineEntries(
  entries: readonly MachineEntry[],
): string {
  const contents = `${JSON.stringify(validateMachineEntries(entries))}\n`;
  if (Buffer.byteLength(contents) > MAX_REGISTRY_BYTES) throw invalidRegistry();
  return contents;
}

export function openRegistry(path: string): MachineRegistry {
  let version: string | undefined;
  let machines = new Map<string, Machine>();

  function refresh(force: boolean): void {
    try {
      withRegistryFile(path, (descriptor, file) => {
        const nextVersion = snapshot(file);
        if (!force && version === nextVersion) return;
        const entries = readEntries(descriptor, file);
        machines = new Map(
          entries.map(({ digest, id, client }) => [
            digest,
            Object.freeze({ kind: "machine", id, client }),
          ]),
        );
        version = nextVersion;
      });
    } catch (error) {
      version = undefined;
      machines.clear();
      throw error;
    }
  }

  refresh(true);
  return {
    verify(token) {
      if (!TOKEN.test(token)) return null;
      try {
        refresh(false);
        return machines.get(digestMachineToken(token)) ?? null;
      } catch {
        return null;
      }
    },
    reload() {
      refresh(true);
    },
  };
}
