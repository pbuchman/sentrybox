import {
  createCipheriv,
  createDecipheriv,
  randomBytes,
  randomInt,
  randomUUID,
} from "node:crypto";
import {
  closeSync,
  constants,
  fstatSync,
  lstatSync,
  openSync,
  readFileSync,
  realpathSync,
  writeFileSync,
} from "node:fs";
import { dirname, join } from "node:path";
import Database from "better-sqlite3";
import { z } from "zod";
import type { AuthConfig } from "../auth/config.js";
import type { Human } from "../auth/sessions.js";

export type GoogleConfig = Extract<AuthConfig, { mode: "google" }>;
export const addresses = z.strictObject({
  sender: z.email().max(254),
  recipient: z.email().max(254).endsWith("@dotmail.com"),
});
export const gmailId = z.string().regex(/^[A-Za-z0-9_-]{1,128}$/u);
export const modes = z.enum(["off", "test", "active"]);
const binding = addresses
  .extend({
    issuer: z.literal("https://accounts.google.com"),
    sub: z.string().min(1).max(255),
    ownerKey: z.string().regex(/^[A-Za-z0-9_-]{43}$/u),
    bindingVersion: z.int().positive(),
    mode: modes,
    notifyByDefault: z.boolean(),
    grantId: z.uuid().nullable(),
    grant: z.string().min(1).max(8192).nullable(),
    reason: z
      .enum([
        "authorization_denied",
        "grant_lost",
        "api_disabled",
        "access_denied",
        "unavailable",
      ])
      .nullable(),
    lastTest: z
      .strictObject({
        code: z.string().regex(/^SB-TEST-[A-Z0-9]{8}$/u),
        status: z.enum(["accepted", "rejected", "limited", "unknown"]),
        at: z.iso.datetime(),
        gmailId: gmailId.optional(),
      })
      .refine((t) => t.gmailId === undefined || t.status === "accepted")
      .nullable(),
  })
  .refine((b) => (b.grant === null) === (b.grantId === null))
  .refine((b) => b.grant !== null || b.mode === "off");

export type Binding = z.infer<typeof binding>;
export type BindingRef = Pick<Binding, "ownerKey" | "bindingVersion">;
export interface Attempt {
  deliveryId: string;
  attempt: number;
}
export function matches(b: Binding | null, ref: BindingRef): b is Binding {
  return (
    b !== null &&
    b.ownerKey === ref.ownerKey &&
    b.bindingVersion === ref.bindingVersion
  );
}
function protectedFile(path: string, optional = false) {
  const file = lstatSync(path, { throwIfNoEntry: false });
  if (!file && optional) return false;
  if (
    !file?.isFile() ||
    file.uid !== process.getuid?.() ||
    file.nlink !== 1 ||
    (file.mode & 0o7777) !== 0o600
  )
    throw new Error("Protected file required");
  return true;
}

function readKey(path: string) {
  const fd = openSync(
    path,
    constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK,
  );
  try {
    const file = fstatSync(fd);
    if (
      !file.isFile() ||
      file.uid !== process.getuid?.() ||
      file.nlink !== 1 ||
      (file.mode & 0o7777) !== 0o600 ||
      file.size !== 32
    )
      throw new Error("Invalid key");
    return readFileSync(fd);
  } finally {
    closeSync(fd);
  }
}

function seal(b: Binding, key: Buffer, aad: Buffer) {
  const iv = randomBytes(12);
  const cipher = createCipheriv("aes-256-gcm", key, iv);
  cipher.setAAD(aad);
  const data = cipher.update(JSON.stringify(binding.parse(b)), "utf8");
  return Buffer.concat([iv, data, cipher.final(), cipher.getAuthTag()]);
}

function unseal(data: Buffer, key: Buffer, aad: Buffer) {
  const cipher = createDecipheriv("aes-256-gcm", key, data.subarray(0, 12));
  cipher.setAAD(aad);
  cipher.setAuthTag(data.subarray(-16));
  const clear = Buffer.concat([
    cipher.update(data.subarray(12, -16)),
    cipher.final(),
  ]);
  return binding.parse(JSON.parse(clear.toString("utf8")));
}

type Revocation = "grant_lost" | "access_denied" | "api_disabled";
type GrantRef = Pick<Binding, "ownerKey" | "grantId">;
function clearGrant(b: Binding, reason: Revocation) {
  b.grant = null;
  b.grantId = null;
  b.mode = "off";
  b.notifyByDefault = false;
  b.reason = reason;
  b.bindingVersion++;
}

// A failed write cannot certify revocation. Hold the affected grant in
// this process until the next successful protected transaction reconciles
// it. Only opaque identities are retained, never a token or message.
const pending = new Map<string, Map<string, Revocation>>();
const grantKey = (ref: GrantRef) => ref.ownerKey + ":" + ref.grantId;

// Open on demand. A separately authorized local command can provision after
// startup. Missing, broken or replaced files must never reuse cached access.
function access<T>(
  config: GoogleConfig,
  action: (
    db: Database.Database,
    current: Binding,
    save: (next: Binding) => void,
  ) => T,
  { initial, readonly = false }: { initial?: Binding; readonly?: boolean } = {},
): T {
  const dir = dirname(config.sessionPath);
  const parent = lstatSync(dir);
  if (
    !parent.isDirectory() ||
    parent.uid !== process.getuid?.() ||
    (parent.mode & 0o7777) !== 0o700 ||
    realpathSync(dir) !== dir
  )
    throw new Error("Protected directory required");
  const path = join(dir, "dotmail.sqlite"),
    keyPath = join(dir, "dotmail.key");
  if (
    [config.registryPath, config.sessionPath].some(
      (p) => p === path || p === keyPath,
    )
  )
    throw new Error("Separate files required");
  const hasKey = protectedFile(keyPath, true),
    hasDb = protectedFile(path, true);
  const journal = protectedFile(path + "-journal", true);
  if (protectedFile(path + "-wal", true) || protectedFile(path + "-shm", true))
    throw new Error("Unexpected journal mode");
  if (!hasDb || !hasKey) {
    if (readonly || !initial || hasDb || hasKey || journal)
      throw new Error("Missing grant store");
    writeFileSync(keyPath, randomBytes(32), {
      flag: "wx",
      mode: 0o600,
      flush: true,
    });
    closeSync(openSync(path, "wx", 0o600));
  }
  protectedFile(path);
  const key = readKey(keyPath);
  const aad = Buffer.from(
    JSON.stringify(["sentrybox-dotmail-v1", config.clientId, config.domain]),
  );
  const db = new Database(path, {
    fileMustExist: true,
    timeout: 250,
    readonly,
  });
  try {
    db.pragma("trusted_schema = OFF");
    db.pragma("synchronous = FULL");
    db.pragma("secure_delete = ON");
    const save = (value: Binding) => {
      db.prepare("INSERT OR REPLACE INTO binding VALUES(1,?)").run(
        seal(value, key, aad),
      );
    };
    const transaction = db.transaction(() => {
      if (!hasDb && initial) {
        db.exec(`CREATE TABLE binding(id INTEGER PRIMARY KEY CHECK(id=1), data BLOB NOT NULL) STRICT;
          CREATE TABLE spent(version INTEGER NOT NULL,delivery TEXT NOT NULL,attempt INTEGER NOT NULL,
            PRIMARY KEY(version,delivery,attempt)) WITHOUT ROWID, STRICT;`);
        save(initial);
      }
      const data = db
        .prepare<[], { data: Buffer }>("SELECT data FROM binding WHERE id=1")
        .get()?.data;
      if (!data) throw new Error("Missing binding");
      const current = unseal(data, key, aad);
      const reason = pending.get(path)?.get(grantKey(current));
      if (reason) {
        if (readonly) throw new Error("Pending grant revocation");
        clearGrant(current, reason);
        save(current);
      }
      return action(db, current, save);
    });
    if (readonly) return transaction();
    const result = transaction.immediate();
    pending.delete(path);
    return result;
  } finally {
    db.close();
    key.fill(0);
  }
}

export function provision(
  config: GoogleConfig,
  owner: Human,
  input: z.infer<typeof addresses>,
) {
  const initial: Binding = {
    ...input,
    issuer: "https://accounts.google.com",
    sub: owner.sub,
    ownerKey: randomBytes(32).toString("base64url"),
    bindingVersion: randomInt(1, 2 ** 47),
    mode: "off",
    notifyByDefault: false,
    grantId: null,
    grant: null,
    reason: null,
    lastTest: null,
  };
  access(
    config,
    (_db, b) => {
      if (
        b.sender !== input.sender ||
        b.recipient !== input.recipient ||
        b.sub !== owner.sub ||
        b.issuer !== owner.issuer
      )
        throw new Error(
          "Changing the configured owner or mailbox requires offline rotation",
        );
    },
    { initial },
  );
}

export function createGrantStore(config: GoogleConfig) {
  return {
    noticeBinding(): BindingRef | null {
      try {
        return access(
          config,
          (_db, { mode, grant, ownerKey, bindingVersion }) =>
            mode === "active" && grant ? { ownerKey, bindingVersion } : null,
          { readonly: true },
        );
      } catch {
        return null;
      }
    },
    current(): Binding | null {
      try {
        return access(config, (_db, b) => b);
      } catch {
        return null;
      }
    },
    change(ref: BindingRef, mutate: (b: Binding) => void): Binding | null {
      try {
        return access(config, (_db, b, save) => {
          if (!matches(b, ref)) return null;
          const previous = b.grant;
          mutate(b);
          if (b.grant !== previous)
            b.grantId = b.grant === null ? null : randomUUID();
          save(b);
          return b;
        });
      } catch {
        return null;
      }
    },
    invalidate(
      ref: GrantRef,
      reason: Revocation,
    ): "invalidated" | "replaced" | "unavailable" {
      // A settings change advances bindingVersion but keeps this exact grant.
      // A later authorization has its own identity even if Google reuses a token.
      try {
        return access(config, (_db, b, save) => {
          if (
            !ref.grantId ||
            b.ownerKey !== ref.ownerKey ||
            b.grantId !== ref.grantId
          )
            return "replaced";
          clearGrant(b, reason);
          save(b);
          return "invalidated";
        });
      } catch {
        const path = join(dirname(config.sessionPath), "dotmail.sqlite");
        const failures = pending.get(path) ?? new Map<string, Revocation>();
        failures.set(grantKey(ref), reason);
        pending.set(path, failures);
        return "unavailable";
      }
    },
    spend(ref: BindingRef, attempt: Attempt): "ok" | "changed" | "spent" {
      try {
        return access(config, (db, b) => {
          if (
            !matches(b, ref) ||
            b.mode !== "active" ||
            !b.grant ||
            !z.uuid().safeParse(attempt.deliveryId).success ||
            !z.int().positive().safeParse(attempt.attempt).success
          )
            return "changed";
          return db
            .prepare("INSERT OR IGNORE INTO spent VALUES(?,?,?)")
            .run(b.bindingVersion, attempt.deliveryId, attempt.attempt)
            .changes === 1
            ? "ok"
            : "spent";
        });
      } catch {
        return "changed";
      }
    },
  };
}
