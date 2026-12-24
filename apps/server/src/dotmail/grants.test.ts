import {
  chmodSync,
  linkSync,
  mkdtempSync,
  readFileSync,
  realpathSync,
  renameSync,
  rmSync,
  statSync,
  symlinkSync,
  unlinkSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, expect, it } from "vitest";
import { openSessions, type Sessions } from "../auth/sessions.js";
import { configureDotmail } from "./configure.js";
import { createDotStore, createGrantStore } from "./grants.js";

const sender = "owner@workspace.invalid",
  recipient = "synthetic@dotmail.com";
const viewer = { email: sender, name: "Synthetic", picture: null };
const issuer = "https://accounts.google.com";
const input = JSON.stringify({ sender, recipient });
const now = Date.parse("2026-01-01T00:00:00Z");
let root: string, sessions: Sessions;
const config = () => ({
  mode: "google" as const,
  domain: "workspace.invalid",
  clientId: "test.apps.googleusercontent.com",
  clientSecret: "fictional",
  sessionPath: join(root, "sessions.sqlite"),
  registryPath: join(root, "registry"),
});
const configure = (raw = input, at = now) =>
  configureDotmail(config(), raw, at);
beforeEach(() => {
  root = mkdtempSync(join(realpathSync(tmpdir()), "dotmail-"));
  sessions = openSessions(config().sessionPath, () => now);
});
afterEach(() => {
  sessions.close();
  rmSync(root, { recursive: true });
});

it("provisions only one exact, active verified Workspace subject", () => {
  const store = createGrantStore(config());
  expect(store.current()).toBeNull();
  sessions.issue(issuer, "other", {
    ...viewer,
    email: "unrelated@workspace.invalid",
  });
  sessions.issue("other", "not-google", viewer);
  expect(() => configure()).toThrow();
  const id = sessions.issue(issuer, "owner", viewer);
  expect(() => configure(input, now + 7 * 86400000)).toThrow();
  const extra = sessions.issue(issuer, "duplicate", viewer);
  expect(() => configure()).toThrow();
  sessions.revoke(extra);
  sessions.issueMobile(issuer, "owner", viewer);
  for (const raw of [
    { sender, recipient, cc: recipient },
    { sender, recipient: "other@untrusted.invalid" },
    { sender, recipient: recipient + ", duplicate@dotmail.com" },
    { sender, recipient: recipient + "\r\nBcc: other@dotmail.com" },
    { sender: "owner@other.invalid", recipient },
  ])
    expect(() => configure(JSON.stringify(raw))).toThrow();
  expect(() =>
    configure(input.replace("{", '{"recipient":"duplicated@dotmail.com",')),
  ).toThrow();
  configure();
  const first = store.current()!;
  expect(first).toMatchObject({
    issuer,
    sub: "owner",
    sender,
    recipient,
    mode: "off",
    notifyByDefault: false,
    grant: null,
  });
  expect(first.ownerKey).toMatch(/^[a-zA-Z0-9_-]{43}$/);
  configure();
  expect(store.current()).toEqual(first);
  expect(() =>
    configure(JSON.stringify({ sender, recipient: "another@dotmail.com" })),
  ).toThrow();
  sessions.revoke(id);
  sessions.clear();
  sessions.issue(issuer, "different", viewer);
  expect(() => configure()).toThrow();
  expect(store.current()).toEqual(first);
});

it("keeps encrypted state and an atomic spent-attempt guard across restarts", () => {
  sessions.issue(issuer, "owner", viewer);
  configure();
  const store = createGrantStore(config());
  const first = store.current()!;
  const connected = store.change(first, (b) => {
    b.grant = "fictional-refresh";
    b.mode = "active";
    b.bindingVersion++;
  })!;
  expect(
    store.change(first, (b) => {
      b.grant = null;
    }),
  ).toBeNull();
  const next = createGrantStore(config());
  expect(next.current()).toEqual(connected);
  const attempt = {
    deliveryId: "9824a6bc-a8dc-4d06-b0a2-bc7695d5303f",
    attempt: 1,
  };
  expect(store.spend(connected, attempt)).toBe("ok");
  expect(next.spend(connected, attempt)).toBe("spent");
  expect(next.spend(connected, { ...attempt, attempt: 2 })).toBe("ok");
  for (const file of ["dotmail.sqlite", "dotmail.key"]) {
    const path = join(root, file);
    expect(statSync(path).mode & 0o7777).toBe(0o600);
    const bytes = readFileSync(path);
    for (const text of ["fictional-refresh", sender, recipient])
      expect(bytes.includes(text)).toBe(false);
    unlinkSync(path);
  }
  expect(store.current()).toBeNull();
  configure();
  expect(store.current()!.ownerKey).not.toBe(first.ownerKey);
  expect(store.spend(connected, attempt)).toBe("changed");
});

it("fails closed on broken protections, tampering and missing files without reinitializing", () => {
  sessions.issue(issuer, "owner", viewer);
  configure();
  const store = createGrantStore(config());
  for (const name of ["dotmail.key", "dotmail.sqlite"]) {
    const path = join(root, name);
    chmodSync(path, 0o644);
    expect(store.current()).toBeNull();
    expect(() => configure()).toThrow();
    chmodSync(path, 0o600);
    renameSync(path, path + ".real");
    expect(() => configure()).toThrow();
    symlinkSync(path + ".real", path);
    expect(store.current()).toBeNull();
    unlinkSync(path);
    linkSync(path + ".real", path);
    expect(store.current()).toBeNull();
    unlinkSync(path + ".real");
  }
  chmodSync(root, 0o755);
  expect(store.current()).toBeNull();
  chmodSync(root, 0o700);
  expect(store.current()).not.toBeNull();
  writeFileSync(join(root, "dotmail.key"), Buffer.alloc(32));
  expect(store.current()).toBeNull();
  expect(() => configure()).toThrow();
});

it("retains a single grant identity across preferences and creates a fresh one on reconnect", () => {
  sessions.issue(issuer, "owner", viewer);
  configure();
  const store = createGrantStore(config());
  const connect = () =>
    store.change(store.current()!, (b) => {
      b.grant = "same-provider-token";
      b.mode = "test";
      b.bindingVersion++;
    })!;
  const first = connect();
  expect(first.grantId).toMatch(/^[a-z0-9-]{36}$/);
  const updated = store.change(first, (b) => {
    b.mode = "active";
    b.bindingVersion++;
  })!;
  expect(updated.grantId).toBe(first.grantId);
  expect(store.invalidate(first, "grant_lost")).toBe("invalidated");
  expect(createGrantStore(config()).current()).toMatchObject({
    grant: null,
    grantId: null,
    mode: "off",
    reason: "grant_lost",
    bindingVersion: updated.bindingVersion + 1,
  });
  const replacement = connect();
  expect(replacement.grantId).not.toBe(first.grantId);
  expect(store.invalidate(first, "access_denied")).toBe("replaced");
  expect(store.current()).toEqual(replacement);
});

it("reads only the active reference for a notice without reconciling a pending revocation", () => {
  sessions.issue(issuer, "owner", viewer);
  configure();
  const store = createGrantStore(config());
  expect(store.noticeBinding()).toBeNull();
  const connected = store.change(store.current()!, (b) => {
    b.grant = "fictional-refresh";
    b.mode = "active";
    b.bindingVersion++;
  })!;
  expect(store.noticeBinding()).toEqual({
    ownerKey: connected.ownerKey,
    bindingVersion: connected.bindingVersion,
  });
  const file = join(root, "dotmail.sqlite");
  const before = readFileSync(file);
  chmodSync(file, 0o644);
  expect(store.invalidate(connected, "grant_lost")).toBe("unavailable");
  chmodSync(file, 0o600);
  expect(store.noticeBinding()).toBeNull();
  expect(readFileSync(file).equals(before)).toBe(true);
  expect(store.current()).toMatchObject({ grant: null, reason: "grant_lost" });
});

it("allows only the verified sender to initialize without a recipient", () => {
  const raw = JSON.stringify({ sender });
  expect(() => configure(raw)).toThrow();
  sessions.issue(issuer, "owner", viewer);
  expect(() =>
    configure(`{"sender":"another@workspace.invalid","sender":"${sender}"}`),
  ).toThrow();
  expect(() => configure(raw)).not.toThrow();
  configure(raw);
});

it.each(["test", "active"] as const)(
  "migrates %s once, preserving the grant but always starting off",
  (mode) => {
    sessions.issue(issuer, "owner", viewer);
    configure();
    const old = createGrantStore(config());
    const original = old.change(old.current()!, (b) => {
      b.mode = mode;
      b.grant = "fictional-refresh";
      b.notifyByDefault = true;
      b.lastTest = {
        code: "SB-TEST-11223344",
        at: new Date(now).toISOString(),
        status: "accepted",
      };
    })!;
    expect(old.current()).toEqual(original);

    const migrated = createDotStore(config()).current()!;
    expect(migrated).toMatchObject({
      sender,
      recipient,
      issuer,
      sub: "owner",
      ownerKey: original.ownerKey,
      grant: "fictional-refresh",
      grantId: original.grantId,
      enabled: false,
      bindingVersion: original.bindingVersion + 1,
    });
    for (const key of ["mode", "notifyByDefault", "lastTest"])
      expect(migrated).not.toHaveProperty(key);
    expect(old.current()).toBeNull();
    expect(createDotStore(config()).current()).toEqual(migrated);
    const bytes = readFileSync(join(root, "dotmail.sqlite"));
    for (const text of ["fictional-refresh", sender, recipient])
      expect(bytes.includes(text)).toBe(false);
  },
);
