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
    expect(
      await dispatchDue(db, sessions.push, () => new Date(now), accepted),
    ).toBe(2);
    expect(
      await dispatchDue(db, sessions.push, () => new Date(now), accepted),
    ).toBe(0);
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
    expect(
      await dispatchDue(db, sessions.push, () => new Date(now), accepted),
    ).toBe(0);
    now += 1000;
    repo.resolve(issue, instant());
    add();
    expect(
      await dispatchDue(db, sessions.push, () => new Date(now), accepted),
    ).toBe(2);
    expect(sends).toHaveLength(4);
    sessions.revokeSubject(token, "mobile");
    expect(sessions.push.entitled(owner, alertId, now)).toBe(true);
    now += 1000;
    repo.resolve(issue, instant());
    add();
    expect(
      await dispatchDue(db, sessions.push, () => new Date(now), accepted),
    ).toBe(0);
  } finally {
    db.close();
    sessions.close();
  }
});

it("survives a restart, honors a delayed retry and does not erase a newer address", async () => {
  const { mkdtempSync, rmSync } = await import("node:fs");
  const { tmpdir } = await import("node:os");
  const { join } = await import("node:path");
  const root = mkdtempSync(join(tmpdir(), "sentrybox-push-restart-"));
  let now = Date.parse("2026-12-22T12:00:00.000Z");
  const path = join(root, "sessions.sqlite");
  let sessions = openSessions(path, () => now);
  const db = openDatabase(":memory:");
  try {
    const seed = seedOperatorDatabase(
        db,
        new Date(now - 86_400_000 * 2),
        "queue",
      ),
      source = seed.groups[0]!;
    const owner = { kind: "human" as const, issuer: "test", sub: "owner" },
      viewer = { email: "owner@example.invalid", name: null, picture: null };
    const token = sessions.issueMobile(owner.issuer, owner.sub, viewer),
      installation = randomUUID();
    sessions.push.update(
      owner,
      [{ project: source.slug, environment: "staging" }],
      now,
    );
    const binding = sessions.push.register(
      owner,
      token,
      installation,
      "synthetic-before",
      now,
    ).binding;
    const repo = new IssueRepository(db);
    now += 1000;
    const at = new Date(now).toISOString();
    repo.resolve(source.id, at);
    repo.recordOccurrence({
      projectId: 1,
      event: {
        ...source.events[0]!,
        id: randomBytes(16).toString("hex"),
        receivedAt: at,
        occurredAt: at,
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
    const saved = vi.fn(async (message: PushMessage) => {
      expect(message.address).toBe("synthetic-before");
      return { kind: "retry" as const, retryAfterMs: 120_000 };
    });
    expect(
      await dispatchDue(db, sessions.push, () => new Date(now), saved),
    ).toBe(0);
    expect(saved).toHaveBeenCalledTimes(1);
    sessions.close();
    sessions = openSessions(path, () => now);
    now += 119_999;
    const accepted = vi
      .fn<(message: PushMessage) => Promise<"accepted">>()
      .mockResolvedValue("accepted");
    expect(
      await dispatchDue(db, sessions.push, () => new Date(now), accepted),
    ).toBe(0);
    now++;
    expect(
      sessions.push.register(owner, token, installation, "synthetic-after", now)
        .binding,
    ).toBe(binding);
    expect(
      await dispatchDue(db, sessions.push, () => new Date(now), accepted),
    ).toBe(1);
    expect(accepted.mock.calls[0]![0]).toMatchObject({
      address: "synthetic-after",
      data: { installationBinding: binding },
    });
    expect(
      await dispatchDue(db, sessions.push, () => new Date(now), accepted),
    ).toBe(0);
  } finally {
    db.close();
    sessions.close();
    rmSync(root, { recursive: true });
  }
});

function delayedFixture(kind: "retry" | "session" | "ttl") {
  const base = Date.parse("2026-12-22T12:00:00.000Z");
  const occurred = kind === "ttl" ? base - 86_400_000 + 1000 : base;
  let now = kind === "session" ? base - 7 * 86_400_000 + 1000 : occurred - 1000;
  const db = openDatabase(":memory:"),
    sessions = openSessions(":memory:", () => now);
  const source = seedOperatorDatabase(
    db,
    new Date(base - 9 * 86_400_000),
    "queue",
  ).groups[0]!;
  const owner = { kind: "human" as const, issuer: "test", sub: "owner" },
    viewer = { email: "owner@example.invalid", name: null, picture: null };
  const session = sessions.issueMobile(owner.issuer, owner.sub, viewer);
  sessions.push.update(
    owner,
    [{ project: source.slug, environment: "staging" }],
    now,
  );
  sessions.push.register(owner, session, randomUUID(), "synthetic-first", now);
  if (kind !== "retry")
    sessions.push.register(
      owner,
      session,
      randomUUID(),
      "synthetic-second",
      now,
    );
  const repo = new IssueRepository(db);
  const at = new Date(occurred).toISOString();
  repo.resolve(source.id, at);
  repo.recordOccurrence({
    projectId: 1,
    event: {
      ...source.events[0]!,
      id: randomBytes(16).toString("hex"),
      receivedAt: at,
      occurredAt: at,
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
  now = base;
  return {
    base,
    db,
    sessions,
    clock: () => new Date(now),
    setTime: (value: number) => {
      now = value;
    },
    close: () => {
      db.close();
      sessions.close();
    },
  };
}

it("SB-R02 starts Retry-After when the provider responds, not when it receives the request", async () => {
  const f = delayedFixture("retry");
  const delayed = vi.fn(async () => {
    f.setTime(f.base + 30_000);
    return { kind: "retry" as const, retryAfterMs: 60_000 };
  });
  const accepted = vi.fn(async () => "accepted" as const);
  try {
    expect(await dispatchDue(f.db, f.sessions.push, f.clock, delayed)).toBe(0);
    expect(delayed).toHaveBeenCalledTimes(1);
    f.setTime(f.base + 89_999);
    expect(await dispatchDue(f.db, f.sessions.push, f.clock, accepted)).toBe(0);
    f.setTime(f.base + 90_000);
    expect(await dispatchDue(f.db, f.sessions.push, f.clock, accepted)).toBe(1);
  } finally {
    f.close();
  }
});

it.each(["session", "ttl"] as const)(
  "SB-R02 rechecks %s before the next delivery after a slow provider call",
  async (kind) => {
    const f = delayedFixture(kind);
    const slow = vi.fn(async () => {
      f.setTime(f.base + 30_000);
      return "accepted" as const;
    });
    try {
      expect(await dispatchDue(f.db, f.sessions.push, f.clock, slow)).toBe(1);
      expect(slow).toHaveBeenCalledTimes(1);
    } finally {
      f.close();
    }
  },
);

it("does not offer a provider send once its credential wait invalidates the claim", async () => {
  const f = delayedFixture("session");
  const gated = vi.fn(async (message: PushMessage) => {
    expect(message.remainingLifetimeMs()).toBeGreaterThan(0);
    f.setTime(f.base + 30_000);
    expect(message.remainingLifetimeMs()).toBe(0);
    return "retry" as const;
  });
  try {
    expect(await dispatchDue(f.db, f.sessions.push, f.clock, gated)).toBe(0);
    expect(gated).toHaveBeenCalledTimes(1);
  } finally {
    f.close();
  }
});
