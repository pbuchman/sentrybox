import { createHash } from "node:crypto";
import {
  lstatSync,
  mkdtempSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import Database from "better-sqlite3";
import { afterEach, expect, it, vi } from "vitest";
import { clearSessionDatabase, openSessions, sessionView } from "./sessions.js";

const HOUR = 3_600_000;
const DAY = 24 * HOUR;
const ISSUER = "https://issuer.example";
const SUBJECT = "operator";
const OPERATOR = { kind: "human", issuer: ISSUER, sub: SUBJECT };
const VIEWER = { email: "alex@example.test", name: "Alex Doe", picture: null };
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

function sessionCount(
  path: string,
  table: "operator_sessions" | "operator_session_viewers" = "operator_sessions",
): number {
  const inspection = new Database(path, { readonly: true });
  try {
    return (
      inspection
        .prepare<[], { count: number }>(
          "SELECT count(*) AS count FROM " + table,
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

it("T03 · Dane konta i granica sesji — upgrades the previous schema twice and keeps profiles per session", () => {
  const path = sessionPath();
  writeFileSync(path, "", { mode: 0o600 });
  const legacy = new Database(path);
  const id = "legacy";
  try {
    legacy.exec(`CREATE TABLE operator_sessions (
      digest BLOB NOT NULL PRIMARY KEY, issuer TEXT NOT NULL, sub TEXT NOT NULL,
      created_at INTEGER NOT NULL, last_active_at INTEGER NOT NULL
    ) WITHOUT ROWID, STRICT`);
    legacy
      .prepare("INSERT INTO operator_sessions VALUES (?, ?, ?, 0, 0)")
      .run(createHash("sha256").update(id).digest(), ISSUER, SUBJECT);
  } finally {
    legacy.close();
  }
  const { store } = setup(path);
  expect(store.read(id)).toEqual(OPERATOR);
  expect(store.viewer(id)).toBeNull();
  const a = store.issue(ISSUER, SUBJECT, VIEWER);
  const b = store.issue(ISSUER, SUBJECT, VIEWER);
  const other = {
    email: "other@example.test",
    name: null,
    picture: "https://lh3.googleusercontent.com/a/other",
  };
  const c = store.issue(ISSUER, "other", other);
  store.close();
  const { store: reopened } = setup(path);
  expect(reopened.viewer(id)).toBeNull();
  expect(reopened.read(a)).toEqual(OPERATOR);
  expect(reopened.viewer(a)).toEqual(VIEWER);
  expect(reopened.viewer(c)).toEqual(other);
  reopened.revoke(a);
  expect(reopened.viewer(a)).toBeNull();
  expect(reopened.viewer(b)).toEqual(VIEWER);
  expect(sessionCount(path, "operator_session_viewers")).toBe(2);
  reopened.revokeSubject(b);
  expect(reopened.viewer(b)).toBeNull();
  expect(reopened.viewer(c)).toEqual(other);
  expect(sessionCount(path, "operator_session_viewers")).toBe(1);
  reopened.clear();
  expect(sessionCount(path, "operator_session_viewers")).toBe(0);
});

it("T02.1 retains a verified predecessor only while both sessions remain active", () => {
  const path = sessionPath();
  const { store, clock } = setup(path);
  const old = store.issue(ISSUER, SUBJECT);
  const view = sessionView(old);
  const unconfirmed = store.issue(ISSUER, SUBJECT, VIEWER, old);
  expect(store.browserReady(unconfirmed)).toBe(false);
  expect(store.replacesView(unconfirmed, view)).toBe(false);
  store.confirmBrowserReady(old);
  for (const [issuer, sub] of [
    ["different", SUBJECT],
    [ISSUER, "different"],
  ] as const) {
    const switched = store.issue(issuer, sub, VIEWER, old);
    expect(store.browserReady(switched)).toBe(false);
    expect(store.replacesView(switched, view)).toBe(false);
  }
  clock.advance(6 * DAY);
  const fresh = store.issue(ISSUER, SUBJECT, VIEWER, old);
  expect(store.browserReady(fresh)).toBe(true);
  expect(store.replacesView(fresh, view)).toBe(true);
  expect(store.replacesView(fresh, sessionView(unconfirmed))).toBe(false);
  store.close();
  const reopened = openSessions(path, clock.now);
  cleanups.push(reopened.close);
  expect(reopened.replacesView(fresh, view)).toBe(true);
  clock.advance(DAY);
  expect(reopened.read(old)).toBeNull();
  expect(reopened.read(fresh)).toEqual(OPERATOR);
  expect(reopened.replacesView(fresh, view)).toBe(false);
  const afterExpiry = reopened.issue(ISSUER, SUBJECT, VIEWER, old);
  expect(reopened.browserReady(afterExpiry)).toBe(false);
  expect(reopened.replacesView(afterExpiry, view)).toBe(false);
});

it("expires after seven idle days despite polling", () => {
  const { clock, store } = setup();
  const id = store.issue(ISSUER, SUBJECT, VIEWER);
  for (let day = 0; day < 6; day += 1) {
    clock.advance(DAY);
    expect(store.read(id)).toEqual(OPERATOR);
  }
  clock.advance(DAY - 1);
  expect(store.read(id)).toEqual(OPERATOR);
  expect(store.viewer(id)).toEqual(VIEWER);
  clock.advance(1);
  expect(store.viewer(id)).toBeNull();
  expect(store.read(id)).toBeNull();
  store.touch(id);
  expect(store.read(id)).toBeNull();
});

it("extends idle time via activity and expires after thirty days regardless", () => {
  const { clock, store } = setup();
  const id = store.issue(ISSUER, SUBJECT, VIEWER);
  for (let day = 6; day < 30; day += 6) {
    clock.advance(6 * DAY);
    store.touch(id);
    expect(store.read(id)).toEqual(OPERATOR);
  }
  clock.advance(6 * DAY - 1);
  expect(store.read(id)).toEqual(OPERATOR);
  expect(store.viewer(id)).toEqual(VIEWER);
  store.touch(id);
  clock.advance(1);
  expect(store.viewer(id)).toBeNull();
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

it("T03 · Dane konta i granica sesji — purges expired sessions and profiles on startup and each hour", () => {
  vi.useFakeTimers();
  const path = sessionPath();
  const { clock, store } = setup(path);
  store.issue(ISSUER, SUBJECT, VIEWER);
  clock.advance(DAY);
  const next = store.issue(ISSUER, SUBJECT, VIEWER);
  expect(vi.getTimerCount()).toBe(1);
  store.close();
  expect(vi.getTimerCount()).toBe(0);
  clock.advance(6 * DAY);

  const reopened = openSessions(path, clock.now);
  cleanups.push(reopened.close);
  expect(reopened.read(next)).toEqual(OPERATOR);
  expect(sessionCount(path)).toBe(1);
  expect(sessionCount(path, "operator_session_viewers")).toBe(1);

  clock.advance(DAY);
  vi.advanceTimersByTime(HOUR - 1);
  expect(sessionCount(path)).toBe(1);
  vi.advanceTimersByTime(1);
  expect(sessionCount(path)).toBe(0);
  expect(sessionCount(path, "operator_session_viewers")).toBe(0);
});

it("T03 · Dane konta i granica sesji — clears existing sessions and profiles from a second connection", () => {
  const path = sessionPath();
  const { store } = setup(path);
  const first = store.issue(ISSUER, SUBJECT, VIEWER);
  const second = store.issue("https://other.example", SUBJECT);
  expect(sessionCount(path, "operator_session_viewers")).toBe(1);
  clearSessionDatabase(path);
  expect(sessionCount(path, "operator_session_viewers")).toBe(0);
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
