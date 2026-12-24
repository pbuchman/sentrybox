import { dirname, join } from "node:path";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { mailFixture } from "../../test/dotmail.fixture.js";
import {
  seedClock,
  seedOperatorDatabase,
} from "../../test/operator-seed.fixture.js";
import { cancelInactiveTasks } from "../storage/agent-task-lifecycle.js";
import { openDatabase, type ErrorHubDatabase } from "../storage/database.js";
import { IssueRepository } from "../storage/issue-repository.js";
import { claimDelivery, latestDelivery, queueDelivery } from "./deliveries.js";
import { loadNotice } from "./notice.js";
import { createDotmail, type Dotmail } from "./routes.js";

function fixture() {
  const f = mailFixture();
  f.provision();
  const binding = f.store.change(f.store.current()!, (b) => {
    b.mode = "active";
    b.grant = f.provider.refreshToken;
    b.bindingVersion++;
  })!;
  const root = dirname(f.config.sessionPath);
  const filename = join(root, "events.sqlite");
  const databases: ErrorHubDatabase[] = [];
  const workers: Dotmail[] = [];
  const open = (path = filename) => {
    const db = openDatabase(path);
    databases.push(db);
    return db;
  };
  const db = open();
  const { webhookId: issueId, lastMatchId: eventId } = seedOperatorDatabase(
    db,
    seedClock,
    "queue",
  );
  const worker = (database = db, provider = f) => {
    const dotmail = createDotmail(database, provider.config, {
      request: provider.request,
    });
    workers.push(dotmail);
    return dotmail;
  };
  const service = worker();
  db.prepare(
    `INSERT INTO agent_tasks(id,project_id,environment,issue_id,generation,event_row_id,event_id,
      requested_by,requested_at,updated_at,instructions)
      SELECT 42,project_id,environment,issue_id,1,id,event_id,'Synthetic',received_at,received_at,'Fix this'
      FROM events WHERE issue_id=? AND event_id=?`,
  ).run(issueId, eventId);
  const notice = loadNotice(db, 42, 1, seedClock);
  if ("reason" in notice) throw new Error(notice.message);
  const delivery = db
    .transaction(() =>
      queueDelivery(db, { notice, context: service.active()! }, seedClock),
    )
    .immediate();
  const read = (database = db) =>
    latestDelivery(database, 42, binding.ownerKey);
  const start = async (sender = service) => {
    sender.start();
    await vi.advanceTimersByTimeAsync(1);
  };
  return {
    ...f,
    db,
    open,
    worker,
    service,
    read,
    start,
    delivery,
    issueId,
    eventId,
    root,
    binding,
    async close() {
      await Promise.all(workers.map((w) => w.stop()));
      for (const database of databases) if (database.open) database.close();
      f.close();
    },
  };
}
let f: ReturnType<typeof fixture>;
beforeEach(() => {
  vi.useFakeTimers({ toFake: ["Date", "setTimeout", "clearTimeout"] });
  vi.setSystemTime(seedClock);
  f = fixture();
});
afterEach(async () => {
  try {
    await f.close();
  } finally {
    vi.useRealTimers();
  }
});

it("resumes previously unattempted mail on restart with the approved count and timestamp", async () => {
  f.db
    .prepare("UPDATE issues SET occurrence_count=999 WHERE id=?")
    .run(f.issueId);
  f.db.close();
  const db = f.open();
  const sender = f.worker(db);
  await f.start(sender);
  await f.start(sender);
  expect(f.read(db)).toMatchObject({
    status: "accepted",
    attempt: 1,
    gmailId: "test1234",
    sentAt: expect.any(String),
    nextAttemptAt: null,
  });
  expect(f.provider.sent).toHaveLength(1);
  const text = Buffer.from(
    f.provider.sent[0]!.split(
      "Content-Transfer-Encoding: base64\r\n\r\n",
    )[1]!.split("\r\n--")[0]!,
    "base64",
  ).toString("utf8");
  expect(text).toContain("143 wystąpienia");
  expect(text).toContain(f.delivery.deliveryId);
  expect(text).not.toContain("999 wystąpień");
});

it.each(["disconnect", "empty response", "server error"])(
  "lost response is not a retry instruction (%s)",
  async (failure) => {
    const send = vi.spyOn(f.provider, "submit").mockImplementation(async () => {
      if (failure === "disconnect")
        throw new Error("fictional private message");
      return Response.json(
        {},
        { status: failure === "server error" ? 503 : 200 },
      );
    });
    await f.start();
    await f.service.stop();
    f.db.close();
    const db = f.open();
    await f.start(f.worker(db));
    await vi.advanceTimersByTimeAsync(600000);
    expect(send).toHaveBeenCalledTimes(1);
    expect(f.read(db)).toMatchObject({
      status: "unknown",
      reason: "uncertain",
      attempt: 1,
    });
    expect(JSON.stringify(f.read(db))).not.toContain("fictional");
  },
);

it("backup restore does not replay mail with a retained, absent or freshly authorized grant store", async () => {
  const send = vi.spyOn(f.provider, "submit");
  const snapshots = ["retained", "empty", "new"].map((s) =>
    join(f.root, s + ".sqlite"),
  );
  for (const file of snapshots) await f.db.backup(file);
  await f.start();
  expect(f.read()?.status).toBe("accepted");
  send.mockClear();
  const refresh = vi.spyOn(f.provider, "refresh");
  const retained = f.open(snapshots[0]!);
  await f.start(f.worker(retained));
  expect(f.read(retained)).toMatchObject({
    status: "unknown",
    reason: "attempt_spent",
  });
  expect(refresh).not.toHaveBeenCalled();
  const other = mailFixture();
  try {
    const empty = f.open(snapshots[1]!);
    await f.start(f.worker(empty, other));
    expect(f.read(empty)?.status).toBe("held");
    other.provision();
    const current = other.store.change(other.store.current()!, (b) => {
      b.mode = "active";
      b.grant = other.provider.refreshToken;
      b.bindingVersion = f.binding.bindingVersion;
    })!;
    expect(current.ownerKey).not.toBe(f.binding.ownerKey);
    const fresh = f.open(snapshots[2]!);
    await f.start(f.worker(fresh, other));
    expect(f.read(fresh)?.status).toBe("held");
    expect(other.provider.sent).toHaveLength(0);
  } finally {
    other.close();
  }
  expect(send).not.toHaveBeenCalled();
});

it.each(["template_version=2", "digest=lower(hex(zeroblob(32)))"])(
  "template change requires a new preview (%s)",
  async (change) => {
    const send = vi.spyOn(f.provider, "submit");
    f.db.exec("UPDATE agent_mail_deliveries SET " + change);
    await f.start(f.worker(f.open()));
    expect(send).not.toHaveBeenCalled();
    expect(f.read()).toMatchObject({
      status: "held",
      reason: "preview_changed",
    });
  },
);

it("respects Retry-After and increasing bounded delays across restart, then stops at three attempts", async () => {
  const send = vi.spyOn(f.provider, "submit").mockImplementation(async () =>
    Response.json(
      {},
      {
        status: 429,
        headers: { "retry-after": send.mock.calls.length === 1 ? "45" : "1" },
      },
    ),
  );
  await f.start();
  expect(send).toHaveBeenCalledTimes(1);
  expect(f.read()).toMatchObject({
    status: "pending",
    attempt: 2,
    reason: "rate_limited",
    nextAttemptAt: new Date(seedClock.getTime() + 45000).toISOString(),
  });
  await f.service.stop();
  await f.start(f.worker(f.open()));
  await vi.advanceTimersByTimeAsync(44997);
  expect(send).toHaveBeenCalledTimes(1);
  await vi.advanceTimersByTimeAsync(1);
  expect(send).toHaveBeenCalledTimes(2);
  expect(f.read()).toMatchObject({
    status: "pending",
    attempt: 3,
    nextAttemptAt: new Date(seedClock.getTime() + 105000).toISOString(),
  });
  await vi.advanceTimersByTimeAsync(600000);
  expect(send).toHaveBeenCalledTimes(3);
  expect(f.read()).toMatchObject({
    status: "rejected",
    attempt: 3,
    reason: "rate_limited",
    nextAttemptAt: null,
  });
});

it("keeps live claims exclusive and the outcome of an in-flight call after cancellation", async () => {
  const peer = f.open();
  const result = Promise.withResolvers<Response>();
  const send = vi.spyOn(f.provider, "submit").mockReturnValue(result.promise);
  try {
    await f.start();
    await f.start(f.worker(peer));
    f.service.wake();
    await vi.advanceTimersByTimeAsync(1000);
    expect(send).toHaveBeenCalledTimes(1);
    expect(f.read(peer)?.status).toBe("sending");
    peer.exec(
      "UPDATE projects SET enabled=0 WHERE id=1; UPDATE agent_tasks SET revision=revision+1,status='cancelled' WHERE id=42",
    );
    expect(f.read()?.status).toBe("sending");
  } finally {
    result.resolve(Response.json({ id: "accepted1" }));
  }
  await vi.advanceTimersByTimeAsync(1);
  expect(f.read()).toMatchObject({
    status: "accepted",
    gmailId: "accepted1",
    revision: 1,
  });
});

it.each(["idle", "waiting on a distant retry"])(
  "recovers a later crashed claim when already %s, without another wake or submission",
  async (initial) => {
    const peer = f.open();
    const refresh = vi.spyOn(f.provider, "refresh");
    const send = vi.spyOn(f.provider, "submit");
    if (initial === "idle") f.db.exec("DELETE FROM agent_mail_deliveries");
    else
      f.db.exec(
        "UPDATE agent_mail_deliveries SET next_attempt_at='2099-01-01T00:00:00.000Z'",
      );
    const transactions = vi.spyOn(peer, "transaction");
    await f.start(f.worker(peer));
    await vi.advanceTimersByTimeAsync(65000);
    const beforeWork = transactions.mock.calls.length;

    // A different process queues or advances work and dies after claiming it.
    // The existing peer never sees an explicit wake-up from that process.
    if (initial === "idle") {
      const notice = loadNotice(f.db, 42, 1, new Date());
      if ("reason" in notice) throw new Error(notice.message);
      f.db
        .transaction(() =>
          queueDelivery(
            f.db,
            { notice, context: f.service.active()! },
            new Date(),
          ),
        )
        .immediate();
    } else {
      f.db
        .prepare("UPDATE agent_mail_deliveries SET next_attempt_at=?")
        .run(new Date().toISOString());
    }
    const claim = claimDelivery(f.db, "crashed", new Date())!;
    f.db.close();
    await vi.advanceTimersByTimeAsync(
      Date.parse(claim.leaseUntil) - Date.now() - 1,
    );
    expect(f.read(peer)?.status).toBe("sending");
    await vi.advanceTimersByTimeAsync(2);
    expect(f.read(peer)).toMatchObject({
      status: "unknown",
      attempt: 1,
      reason: "interrupted",
    });
    expect(beforeWork).toBe(0);
    expect(refresh).not.toHaveBeenCalled();
    expect(send).not.toHaveBeenCalled();
  },
);

it("only an expired claim becomes unknown and a late outcome cannot overwrite a newer attempt", async () => {
  const peer = f.open();
  const result = Promise.withResolvers<Response>();
  const send = vi
    .spyOn(f.provider, "submit")
    .mockReturnValueOnce(result.promise);
  try {
    await f.start();
    await f.start(f.worker(peer));
    const deadline = peer
      .prepare("SELECT lease_until FROM agent_mail_deliveries")
      .pluck()
      .get() as string;
    await vi.advanceTimersByTimeAsync(Date.parse(deadline) - Date.now() - 1);
    expect(f.read(peer)?.status).toBe("sending");
    await vi.advanceTimersByTimeAsync(2);
    expect(f.read(peer)).toMatchObject({
      status: "unknown",
      attempt: 1,
      reason: "interrupted",
    });
    expect(send).toHaveBeenCalledTimes(1);
    const notice = loadNotice(peer, 42, 1, new Date());
    if ("reason" in notice) throw new Error(notice.message);
    peer
      .transaction(() =>
        queueDelivery(
          peer,
          { notice, context: f.service.active()! },
          new Date(),
          {
            deliveryId: f.delivery.deliveryId,
            expectedAttempt: 1,
          },
        ),
      )
      .immediate();
    await f.start(f.worker(peer));
    expect(f.read(peer)).toMatchObject({
      status: "accepted",
      attempt: 2,
      gmailId: "test1234",
    });
  } finally {
    result.resolve(Response.json({ id: "obsolete" }));
  }
  await vi.advanceTimersByTimeAsync(1);
  expect(f.read()).toMatchObject({
    status: "accepted",
    attempt: 2,
    gmailId: "test1234",
  });
});

it.each([
  "UPDATE projects SET enabled=0 WHERE id=1",
  "UPDATE projects SET enabled=0 WHERE id=1; UPDATE projects SET enabled=1 WHERE id=1",
  "UPDATE issues SET generation=generation+1",
  "UPDATE agent_tasks SET status='cancelled'",
  "UPDATE agent_tasks SET revision=revision+1,instructions='Edited'",
  "UPDATE agent_tasks SET instructions='Unexpected'",
  "UPDATE events SET id=id+10000 WHERE id=(SELECT event_row_id FROM agent_tasks WHERE id=42)",
  "UPDATE agent_mail_deliveries SET digest=lower(hex(zeroblob(32)))",
])(
  "rechecks the claimed task after refresh before Gmail receives anything (%s)",
  async (sql) => {
    const peer = f.open();
    const refresh = f.provider.refresh;
    f.provider.refresh = async () => {
      peer.exec(sql);
      return refresh();
    };
    await f.start();
    expect(f.provider.sent).toHaveLength(0);
    expect(f.read()?.status).toBe("held");
  },
);

it("does not revive a pending decision after revocation", async () => {
  f.store.change(f.binding, (b) => {
    b.mode = "off";
    b.grant = null;
    b.bindingVersion++;
  });
  await f.start();
  expect(f.read()).toMatchObject({ status: "held", reason: "binding_changed" });
  expect(f.provider.sent).toHaveLength(0);
});

it("checks for a lost grant and never automatically retries", async () => {
  f.provider.refresh = async () =>
    Response.json({ error: "invalid_grant" }, { status: 400 });
  await f.start();
  await vi.advanceTimersByTimeAsync(600000);
  expect(f.read()).toMatchObject({
    status: "rejected",
    reason: "grant_lost",
    attempt: 1,
  });
  expect(f.provider.sent).toHaveLength(0);
});

it("does not send after permanent deletion, including during refresh", async () => {
  const peer = f.open();
  const refresh = f.provider.refresh;
  f.provider.refresh = async () => {
    new IssueRepository(peer).delete(f.issueId);
    return refresh();
  };
  await f.start();
  expect(f.provider.sent).toHaveLength(0);
  expect(f.read()).toBeNull();
});

it("holds an approved notice immediately on partial retention without cancelling the task", async () => {
  f.db
    .transaction(() => {
      f.db.prepare("DELETE FROM events WHERE event_id=?").run(f.eventId);
      cancelInactiveTasks(
        f.db,
        [f.issueId],
        seedClock.toISOString(),
        "expired",
      );
    })
    .immediate();
  expect(f.read()).toMatchObject({
    status: "held",
    reason: "evidence_missing",
  });
  expect(
    f.db.prepare("SELECT status FROM agent_tasks WHERE id=42").pluck().get(),
  ).toBe("queued");
  await f.start();
  expect(f.provider.sent).toHaveLength(0);
});

it("stops a delayed retry and disallows overlap on repeated wake or stop", async () => {
  f.provider.submit = async () => Response.json({}, { status: 429 });
  await f.start();
  f.service.wake();
  f.service.wake();
  await Promise.all([f.service.stop(), f.service.stop()]);
  f.service.wake();
  await vi.advanceTimersByTimeAsync(600000);
  expect(f.provider.sent).toHaveLength(1);
  expect(f.read()?.status).toBe("pending");
});

it("aborts a pending preflight and waits for the current transport on shutdown", async () => {
  const pending = Promise.withResolvers<Response>();
  const refresh = f.provider.refresh;
  f.provider.refresh = () => pending.promise;
  await f.start();
  const closed = vi.fn();
  const stopped = f.service.stop().then(closed);
  await vi.advanceTimersByTimeAsync(1);
  expect(closed).not.toHaveBeenCalled();
  pending.resolve(await refresh());
  await stopped;
  expect(f.provider.sent).toHaveLength(0);
  expect(f.read()?.status).toBe("held");
});

it("holds an unsent notice when a project is disabled, even after re-enabling", async () => {
  f.db.exec(
    "UPDATE projects SET enabled=0 WHERE id=1; UPDATE projects SET enabled=1 WHERE id=1;",
  );
  await f.start();
  expect(f.read()).toMatchObject({
    status: "held",
    reason: "issue_unavailable",
  });
  expect(f.provider.sent).toHaveLength(0);
});

it("does not automatically reschedule a definite rejection when cancellation happened during the call", async () => {
  f.provider.submit = async () => {
    f.db.exec(
      "UPDATE agent_tasks SET revision=revision+1,status='cancelled' WHERE id=42",
    );
    return Response.json({}, { status: 429 });
  };
  await f.start();
  await vi.advanceTimersByTimeAsync(180000);
  expect(f.read()).toMatchObject({
    status: "held",
    reason: "task_changed",
    attempt: 1,
  });
  expect(f.provider.sent).toHaveLength(1);
});
