import { expect, it, vi } from "vitest";
import { randomUUID, randomBytes } from "node:crypto";
import { openDatabase } from "../storage/database.js";
import { openSessions } from "../auth/sessions.js";
import { seedOperatorDatabase } from "../../test/operator-seed.fixture.js";
import { IssueRepository } from "../storage/issue-repository.js";
import { dispatchDue, type PushMessage } from "./dispatch.js";

it("one_delivery_per_generation_and_installation", async () => {
  const base = Date.parse("2026-12-22T12:00:00.000Z");
  let now = base;
  const db = openDatabase(":memory:"),
    sessions = openSessions(":memory:", () => now);
  try {
    const seed = seedOperatorDatabase(
      db,
      new Date(base - 86_400_000 * 2),
      "queue",
    );
    const source = seed.groups[0]!;
    const owner = { kind: "human" as const, issuer: "test", sub: "owner" },
      viewer = { email: "owner@example.invalid", name: null, picture: null };
    const token = sessions.issueMobile(owner.issuer, owner.sub, viewer);
    const one = randomUUID(),
      two = randomUUID();
    sessions.push.update(
      owner,
      [{ project: source.slug, environment: "staging" }],
      now,
    );
    sessions.push.register(owner, token, one, "synthetic-one", now);
    sessions.push.register(owner, token, two, "synthetic-two", now);
    const repo = new IssueRepository(db);
    const instant = () => new Date(now).toISOString();
    const add = (id = randomBytes(16).toString("hex")) =>
      repo.recordOccurrence({
        projectId: 1,
        event: {
          ...source.events[0]!,
          id,
          receivedAt: instant(),
          occurredAt: instant(),
        },
        fingerprint: source.fingerprint,
        buildOutbox: () => ({
          deliveryId: randomUUID(),
          mode: "disabled",
          targetUrl: null,
          secretRef: null,
          signature: null,
          body: Buffer.from("{}"),
        }),
      });
    const historic = db
      .prepare("SELECT COUNT(*) AS n FROM mobile_alerts WHERE received_at < ?")
      .get(instant()) as { n: number };
    const issue = source.id;
    now += 1000;
    repo.resolve(issue, instant());
    expect(() =>
      db.transaction(() => {
        add();
        throw new Error("rollback");
      })(),
    ).toThrow("rollback");
    expect(db.prepare("SELECT COUNT(*) AS n FROM mobile_alerts").get()).toEqual(
      historic,
    );
    const trigger = add();
    expect(trigger.outcome).toBe("regressed");
    const key = randomBytes(16).toString("hex");
    add(key);
    expect(add(key).duplicate).toBe(true);
    for (let i = 0; i < 100; i++) add();
    const sends: PushMessage[] = [];
    const accepted = vi.fn(async (message: PushMessage) => {
      sends.push(message);
      return "accepted" as const;
    });
    expect(await dispatchDue(db, sessions.push, new Date(now), accepted)).toBe(
      2,
    );
    expect(await dispatchDue(db, sessions.push, new Date(now), accepted)).toBe(
      0,
    );
    const alertId = sends[0]!.data.alertId;
    expect(sends[1]!.data.alertId).toBe(alertId);
    expect(Object.keys(sends[0]!.data).sort()).toEqual([
      "alertId",
      "cause",
      "environment",
      "installationBinding",
      "project",
    ]);
    expect(sessions.push.entitled(owner, alertId, now)).toBe(true);
    expect(
      sessions.push.entitled({ ...owner, sub: "other" }, alertId, now),
    ).toBe(false);
    now += 1000;
    repo.resolve(issue, instant());
    repo.reopen(issue, instant());
    add();
    expect(await dispatchDue(db, sessions.push, new Date(now), accepted)).toBe(
      0,
    );
    now += 1000;
    repo.resolve(issue, instant());
    add();
    expect(await dispatchDue(db, sessions.push, new Date(now), accepted)).toBe(
      2,
    );
    expect(sends).toHaveLength(4);
    sessions.revokeSubject(token, "mobile");
    expect(sessions.push.entitled(owner, alertId, now)).toBe(true);
    now += 1000;
    repo.resolve(issue, instant());
    add();
    expect(await dispatchDue(db, sessions.push, new Date(now), accepted)).toBe(
      0,
    );
  } finally {
    db.close();
    sessions.close();
  }
});
