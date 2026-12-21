// Issue directly with --registry, or write a protected --record for transfer
// without the token. Import and retire only one record at a time using
// --registry with --import-record or --remove-record.
import { randomBytes } from "node:crypto";
import {
  closeSync,
  fchmodSync,
  fsyncSync,
  lstatSync,
  mkdirSync,
  openSync,
  renameSync,
  rmdirSync,
  unlinkSync,
  writeFileSync,
} from "node:fs";
import { dirname, join, resolve } from "node:path";
import process from "node:process";
import { parseArgs } from "node:util";
import {
  digestMachineToken,
  readMachineEntries,
  serializeMachineEntries,
  validateMachineDirectory,
} from "../../apps/server/src/auth/machines.ts";

function protectedPath(path) {
  if (path === undefined || resolve(path) !== path) throw new Error();
  validateMachineDirectory(dirname(path));
  return path;
}

function writeNewFile(path, contents) {
  const descriptor = openSync(path, "wx", 0o600);
  try {
    try {
      fchmodSync(descriptor, 0o600);
      writeFileSync(descriptor, contents);
      fsyncSync(descriptor);
    } finally {
      closeSync(descriptor);
    }
  } catch (error) {
    unlinkSync(path);
    throw error;
  }
}

function replaceRegistry(path, contents) {
  const staged = join(
    dirname(path),
    `.machines-${randomBytes(16).toString("hex")}`,
  );
  writeNewFile(staged, contents);
  try {
    renameSync(staged, path);
  } catch (error) {
    unlinkSync(staged);
    throw error;
  }
}

function withRegistryUpdate(path, update) {
  const lock = `${path}.lock`;
  mkdirSync(lock, { mode: 0o700 });
  try {
    const previous = lstatSync(path, { bigint: true, throwIfNoEntry: false });
    const current = previous === undefined ? [] : readMachineEntries(path);
    update(current, (contents) => {
      const actual = lstatSync(path, { bigint: true, throwIfNoEntry: false });
      if (
        previous?.dev !== actual?.dev ||
        previous?.ino !== actual?.ino ||
        previous?.ctimeNs !== actual?.ctimeNs ||
        previous?.mtimeNs !== actual?.mtimeNs
      ) {
        throw new Error();
      }
      replaceRegistry(path, contents);
    });
  } finally {
    rmdirSync(lock);
  }
}

function updateFromRecord(registry, importPath, removePath) {
  if (importPath !== undefined && removePath !== undefined) throw new Error();
  const path = protectedPath(importPath ?? removePath);
  if (path === registry) throw new Error();
  const [entry, ...remaining] = readMachineEntries(path);
  if (entry === undefined || remaining.length !== 0) throw new Error();

  withRegistryUpdate(registry, (current, replace) => {
    if (importPath !== undefined) {
      replace(serializeMachineEntries([...current, entry]));
      return;
    }
    const next = current.filter(
      ({ id, client, digest }) =>
        id !== entry.id || client !== entry.client || digest !== entry.digest,
    );
    if (next.length === current.length) throw new Error();
    replace(serializeMachineEntries(next));
  });
}

function issue({ registry, record, id, client, output, format = "token" }) {
  if ((registry === undefined) === (record === undefined)) throw new Error();
  const destination = protectedPath(registry ?? record);
  const tokenPath = protectedPath(output);
  if (tokenPath === destination || !["token", "header"].includes(format)) {
    throw new Error();
  }
  const token = randomBytes(32).toString("base64url");
  const tokenContents =
    format === "header" ? `Authorization: Bearer ${token}\n` : `${token}\n`;
  const entry = { id, client, digest: digestMachineToken(token) };

  function publish(current, writeEntries) {
    const contents = serializeMachineEntries([...current, entry]);
    writeNewFile(tokenPath, tokenContents);
    try {
      writeEntries(contents);
    } catch (error) {
      unlinkSync(tokenPath);
      throw error;
    }
  }

  if (registry === undefined) {
    publish([], (contents) => writeNewFile(destination, contents));
  } else {
    withRegistryUpdate(destination, publish);
  }
}

try {
  const { values } = parseArgs({
    options: {
      registry: { type: "string" },
      record: { type: "string" },
      "import-record": { type: "string" },
      "remove-record": { type: "string" },
      id: { type: "string" },
      client: { type: "string" },
      output: { type: "string" },
      format: { type: "string" },
    },
  });
  const {
    registry,
    "import-record": importPath,
    "remove-record": removePath,
    ...issuance
  } = values;
  if (importPath !== undefined || removePath !== undefined) {
    if (Object.keys(issuance).length !== 0) throw new Error();
    updateFromRecord(protectedPath(registry), importPath, removePath);
  } else {
    issue({ registry, ...issuance });
  }
  process.stdout.write("SentryBox machine credentials updated.\n");
} catch {
  process.stderr.write("Could not update SentryBox machine credentials.\n");
  process.exitCode = 1;
}
