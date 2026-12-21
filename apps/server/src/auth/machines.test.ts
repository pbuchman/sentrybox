import { createHash, randomBytes } from "node:crypto";
import {
  chmodSync,
  mkdirSync,
  mkdtempSync,
  realpathSync,
  renameSync,
  rmSync,
  symlinkSync,
  unlinkSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { openRegistry } from "./machines.js";

const oldMac = randomBytes(32).toString("base64url");
const newMac = randomBytes(32).toString("base64url");
const home = randomBytes(32).toString("base64url");

function entry(id: string, token: string, client = "skill"): object {
  return {
    id,
    client,
    digest: createHash("sha256").update(token).digest("hex"),
  };
}

describe("machine registry", () => {
  let directory: string;
  let path: string;

  beforeEach(() => {
    directory = mkdtempSync(
      join(realpathSync(tmpdir()), "sentrybox-machines-"),
    );
    path = join(directory, "machines.json");
  });

  afterEach(() => {
    chmodSync(directory, 0o700);
    rmSync(directory, { recursive: true, force: true });
  });

  function replace(entries: unknown): void {
    const staged = join(directory, "staged.json");
    writeFileSync(staged, JSON.stringify(entries), { mode: 0o600 });
    renameSync(staged, path);
  }

  it("revokes only the retired digest", () => {
    const currentEntries = [entry("mac", oldMac), entry("home", home)];
    replace(currentEntries);
    const registry = openRegistry(path);
    expect(registry.verify(oldMac)).toEqual({
      kind: "machine",
      id: "mac",
      client: "skill",
    });
    expect(registry.verify(newMac)).toBeNull();

    replace([...currentEntries, entry("mac", newMac)]);
    expect([oldMac, newMac, home].map((t) => !!registry.verify(t))).toEqual([
      true,
      true,
      true,
    ]);

    replace([entry("mac", newMac), entry("home", home)]);
    expect([oldMac, newMac, home].map((t) => !!registry.verify(t))).toEqual([
      false,
      true,
      true,
    ]);
  });

  it("rejects malformed entries and duplicate digests without revealing content", () => {
    const good = entry("mac", oldMac);
    for (const invalid of [
      { entries: [good] },
      [null],
      [entry("mac", oldMac, "operator")],
      [entry("mac", oldMac), entry("home", oldMac)],
      [entry("mac", oldMac), entry("mac", home, "monitor")],
      [{ ...good, digest: oldMac }],
      [{ ...good, token: oldMac }],
      [entry("mac\n", oldMac)],
    ]) {
      replace(invalid);
      expect(() => openRegistry(path)).toThrow(/^Invalid machine registry\.$/u);
    }
  });

  it("fails closed after replacement with invalid content and recovers when fixed", () => {
    replace([entry("home", home)]);
    const registry = openRegistry(path);
    replace([entry("home", home), entry("mac", home)]);
    expect(registry.verify(home)).toBeNull();
    expect(() => registry.reload()).toThrow(/^Invalid machine registry\.$/u);

    replace([entry("home", home)]);
    expect(registry.verify(home)?.id).toBe("home");
    unlinkSync(path);
    expect(registry.verify(home)).toBeNull();
  });

  it("rejects file and parent symlinks and broad permissions", () => {
    const target = join(directory, "target.json");
    writeFileSync(target, JSON.stringify([entry("home", home)]), {
      mode: 0o600,
    });
    symlinkSync(target, path);
    expect(() => openRegistry(path)).toThrow(/^Invalid machine registry\.$/u);

    replace([entry("home", home)]);
    const registry = openRegistry(path);
    const parentLink = join(directory, "link");
    symlinkSync(directory, parentLink);
    expect(() => openRegistry(join(parentLink, "machines.json"))).toThrow(
      /^Invalid machine registry\.$/u,
    );
    chmodSync(path, 0o640);
    expect(registry.verify(home)).toBeNull();
    chmodSync(path, 0o600);
    chmodSync(directory, 0o750);
    expect(registry.verify(home)).toBeNull();
  });

  it("rejects malformed and unknown tokens", () => {
    replace([entry("home", home)]);
    const registry = openRegistry(path);
    for (const token of ["", oldMac, `${home}=`, `${home}\n`]) {
      expect(registry.verify(token)).toBeNull();
    }
  });

  it("rejects a grandparent symlink before opening and on refresh", () => {
    const ancestor = join(directory, "ancestor");
    const protectedDirectory = join(ancestor, "protected");
    const registryPath = join(protectedDirectory, "machines.json");
    mkdirSync(ancestor);
    mkdirSync(protectedDirectory, { mode: 0o700 });
    writeFileSync(registryPath, JSON.stringify([entry("home", home)]), {
      mode: 0o600,
    });
    const registry = openRegistry(registryPath);
    expect(registry.verify(home)?.id).toBe("home");

    const renamed = join(directory, "renamed");
    renameSync(ancestor, renamed);
    symlinkSync(renamed, ancestor);

    expect(() => openRegistry(registryPath)).toThrow(
      /^Invalid machine registry\.$/u,
    );
    expect(registry.verify(home)).toBeNull();
  });
});
