import { createHash } from "node:crypto";
import { lstatSync, mkdtempSync, rmSync, symlinkSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import Database from "better-sqlite3";
import { afterEach, expect, it, vi } from "vitest";
import { clearSessionDatabase, openSessions } from "./sessions.js";

const HOUR = 3_600_000;
const DAY = 24 * HOUR;
const ISSUER = "https://issuer.example";
const SUBJECT = "operator";
const OPERATOR = { kind: "human", issuer: ISSUER, sub: SUBJECT };
const paths: string[] = [];
const cleanups: (() => void)[] = [];

function sessionPath(): string {
  const directory = mkdtempSync(join(tmpdir(), "sentrybox-sessions-"));
  paths.push(directory);
  return join(directory, "sessions.sqlite");
}

function setup(path = ":memory:") {
  let timestamp = 0;
  const clock = {
    now: () => timestamp,
    advance: (ms: number) => {
      timestamp += ms;
    },
  };
  const store = openSessions(path, clock.now);
  cleanups.push(store.close);
  return { clock, store };
}

function sessionCount(path: string): number {
  const inspection = new Database(path, { readonly: true });
  try {
    return (
      inspection
        .prepare<[], { count: number }>(
          "SELECT count(*) AS count FROM operator_sessions",
        )
        .get()?.count ?? -1
    );
  } finally {
    inspection.close();
  }
}

afterEach(() => {
  for (const close of cleanups.splice(0)) close();
  for (const path of paths.splice(0))
    rmSync(path, { recursive: true, force: true });
  vi.useRealTimers();
});

it("expires after seven idle days despite polling", () => {
  const { clock, store } = setup();
  const id = store.issue(ISSUER, SUBJECT);
  for (let day = 0; day < 6; day += 1) {
    clock.advance(DAY);
    expect(store.read(id)).toEqual(OPERATOR);
  }
  clock.advance(DAY - 1);
  expect(store.read(id)).toEqual(OPERATOR);
  clock.advance(1);
  expect(store.read(id)).toBeNull();
  store.touch(id);
  expect(store.read(id)).toBeNull();
});

it("extends idle time via activity and expires after thirty days regardless", () => {
  const { clock, store } = setup();
  const id = store.issue(ISSUER, SUBJECT);
  for (let day = 6; day < 30; day += 6) {
    clock.advance(6 * DAY);
    store.touch(id);
    expect(store.read(id)).toEqual(OPERATOR);
  }
  clock.advance(6 * DAY - 1);
  expect(store.read(id)).toEqual(OPERATOR);
  store.touch(id);
  clock.advance(1);
  expect(store.read(id)).toBeNull();
  store.touch(id);
  expect(store.read(id)).toBeNull();
});

it("revokes only the target session for single-device logout", () => {
  const { store } = setup();
  const first = store.issue(ISSUER, SUBJECT);
  const second = store.issue(ISSUER, SUBJECT);
  store.revoke(first);
  expect(store.read(first)).toBeNull();
  expect(store.read(second)).toEqual(OPERATOR);
});

it("revokes all devices for the same issuer and subject", () => {
  const { store } = setup();
  const first = store.issue(ISSUER, SUBJECT);
  const second = store.issue(ISSUER, SUBJECT);
  const otherSubject = store.issue(ISSUER, "another-operator");
  const otherIssuer = store.issue("https://other.example", SUBJECT);
  store.revokeSubject(first);
  expect(store.read(first)).toBeNull();
  expect(store.read(second)).toBeNull();
  expect(store.read(otherSubject)?.sub).toBe("another-operator");
  expect(store.read(otherIssuer)?.issuer).toBe("https://other.example");
});

it("requires a live session for subject revocation", () => {
  const { clock, store } = setup();
  const expired = store.issue(ISSUER, SUBJECT);
  clock.advance(DAY);
  const active = store.issue(ISSUER, SUBJECT);
  clock.advance(6 * DAY);
  store.revokeSubject(expired);
  store.revokeSubject("unknown");
  expect(store.read(active)).toEqual(OPERATOR);
});

it("persists only digests, subjects, issuers and timestamps in a protected database", () => {
  const path = sessionPath();
  const { clock, store } = setup(path);
  const id = store.issue(ISSUER, SUBJECT);
  const second = store.issue(ISSUER, SUBJECT);
  expect(second).not.toBe(id);
  expect(Buffer.from(id, "base64url")).toHaveLength(32);
  clock.advance(DAY);
  store.touch(id);
  for (const file of [path, `${path}-wal`, `${path}-shm`]) {
    expect(lstatSync(file).mode & 0o077).toBe(0);
  }

  const inspection = new Database(path, { readonly: true });
  try {
    const digest = createHash("sha256").update(id).digest();
    const record = inspection
      .prepare("SELECT * FROM operator_sessions WHERE digest = ?")
      .get(digest);
    expect(record).toEqual({
      digest,
      issuer: ISSUER,
      sub: SUBJECT,
      created_at: 0,
      last_active_at: DAY,
    });
  } finally {
    inspection.close();
  }

  store.close();
  const reopened = openSessions(path, clock.now);
  cleanups.push(reopened.close);
  expect(reopened.read(id)).toEqual(OPERATOR);
  expect(reopened.read(second)).toEqual(OPERATOR);
});

it("purges expired sessions on startup and each hour", () => {
  vi.useFakeTimers();
  const path = sessionPath();
  const { clock, store } = setup(path);
  store.issue(ISSUER, SUBJECT);
  clock.advance(DAY);
  const next = store.issue(ISSUER, SUBJECT);
  expect(vi.getTimerCount()).toBe(1);
  store.close();
  expect(vi.getTimerCount()).toBe(0);
  clock.advance(6 * DAY);

  const reopened = openSessions(path, clock.now);
  cleanups.push(reopened.close);
  expect(reopened.read(next)).toEqual(OPERATOR);
  expect(sessionCount(path)).toBe(1);

  clock.advance(DAY);
  vi.advanceTimersByTime(HOUR - 1);
  expect(sessionCount(path)).toBe(1);
  vi.advanceTimersByTime(1);
  expect(sessionCount(path)).toBe(0);
});

it("clears existing sessions from a second connection without restarting the live store", () => {
  const path = sessionPath();
  const { store } = setup(path);
  const first = store.issue(ISSUER, SUBJECT);
  const second = store.issue("https://other.example", SUBJECT);
  clearSessionDatabase(path);
  expect(store.read(first)).toBeNull();
  expect(store.read(second)).toBeNull();
  expect(sessionCount(path)).toBe(0);
  expect(store.read(store.issue(ISSUER, SUBJECT))).toEqual(OPERATOR);
  store.clear();
  expect(sessionCount(path)).toBe(0);
});

it("refuses an absent or symbolic-link database during emergency revocation", () => {
  const path = sessionPath();
  expect(() => clearSessionDatabase(path)).toThrow("protected");
  const actual = sessionPath();
  const { store } = setup(actual);
  const id = store.issue(ISSUER, SUBJECT);
  symlinkSync(actual, path);
  expect(() => clearSessionDatabase(path)).toThrow("protected");
  expect(() => setup(path)).toThrow("protected");
  expect(store.read(id)).toEqual(OPERATOR);
});
