import { openMobilePush, type MobilePush } from "../push/subscriptions.js";
import { createHash, createHmac, randomBytes } from "node:crypto";
import { closeSync, lstatSync, openSync } from "node:fs";
import { dirname } from "node:path";
import Database from "better-sqlite3";
import type { AccountPrefs } from "./operator-preferences.js";
import {
  createOperatorLibrary,
  type OperatorLibrary,
} from "./operator-library.js";

export interface Human {
  readonly kind: "human";
  readonly issuer: string;
  readonly sub: string;
}

export interface Viewer {
  readonly email: string;
  readonly name: string | null;
  readonly picture: string | null;
}

export interface MobileProfile {
  readonly accountKey: string;
  readonly expiresAt: string;
  readonly email: string;
}

type SessionType = "browser" | "mobile";

export interface Sessions {
  readonly library: OperatorLibrary;
  readonly push: MobilePush;
  issue(
    issuer: string,
    sub: string,
    viewer?: Viewer,
    previousId?: string,
  ): string;
  read(id: string, type?: SessionType): Human | null;
  issueMobile(issuer: string, sub: string, viewer: Viewer): string;
  mobileProfile(id: string): MobileProfile | null;
  accountKey(human: Human): string;
  replacesView(id: string, view: string): boolean;
  viewer(id: string, type?: SessionType): Viewer | null;
  browserReady(id: string): boolean;
  confirmBrowserReady(id: string): boolean;
  preferences(id: string): AccountPrefs | null;
  savePreferences(id: string, patch: Partial<AccountPrefs>): boolean;
  touch(id: string, type?: SessionType): void;
  revoke(id: string, type?: SessionType): void;
  revokeSubject(id: string, type?: SessionType): void;
  clear(): void;
  close(): void;
}

const HOUR_MS = 60 * 60_000;
const IDLE_MS = 7 * 24 * HOUR_MS;
const ABSOLUTE_MS = 30 * 24 * HOUR_MS;
const ACTIVE_SESSION =
  "created_at > @absoluteCutoff AND last_active_at > @idleCutoff";
const CLEAR_SESSIONS = "DELETE FROM operator_sessions";

// A document can check continuity across server restarts without learning
// the cookie or sending a CSRF token on reads. This value never grants access.
export function sessionView(id: string): string {
  return createHmac("sha256", id)
    .update("sentrybox:document")
    .digest("base64url");
}

type SessionQuery = {
  digest: Buffer;
  absoluteCutoff: number;
  idleCutoff: number;
};

export function openSessions(path: string, now: () => number): Sessions {
  const database =
    path === ":memory:"
      ? new Database(path)
      : openProtectedSessionDatabase(path, true);
  try {
    // The host-side revocation command can write while the runtime is open.
    database.pragma("journal_mode = WAL");
    database.pragma("synchronous = FULL");
    database.pragma("foreign_keys = ON");
    database.exec(`
      CREATE TABLE IF NOT EXISTS operator_sessions (
        digest BLOB NOT NULL PRIMARY KEY,
        issuer TEXT NOT NULL,
        sub TEXT NOT NULL,
        created_at INTEGER NOT NULL,
        last_active_at INTEGER NOT NULL
      ) WITHOUT ROWID, STRICT;
      CREATE INDEX IF NOT EXISTS operator_sessions_subject
        ON operator_sessions (issuer, sub);
      CREATE TABLE IF NOT EXISTS operator_session_viewers (
        digest BLOB NOT NULL PRIMARY KEY REFERENCES operator_sessions(digest) ON DELETE CASCADE,
        email TEXT NOT NULL,
        name TEXT,
        picture TEXT
      ) WITHOUT ROWID, STRICT;
      CREATE TABLE IF NOT EXISTS operator_session_browser_ready (
        digest BLOB NOT NULL PRIMARY KEY REFERENCES operator_sessions(digest) ON DELETE CASCADE
      ) WITHOUT ROWID, STRICT;
      CREATE TABLE IF NOT EXISTS operator_session_predecessors (
        digest BLOB NOT NULL PRIMARY KEY REFERENCES operator_session_browser_ready(digest) ON DELETE CASCADE,
        previous BLOB NOT NULL REFERENCES operator_session_browser_ready(digest) ON DELETE CASCADE,
        view_digest BLOB NOT NULL
      ) WITHOUT ROWID, STRICT;
      CREATE INDEX IF NOT EXISTS operator_session_predecessors_previous
        ON operator_session_predecessors (previous);
      CREATE TABLE IF NOT EXISTS operator_account_keys (
        issuer TEXT NOT NULL,
        sub TEXT NOT NULL,
        account_key TEXT NOT NULL UNIQUE,
        PRIMARY KEY (issuer, sub)
      ) WITHOUT ROWID, STRICT;
      CREATE TABLE IF NOT EXISTS operator_preferences (
        issuer TEXT NOT NULL,
        sub TEXT NOT NULL,
        theme TEXT NOT NULL CHECK (theme IN ('system', 'dark', 'light')),
        expanded INTEGER NOT NULL CHECK (expanded IN (0, 1)),
        last_scope TEXT,
        PRIMARY KEY (issuer, sub)
      ) WITHOUT ROWID, STRICT;
    `);

    const issue = database.prepare<[Buffer, string, string, number, number]>(`
      INSERT INTO operator_sessions (digest, issuer, sub, created_at, last_active_at)
      VALUES (?, ?, ?, ?, ?)
    `);
    const saveViewer = database.prepare<
      [Buffer, string, string | null, string | null]
    >(`
      INSERT INTO operator_session_viewers (digest, email, name, picture) VALUES (?, ?, ?, ?)
    `);
    const rememberPredecessor = database.prepare<[Buffer, Buffer, Buffer]>(`
      INSERT INTO operator_session_predecessors (digest, previous, view_digest) VALUES (?, ?, ?)
    `);
    const replacesView = database.prepare<
      SessionQuery & { viewDigest: Buffer }
    >(`
      SELECT 1 FROM operator_session_predecessors p
      JOIN operator_sessions s ON s.digest = p.previous
      WHERE p.digest = @digest AND p.view_digest = @viewDigest AND ${ACTIVE_SESSION}
    `);
    const createSession = database.transaction(
      (
        issuer: string,
        sub: string,
        viewer?: Viewer,
        previousId?: string,
        type: SessionType = "browser",
      ) => {
        const id = randomBytes(32).toString("base64url");
        const digest = digestSessionId(id, type);
        const timestamp = now();
        issue.run(digest, issuer, sub, timestamp, timestamp);
        if (viewer)
          saveViewer.run(digest, viewer.email, viewer.name, viewer.picture);
        // Rotate the cookie unconditionally. Only a live, confirmed browser
        // for the same verified identity can pass on its cleanup status.
        if (type === "browser" && previousId) {
          const previous = sessionQuery(previousId, timestamp);
          const human = read.get(previous);
          if (
            human?.issuer === issuer &&
            human.sub === sub &&
            browserReady.get(previous)
          ) {
            confirmBrowserReady.run(sessionQuery(id, timestamp));
            rememberPredecessor.run(
              digest,
              previous.digest,
              createHash("sha256").update(sessionView(previousId)).digest(),
            );
          }
        }
        return id;
      },
    );
    const read = database.prepare<SessionQuery, Pick<Human, "issuer" | "sub">>(`
      SELECT issuer, sub FROM operator_sessions WHERE digest = @digest AND ${ACTIVE_SESSION}
    `);
    const lookupAccountKey = database.prepare<
      [string, string],
      { accountKey: string }
    >(
      "SELECT account_key AS accountKey FROM operator_account_keys WHERE issuer = ? AND sub = ?",
    );
    const insertAccountKey = database.prepare<[string, string, string]>(
      "INSERT INTO operator_account_keys(issuer,sub,account_key) VALUES (?,?,?) ON CONFLICT(issuer,sub) DO NOTHING",
    );
    function accountKey({ issuer, sub }: Human): string {
      const known = lookupAccountKey.get(issuer, sub);
      if (known) return known.accountKey;
      insertAccountKey.run(issuer, sub, randomBytes(32).toString("base64url"));
      return lookupAccountKey.get(issuer, sub)!.accountKey;
    }
    const mobileExpiry = database.prepare<
      SessionQuery,
      { created: number; active: number }
    >(`
      SELECT created_at AS created, last_active_at AS active
      FROM operator_sessions
      WHERE digest = @digest AND ${ACTIVE_SESSION}
    `);
    const readViewer = database.prepare<SessionQuery, Viewer>(`
      SELECT email, name, picture FROM operator_sessions JOIN operator_session_viewers USING (digest)
      WHERE digest = @digest AND ${ACTIVE_SESSION}
    `);
    // Missing rows, including sessions created before this table existed,
    // require cleanup. A GET can be interrupted before its body is processed.
    const browserReady = database.prepare<SessionQuery>(`
      SELECT 1 FROM operator_sessions JOIN operator_session_browser_ready USING (digest)
      WHERE digest = @digest AND ${ACTIVE_SESSION}
    `);
    const confirmBrowserReady = database.prepare<SessionQuery>(`
      INSERT OR IGNORE INTO operator_session_browser_ready (digest)
      SELECT digest FROM operator_sessions WHERE digest = @digest AND ${ACTIVE_SESSION}
    `);
    const preferences = database.prepare<
      SessionQuery,
      Omit<AccountPrefs, "expanded"> & { expanded: number }
    >(`
      SELECT theme, expanded, last_scope AS lastScope
      FROM operator_sessions JOIN operator_preferences USING (issuer, sub)
      WHERE digest = @digest AND ${ACTIVE_SESSION}
    `);
    // Recheck the live session in the same statement as the write. Independent
    // tabs may have read different snapshots, so update only the submitted fields.
    const savePreferences = database.prepare<
      SessionQuery & {
        theme: string | null;
        expanded: number | null;
        hasScope: number;
        lastScope: string | null;
      }
    >(`
      INSERT INTO operator_preferences (issuer, sub, theme, expanded, last_scope)
      SELECT issuer, sub, COALESCE(@theme, 'system'), COALESCE(@expanded, 1), @lastScope
      FROM operator_sessions WHERE digest = @digest AND ${ACTIVE_SESSION}
      ON CONFLICT (issuer, sub) DO UPDATE SET
        theme = COALESCE(@theme, theme),
        expanded = COALESCE(@expanded, expanded),
        last_scope = CASE WHEN @hasScope THEN @lastScope ELSE last_scope END
    `);
    const touch = database.prepare<SessionQuery & { timestamp: number }>(`
      UPDATE operator_sessions SET last_active_at = MAX(last_active_at, @timestamp)
      WHERE digest = @digest AND ${ACTIVE_SESSION}
    `);
    const revoke = database.prepare<[Buffer]>(
      "DELETE FROM operator_sessions WHERE digest = ?",
    );
    const revokeSubject = database.prepare<SessionQuery>(`
      DELETE FROM operator_sessions WHERE (issuer, sub) = (
        SELECT issuer, sub FROM operator_sessions WHERE digest = @digest AND ${ACTIVE_SESSION}
      )
    `);
    const clear = database.prepare(CLEAR_SESSIONS);
    const purge = database.prepare<[number, number]>(
      "DELETE FROM operator_sessions WHERE created_at <= ? OR last_active_at <= ?",
    );

    const push = openMobilePush(database, (id) =>
      digestSessionId(id, "mobile"),
    );
    function purgeExpired(): void {
      const timestamp = now();
      purge.run(timestamp - ABSOLUTE_MS, timestamp - IDLE_MS);
      push.gc(timestamp);
    }

    purgeExpired();
    const timer = setInterval(() => {
      try {
        purgeExpired();
      } catch {
        process.stderr.write("Session cleanup failed and will retry.\n");
      }
    }, HOUR_MS).unref();

    return {
      library: createOperatorLibrary(database),
      push,
      issue: createSession,
      issueMobile: (issuer, sub, viewer) =>
        createSession(issuer, sub, viewer, undefined, "mobile"),
      accountKey,
      mobileProfile(id) {
        const query = sessionQuery(id, now(), "mobile");
        const expiry = mobileExpiry.get(query);
        const human = expiry && read.get(query);
        const viewer = expiry && readViewer.get(query);
        return expiry && human && viewer
          ? {
              accountKey: accountKey({ kind: "human", ...human }),
              email: viewer.email,
              expiresAt: new Date(
                Math.min(expiry.created + ABSOLUTE_MS, expiry.active + IDLE_MS),
              ).toISOString(),
            }
          : null;
      },
      read(id, type = "browser") {
        const session = read.get(sessionQuery(id, now(), type));
        return session === undefined ? null : { kind: "human", ...session };
      },
      replacesView(id, view) {
        const query = sessionQuery(id, now());
        return (
          browserReady.get(query) !== undefined &&
          replacesView.get({
            ...query,
            viewDigest: createHash("sha256").update(view).digest(),
          }) !== undefined
        );
      },
      viewer(id, type = "browser") {
        return readViewer.get(sessionQuery(id, now(), type)) ?? null;
      },
      browserReady(id) {
        return browserReady.get(sessionQuery(id, now())) !== undefined;
      },
      confirmBrowserReady(id) {
        const query = sessionQuery(id, now());
        return (
          confirmBrowserReady.run(query).changes === 1 ||
          browserReady.get(query) !== undefined
        );
      },
      preferences(id) {
        const row = preferences.get(sessionQuery(id, now()));
        return row ? { ...row, expanded: row.expanded === 1 } : null;
      },
      savePreferences(id, patch) {
        return (
          savePreferences.run({
            ...sessionQuery(id, now()),
            theme: patch.theme ?? null,
            expanded:
              patch.expanded === undefined ? null : Number(patch.expanded),
            hasScope: Number(patch.lastScope !== undefined),
            lastScope: patch.lastScope ?? null,
          }).changes === 1
        );
      },
      touch(id, type) {
        const timestamp = now();
        touch.run({ ...sessionQuery(id, timestamp, type), timestamp });
      },
      revoke(id, type) {
        revoke.run(digestSessionId(id, type));
      },
      revokeSubject(id, type) {
        revokeSubject.run(sessionQuery(id, now(), type));
      },
      clear() {
        clear.run();
      },
      close() {
        clearInterval(timer);
        if (database.open) database.close();
      },
    };
  } catch (error) {
    database.close();
    throw error;
  }
}

export function clearSessionDatabase(path: string): void {
  const database = openProtectedSessionDatabase(path, false);
  try {
    database.pragma("synchronous = FULL");
    database.pragma("foreign_keys = ON");
    database.prepare(CLEAR_SESSIONS).run();
  } finally {
    database.close();
  }
}

function sessionQuery(
  id: string,
  timestamp: number,
  type: SessionType = "browser",
): SessionQuery {
  return {
    digest: digestSessionId(id, type),
    absoluteCutoff: timestamp - ABSOLUTE_MS,
    idleCutoff: timestamp - IDLE_MS,
  };
}

function digestSessionId(id: string, type: SessionType = "browser"): Buffer {
  // Old server builds also hash browser cookies without the namespace, so a
  // native token cannot become a web cookie after a rollback.
  const hash = createHash("sha256");
  if (type === "mobile") hash.update("sentrybox:mobile-session\0");
  return hash.update(id).digest();
}

function openProtectedSessionDatabase(
  path: string,
  create: boolean,
): Database.Database {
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
    if (create) {
      try {
        closeSync(openSync(path, "wx", 0o600));
      } catch (error) {
        if (!(
          error instanceof Error &&
          "code" in error &&
          error.code === "EEXIST"
        ))
          throw error;
      }
    }
    const file = lstatSync(path);
    if (
      !file.isFile() ||
      file.uid !== owner ||
      file.nlink !== 1 ||
      (file.mode & 0o7777) !== 0o600
    ) {
      throw new Error();
    }
    return new Database(path, { fileMustExist: true });
  } catch {
    throw new Error("Session database requires a protected directory and file");
  }
}

// The local provisioning command must use the same verified login evidence
// and expiry rules as the HTTP guard. Multiple devices may share one subject.
export function activeGoogleOwner(
  path: string,
  email: string,
  now: number,
): Human {
  const database = openProtectedSessionDatabase(path, false);
  try {
    const rows = database
      .prepare<
        { email: string; absoluteCutoff: number; idleCutoff: number },
        { issuer: string; sub: string }
      >(
        `SELECT DISTINCT issuer, sub FROM operator_sessions
       JOIN operator_session_viewers USING (digest)
       WHERE issuer='https://accounts.google.com' AND email=@email AND ${ACTIVE_SESSION} LIMIT 2`,
      )
      .all({
        email,
        absoluteCutoff: now - ABSOLUTE_MS,
        idleCutoff: now - IDLE_MS,
      });
    if (rows.length !== 1 || !rows[0]?.sub.trim())
      throw new Error("One active verified Google identity required");
    return { kind: "human", ...rows[0] };
  } finally {
    database.close();
  }
}
