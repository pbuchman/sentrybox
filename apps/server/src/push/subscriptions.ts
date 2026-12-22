import { randomUUID } from "node:crypto";
import type Database from "better-sqlite3";
import type { Human } from "../auth/sessions.js";
import { PrivateApiError } from "../api/query.js";
import { deliveryAge, receiptAge, type AlertTransition } from "./queue.js";
export interface Pair {
  project: string;
  environment: string;
}
export interface Delivery {
  alertId: string;
  installationId: string;
  binding: string;
  lease: string;
  issuer: string;
  sub: string;
  project: string;
  environment: string;
  attempts: number;
  until: number;
  address: string;
}
export interface MobilePush {
  selected(owner: Human): Pair[];
  update(owner: Human, pairs: readonly Pair[], now: number): void;
  register(
    owner: Human,
    sessionId: string,
    id: string,
    address: string,
    now: number,
  ): { binding: string };
  remove(owner: Human, sessionId: string, id: string): void;
  entitled(owner: Human, alertId: string, now: number): boolean;
  cursor(): number;
  plan(transitions: readonly AlertTransition[], now: number): void;
  claim(now: number): Delivery | null;
  stillEligible(item: Delivery, now: number): boolean;
  dropAddress(item: Delivery): void;
  finish(item: Delivery, retryAt?: number): void;
  gc(now: number): void;
}
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/iu;
export const validInstallationId = (value: unknown): value is string =>
  typeof value === "string" && UUID.test(value);
const pairKey = ({ project, environment }: Pair) =>
  JSON.stringify([project, environment]);
const liveliness = "s.created_at > @absolute AND s.last_active_at > @idle";
const times = (at: number) => ({
  absolute: at - receiptAge,
  idle: at - 7 * deliveryAge,
});

export function openMobilePush(
  db: Database.Database,
  digestSession: (sessionId: string) => Buffer,
): MobilePush {
  db.exec(`
  CREATE TABLE IF NOT EXISTS mobile_subscriptions (issuer TEXT NOT NULL, sub TEXT NOT NULL,project TEXT NOT NULL,environment TEXT NOT NULL, since INTEGER NOT NULL,PRIMARY KEY(issuer,sub,project,environment)) WITHOUT ROWID, STRICT;
  CREATE TABLE IF NOT EXISTS mobile_installations (id TEXT PRIMARY KEY,issuer TEXT NOT NULL,sub TEXT NOT NULL,digest BLOB NOT NULL REFERENCES operator_sessions(digest) ON DELETE CASCADE,address TEXT NOT NULL UNIQUE,binding TEXT NOT NULL,registered INTEGER NOT NULL) WITHOUT ROWID, STRICT;
  CREATE INDEX IF NOT EXISTS mobile_installations_digest ON mobile_installations(digest);
  CREATE INDEX IF NOT EXISTS mobile_installations_owner ON mobile_installations(issuer,sub);
  CREATE TABLE IF NOT EXISTS mobile_deliveries (alert_id TEXT NOT NULL,installation_id TEXT NOT NULL,binding TEXT NOT NULL,issuer TEXT NOT NULL,sub TEXT NOT NULL,project TEXT NOT NULL,environment TEXT NOT NULL, event_at INTEGER NOT NULL,until INTEGER NOT NULL,due INTEGER NOT NULL,lease TEXT,lease_until INTEGER NOT NULL DEFAULT 0,attempts INTEGER NOT NULL DEFAULT 0,done INTEGER NOT NULL DEFAULT 0,PRIMARY KEY(alert_id,installation_id)) WITHOUT ROWID, STRICT;
  CREATE INDEX IF NOT EXISTS mobile_deliveries_due ON mobile_deliveries(done,due,lease_until);
  CREATE INDEX IF NOT EXISTS mobile_deliveries_expiry ON mobile_deliveries(until);
  CREATE TABLE IF NOT EXISTS mobile_alert_recipients (alert_id TEXT NOT NULL,issuer TEXT NOT NULL,sub TEXT NOT NULL,until INTEGER NOT NULL,PRIMARY KEY(alert_id,issuer,sub)) WITHOUT ROWID, STRICT;
  CREATE INDEX IF NOT EXISTS mobile_alert_recipients_expiry ON mobile_alert_recipients(until);
  CREATE TABLE IF NOT EXISTS mobile_scan_state (singleton INTEGER PRIMARY KEY CHECK(singleton=1), position INTEGER NOT NULL) STRICT;
  INSERT OR IGNORE INTO mobile_scan_state (singleton,position) VALUES (1,0);
  `);
  const select = db.prepare<[string, string], Pair>(
    "SELECT project,environment FROM mobile_subscriptions WHERE issuer=? AND sub=? ORDER BY project,environment",
  );
  const update = db.transaction(
    (owner: Human, pairs: readonly Pair[], now: number) => {
      const old = select.all(owner.issuer, owner.sub),
        remaining = new Set(pairs.map(pairKey));
      const remove = db.prepare(
        "DELETE FROM mobile_subscriptions WHERE issuer=? AND sub=? AND project=? AND environment=?",
      );
      const add = db.prepare(
        "INSERT OR IGNORE INTO mobile_subscriptions (issuer,sub,project,environment,since) VALUES (?,?,?,?,?)",
      );
      for (const pair of old)
        if (!remaining.has(pairKey(pair)))
          remove.run(owner.issuer, owner.sub, pair.project, pair.environment);
      for (const pair of pairs)
        add.run(owner.issuer, owner.sub, pair.project, pair.environment, now);
    },
  );
  const register = db.transaction(
    (
      owner: Human,
      sessionId: string,
      id: string,
      address: string,
      now: number,
    ) => {
      const digest = digestSession(sessionId);
      const live = db
        .prepare(
          `SELECT 1 FROM operator_sessions s WHERE digest=@digest AND issuer=@issuer AND sub=@sub AND ${liveliness}`,
        )
        .get({ ...times(now), digest, issuer: owner.issuer, sub: owner.sub });
      if (!live)
        throw new PrivateApiError(
          401,
          "unauthorized",
          "Authentication required",
        );
      const before = db
        .prepare<
          [string],
          {
            issuer: string;
            sub: string;
            digest: Buffer;
            address: string;
            binding: string;
            registered: number;
          }
        >(
          "SELECT issuer,sub,digest,address,binding,registered FROM mobile_installations WHERE id=?",
        )
        .get(id);
      const same =
        before?.digest.equals(digest) &&
        before.issuer === owner.issuer &&
        before.sub === owner.sub;
      if (
        before &&
        !same &&
        (before.issuer !== owner.issuer || before.sub !== owner.sub) &&
        before.address !== address
      ) {
        throw new PrivateApiError(
          409,
          "installation_conflict",
          "Installation cannot be registered",
        );
      }
      const count =
        db
          .prepare<[string, string, string], { n: number }>(
            "SELECT COUNT(*) AS n FROM mobile_installations WHERE issuer=? AND sub=? AND id<>?",
          )
          .get(owner.issuer, owner.sub, id)?.n ?? 0;
      if (count >= 32)
        throw new PrivateApiError(
          409,
          "installation_limit",
          "Too many active installations",
        );
      // The FCM address itself is proof of possession whenever an old registration
      // must be displaced. An ID alone does not grant another account access.
      db.prepare(
        "DELETE FROM mobile_installations WHERE address=? AND id<>?",
      ).run(address, id);
      const binding = same && before ? before.binding : randomUUID();
      db.prepare(
        `INSERT INTO mobile_installations VALUES(?,?,?,?,?,?,?) ON CONFLICT(id) DO UPDATE SET issuer=excluded.issuer,sub=excluded.sub,digest=excluded.digest,address=excluded.address,binding=excluded.binding,registered=excluded.registered`,
      ).run(
        id,
        owner.issuer,
        owner.sub,
        digest,
        address,
        binding,
        same && before ? before.registered : now,
      );
      return { binding };
    },
  );
  const leaseSelection =
    db.prepare(`SELECT d.alert_id AS alertId,d.installation_id AS installationId,d.binding,d.issuer,d.sub,d.project,d.environment,d.attempts,d.until
    FROM mobile_deliveries d WHERE d.done=0 AND d.due<=@now AND d.lease_until<=@now AND d.until>@now ORDER BY d.due,d.alert_id,d.installation_id LIMIT 1`);
  const claim = db.transaction((now: number): Delivery | null => {
    for (let i = 0; i < 256; i++) {
      const row = leaseSelection.get({ now }) as
        Omit<Delivery, "lease" | "address"> | undefined;
      if (!row) return null;
      const address = db
        .prepare(
          `SELECT i.address FROM mobile_deliveries d JOIN mobile_installations i ON i.id=d.installation_id AND i.binding=d.binding
        JOIN operator_sessions s ON s.digest=i.digest JOIN mobile_subscriptions p ON p.issuer=d.issuer AND p.sub=d.sub AND p.project=d.project AND p.environment=d.environment AND p.since<=d.event_at
        WHERE d.alert_id=@alertId AND d.installation_id=@installationId AND i.issuer=d.issuer AND i.sub=d.sub AND ${liveliness}`,
        )
        .pluck()
        .get({
          alertId: row.alertId,
          installationId: row.installationId,
          ...times(now),
        }) as string | undefined;
      if (!address) {
        db.prepare(
          "UPDATE mobile_deliveries SET done=1 WHERE alert_id=? AND installation_id=?",
        ).run(row.alertId, row.installationId);
        continue;
      }
      const lease = randomUUID();
      db.prepare(
        "UPDATE mobile_deliveries SET lease=?,lease_until=?,attempts=attempts+1 WHERE alert_id=? AND installation_id=?",
      ).run(lease, now + 90_000, row.alertId, row.installationId);
      db.prepare(
        `INSERT OR IGNORE INTO mobile_alert_recipients VALUES (?,?,?,?)`,
      ).run(
        row.alertId,
        row.issuer,
        row.sub,
        row.until - deliveryAge + receiptAge,
      );
      return { ...row, attempts: row.attempts + 1, lease, address };
    }
    return null;
  });
  const available =
    db.prepare(`SELECT i.id,i.binding,i.issuer,i.sub FROM mobile_installations i JOIN operator_sessions s ON s.digest=i.digest
     JOIN mobile_subscriptions p ON p.issuer=i.issuer AND p.sub=i.sub AND p.project=@project AND p.environment=@environment
     WHERE p.since<=@at AND i.registered<=@at AND ${liveliness}`);
  const addDelivery = db.prepare(
    `INSERT OR IGNORE INTO mobile_deliveries (alert_id,installation_id,binding,issuer,sub,project,environment,event_at,until,due) VALUES(?,?,?,?,?,?,?,?,?,?)`,
  );
  const plan = db.transaction(
    (transitions: readonly AlertTransition[], now: number) => {
      for (const transition of transitions) {
        const at = Date.parse(transition.receivedAt);
        if (at + deliveryAge > now) {
          const recipients = available.all({
            ...times(now),
            at,
            project: transition.project,
            environment: transition.environment,
          }) as { id: string; binding: string; issuer: string; sub: string }[];
          for (const recipient of recipients)
            addDelivery.run(
              transition.alertId,
              recipient.id,
              recipient.binding,
              recipient.issuer,
              recipient.sub,
              transition.project,
              transition.environment,
              at,
              at + deliveryAge,
              at,
            );
        }
        db.prepare(
          "UPDATE mobile_scan_state SET position=MAX(position,?) WHERE singleton=1",
        ).run(transition.position);
      }
    },
  );
  return {
    selected: (owner) => select.all(owner.issuer, owner.sub),
    update: (...args) => {
      update.immediate(...args);
    },
    register: (...args) => register.immediate(...args),
    remove(owner, sessionId, id) {
      db.prepare(
        "DELETE FROM mobile_installations WHERE issuer=? AND sub=? AND digest=? AND id=?",
      ).run(owner.issuer, owner.sub, digestSession(sessionId), id);
    },
    entitled(owner, alertId, now) {
      return !!db
        .prepare(
          "SELECT 1 FROM mobile_alert_recipients WHERE alert_id=? AND issuer=? AND sub=? AND until>?",
        )
        .get(alertId, owner.issuer, owner.sub, now);
    },
    cursor() {
      return db
        .prepare("SELECT position FROM mobile_scan_state WHERE singleton=1")
        .pluck()
        .get() as number;
    },
    plan: (...args) => {
      plan.immediate(...args);
    },
    claim: (now) => claim.immediate(now),
    stillEligible(item, now) {
      return (
        db
          .prepare(
            `SELECT 1 FROM mobile_deliveries d
        JOIN mobile_installations i ON i.id=d.installation_id AND i.binding=d.binding AND i.issuer=d.issuer AND i.sub=d.sub
        JOIN operator_sessions s ON s.digest=i.digest
        JOIN mobile_subscriptions p ON p.issuer=d.issuer AND p.sub=d.sub AND p.project=d.project AND p.environment=d.environment AND p.since<=d.event_at
        WHERE d.alert_id=@alertId AND d.installation_id=@installationId AND d.lease=@lease AND d.lease_until>@now AND d.until>@now AND d.done=0 AND i.address=@address AND ${liveliness}`,
          )
          .get({
            alertId: item.alertId,
            installationId: item.installationId,
            lease: item.lease,
            address: item.address,
            now,
            ...times(now),
          }) !== undefined
      );
    },
    dropAddress(item) {
      db.prepare(
        "DELETE FROM mobile_installations WHERE id=? AND binding=? AND address=?",
      ).run(item.installationId, item.binding, item.address);
    },
    finish(item, retryAt) {
      const retry = retryAt !== undefined && retryAt < item.until;
      db.prepare(
        "UPDATE mobile_deliveries SET done=?,due=?,lease=NULL,lease_until=0 WHERE alert_id=? AND installation_id=? AND lease=?",
      ).run(
        retry ? 0 : 1,
        retry ? retryAt : item.until,
        item.alertId,
        item.installationId,
        item.lease,
      );
    },
    gc(now) {
      db.prepare("DELETE FROM mobile_deliveries WHERE until<=?").run(now);
      db.prepare("DELETE FROM mobile_alert_recipients WHERE until<=?").run(now);
    },
  };
}
