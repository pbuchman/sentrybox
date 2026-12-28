import { dirname, join } from "node:path";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { mailFixture } from "../../test/dotmail.fixture.js";
import {
  seedClock,
  seedOperatorDatabase,
  type SeedGroup,
} from "../../test/operator-seed.fixture.js";
import { issueValidator } from "../api/issue-validator.js";
import { openDatabase, type ErrorHubDatabase } from "../storage/database.js";
import { IssueRepository } from "../storage/issue-repository.js";
import { createDotAssignments, type AssignInput } from "./assign.js";
import { createGmail } from "./gmail.js";
import { createDotStore, type DotBinding } from "./grants.js";

const id = "00000000-0000-4000-8000-000000000001";
const otherId = "00000000-0000-4000-8000-000000000002";
const unknown = { id, outcome: "unknown", sentAt: null };
let f: ReturnType<typeof mailFixture>;
let db: ErrorHubDatabase;
let store: ReturnType<typeof createDotStore>;
let binding: DotBinding;
let input: AssignInput;
let group: SeedGroup;
let otherGroup: SeedGroup;
let issueId: number;
let ifMatch: string;

function open() {
  return openDatabase(join(dirname(f.config.sessionPath), "events.sqlite"));
}
function service(connection = db) {
  return createDotAssignments(
    connection,
    store,
    createGmail(f.config, f.request),
    () => seedClock,
  );
}
function confirm(overrides: Partial<AssignInput> = {}, connection = db) {
  return service(connection).assignIssue(
    issueId,
    ifMatch,
    { ...input, ...overrides },
    binding.ownerKey,
  );
}

beforeEach(() => {
  f = mailFixture();
  db = open();
  const facts = seedOperatorDatabase(db, seedClock, "queue");
  store = f.provisionDot();
  const connected = store.setConsent(
    store.current()!,
    f.provider.refreshToken,
  )!;
  binding = store.savePreferences(connected, f.recipient, true)!;
  group = facts.groups[0]!;
  otherGroup = facts.groups[1]!;
  issueId = facts.webhookId;
  ifMatch = issueValidator(db, issueId)!;
  input = {
    id,
    projectId: 1,
    environment: "staging",
    eventId: facts.lastMatchId,
    bindingVersion: binding.bindingVersion,
    instructions: "  Verify the webhook.  ",
  };
});
afterEach(() => {
  if (db.open) db.close();
  f.close();
});

function decodedParts() {
  const parts = f.provider.sent[0]!.split(
    "Content-Transfer-Encoding: base64\r\n\r\n",
  ).slice(1);
  expect(parts).toHaveLength(2);
  return parts.map((part) =>
    Buffer.from(part.split("\r\n--")[0]!, "base64").toString(),
  );
}

it("sends a checked component and operation in both MIME parts without instructions", async () => {
  const message =
    "The application rejected its configuration.\nSYNC / configuration";
  db.prepare("UPDATE events SET message=? WHERE issue_id=? AND event_id=?").run(
    message,
    issueId,
    input.eventId,
  );
  expect((await confirm({ instructions: null })).outcome).toBe("accepted");
  expect(f.provider.sent).toHaveLength(1);
  for (const body of decodedParts()) {
    expect(body.replaceAll("\r\n", "\n")).toContain("Description: " + message);
  }
});

const report = [
  "Could not establish a session. Check credentials.",
  "SYNC / login",
  "Private detail: " + "x".repeat(512),
].join("\n");

function setReport(title: string, message = report) {
  db.prepare(
    "UPDATE events SET title=?,message=? WHERE issue_id=? AND event_id=?",
  ).run(title, message, issueId, input.eventId);
}

it.each([
  ["Sign-in timed out", report],
  [
    "Collection incomplete",
    "Collection failed.\r\nSYNC / analysis\r\n" +
      "Private detail: missing=1\r\n".repeat(45),
  ],
])(
  "uses only the selected event title for a long report about %s",
  async (title, message) => {
    setReport(title, message);
    const result = await confirm({ instructions: null });
    expect(result.outcome).toBe("accepted");
    expect(await confirm({ instructions: null })).toEqual(result);
    expect(f.provider.sent).toHaveLength(1);
    for (const body of decodedParts()) {
      expect(body).toContain("Description: " + title);
      expect(body).not.toMatch(
        /credentials|SYNC|Private detail|Collection failed/,
      );
    }
    expect(
      db
        .prepare(
          "SELECT e.event_id, e.message FROM events e JOIN dot_assignments a ON a.event_row_id=e.id",
        )
        .get(),
    ).toEqual({ event_id: input.eventId, message });
  },
);

it("still checks the report title, metadata and instructions before provider access", async () => {
  const refresh = vi.spyOn(f.provider, "refresh");
  for (const title of ["Bearer demo", "Owner: deploy", "a".repeat(513), "  "]) {
    setReport(title);
    await expect(confirm()).rejects.toMatchObject({ statusCode: 400 });
  }
  setReport("Collection incomplete");
  await expect(
    confirm({ instructions: "token=private" }),
  ).rejects.toMatchObject({ statusCode: 400 });
  db.exec("UPDATE events SET exception_type='Bearer demo'");
  await expect(confirm()).rejects.toMatchObject({ statusCode: 400 });
  expect(refresh).not.toHaveBeenCalled();
  expect(db.prepare("SELECT * FROM dot_assignments").all()).toEqual([]);
});

it("rechecks the omitted report even when its title stays the same", async () => {
  setReport("Sign-in timed out");
  const userinfo = f.provider.userinfo;
  f.provider.userinfo = async () => {
    setReport("Sign-in timed out", report + " changed");
    return userinfo();
  };
  expect((await confirm()).outcome).toBe("rejected");
  expect(f.provider.sent).toHaveLength(0);
});

it("persists one acceptance for the chosen occurrence and scopes last sent to the owner and recipient", async () => {
  const { lastSentAt } = service();
  expect(lastSentAt(binding)).toBeNull();
  const result = await confirm();
  expect(result).toEqual({
    id,
    outcome: "accepted",
    sentAt: seedClock.toISOString(),
  });
  expect(await confirm({ instructions: "Verify the webhook." })).toEqual(
    result,
  );
  await expect(confirm({ instructions: "Different" })).rejects.toMatchObject({
    statusCode: 409,
  });
  await expect(confirm({ id: otherId })).rejects.toMatchObject({
    statusCode: 409,
  });
  expect(f.provider.sent).toHaveLength(1);
  expect(
    db
      .prepare(
        "SELECT instructions, event_id, event_row_id FROM dot_assignments",
      )
      .get(),
  ).toEqual({
    instructions: "Verify the webhook.",
    event_id: input.eventId,
    event_row_id: 2,
  });
  const off = store.savePreferences(binding, f.recipient, false)!;
  const on = store.savePreferences(off, f.recipient, true)!;
  expect(lastSentAt(off)).toBe(result.sentAt);
  expect(lastSentAt(on)).toBe(result.sentAt);
  expect(lastSentAt({ ...on, ownerKey: "b".repeat(43) })).toBeNull();
  expect(
    lastSentAt(store.savePreferences(on, "other@dotmail.com", true)!),
  ).toBeNull();
});

it("blocks another confirmation from a second connection during Gmail and after a lost response and restart", async () => {
  const phone = open();
  const started = Promise.withResolvers<void>();
  const response = Promise.withResolvers<Response>();
  f.provider.submit = () => {
    started.resolve();
    return response.promise;
  };
  const web = confirm();
  try {
    await started.promise;
    expect(db.inTransaction).toBe(false);
    expect(await confirm({}, phone)).toEqual(unknown);
    await expect(confirm({ id: otherId }, phone)).rejects.toMatchObject({
      statusCode: 409,
    });
  } finally {
    response.reject(new Error("lost response"));
    phone.close();
  }
  expect(await web).toEqual(unknown);
  db.close();
  db = open();
  expect(await confirm()).toEqual(unknown);
  await expect(confirm({ id: otherId })).rejects.toMatchObject({
    statusCode: 409,
  });
  expect(service().lastSentAt(binding)).toBeNull();
  expect(f.provider.sent).toHaveLength(1);
});

it.each([
  { first: "original", originalAccepted: true },
  { first: "replacement", originalAccepted: true },
  { first: "original", originalAccepted: false },
  { first: "replacement", originalAccepted: false },
])(
  "isolates a reused UUID after deletion when $first answers first and original accepted is $originalAccepted",
  async ({ first, originalAccepted }) => {
    const originalStarted = Promise.withResolvers<void>();
    const replacementStarted = Promise.withResolvers<void>();
    const originalReply = Promise.withResolvers<Response>();
    const replacementReply = Promise.withResolvers<Response>();
    f.provider.submit = () => {
      originalStarted.resolve();
      return originalReply.promise;
    };
    const original = confirm();
    await originalStarted.promise;
    expect(new IssueRepository(db).delete(issueId)).toBe(true);
    const assignReplacement = () =>
      service().assignIssue(
        otherGroup.id,
        issueValidator(db, otherGroup.id)!,
        { ...input, eventId: otherGroup.events[0]!.id },
        binding.ownerKey,
      );
    f.provider.submit = () => {
      replacementStarted.resolve();
      return replacementReply.promise;
    };
    const replacement = assignReplacement();
    await replacementStarted.promise;
    const reply = (accepted: boolean) =>
      accepted
        ? Response.json({ id: "ok" })
        : Response.json({}, { status: 400 });
    if (first === "original") {
      originalReply.resolve(reply(originalAccepted));
      await original;
      expect.soft(await assignReplacement()).toEqual(unknown);
      replacementReply.resolve(reply(!originalAccepted));
    } else {
      replacementReply.resolve(reply(!originalAccepted));
      await replacement;
      originalReply.resolve(reply(originalAccepted));
    }
    expect((await original).outcome).toBe(
      originalAccepted ? "accepted" : "rejected",
    );
    const expected = {
      id,
      outcome: originalAccepted ? "rejected" : "accepted",
      sentAt: originalAccepted ? null : seedClock.toISOString(),
    };
    expect(await replacement).toEqual(expected);
    expect(await assignReplacement()).toEqual(expected);
    expect(service().lastSentAt(binding)).toBe(expected.sentAt);
    expect(f.provider.sent).toHaveLength(2);
  },
);

it("leaves an unknown decision if local recording fails after Gmail accepts", async () => {
  db.exec(
    "CREATE TRIGGER fail_update BEFORE UPDATE ON dot_assignments BEGIN SELECT RAISE(ABORT, 'disk error'); END",
  );
  expect(await confirm()).toEqual(unknown);
  db.close();
  db = open();
  expect(await confirm()).toEqual(unknown);
  await expect(confirm({ id: otherId })).rejects.toMatchObject({
    statusCode: 409,
  });
  expect(f.provider.sent).toHaveLength(1);
});

it("never retries a rate limit and requires a fresh confirmation after a definite refusal", async () => {
  f.provider.submit = async () =>
    Response.json({}, { status: 429, headers: { "retry-after": "1" } });
  const result = await confirm({ instructions: "   " });
  expect(result).toEqual({ id, outcome: "rejected", sentAt: null });
  expect(await confirm({ instructions: null })).toEqual(result);
  expect(service().lastSentAt(binding)).toBeNull();
  expect(f.provider.sent).toHaveLength(1);
  f.provider.submit = async () => Response.json({ id: "accepted" });
  expect(await confirm({ id: otherId })).toMatchObject({
    id: otherId,
    outcome: "accepted",
  });
  expect(f.provider.sent).toHaveLength(2);
});

it("requires a strong validator, owner, strict scope and safe content before any provider I/O", async () => {
  const refresh = vi.spyOn(f.provider, "refresh");
  for (const [validator, statusCode] of [
    [undefined, 428],
    ["W/" + ifMatch, 400],
    ['"' + "a".repeat(43) + '"', 412],
  ] as const) {
    await expect(
      service().assignIssue(issueId, validator, input, binding.ownerKey),
    ).rejects.toMatchObject({ statusCode });
  }
  await expect(
    service().assignIssue(issueId, ifMatch, input, "another"),
  ).rejects.toMatchObject({ statusCode: 403 });
  for (const fields of [
    { projectId: 2 },
    { environment: "production" },
    { eventId: "missing" },
    { bindingVersion: binding.bindingVersion + 1 },
    { instructions: "a".repeat(2001) },
    { instructions: "token=private" },
    { instructions: "Assignment ID: fake" },
    { id: "bad" },
    { recipient: "other@dotmail.com" },
  ]) {
    await expect(confirm({ ...input, ...fields })).rejects.toMatchObject({
      statusCode: expect.any(Number),
    });
  }
  expect(refresh).not.toHaveBeenCalled();
  expect(db.prepare("SELECT * FROM dot_assignments").all()).toEqual([]);
});

const changes = {
  off: () => store.savePreferences(binding, f.recipient, false),
  "changed recipient": () =>
    store.savePreferences(binding, "new@dotmail.com", true),
  disconnected: () => store.disconnect(binding),
  "disabled project": () => db.exec("UPDATE projects SET enabled=0"),
  "resolved issue": () =>
    db.exec(
      "UPDATE issues SET status='resolved',resolved_at='2026-07-30T12:00:00.000Z'",
    ),
  "new generation": () => db.exec("UPDATE issues SET generation=generation+1"),
};
it.each(Object.entries(changes))(
  "stops a stale confirmation before refresh on %s",
  async (_, change) => {
    const refresh = vi.spyOn(f.provider, "refresh");
    change();
    await expect(confirm()).rejects.toMatchObject({
      statusCode: expect.any(Number),
    });
    expect(refresh).not.toHaveBeenCalled();
    expect(f.provider.sent).toHaveLength(0);
  },
);
it.each(
  Object.entries({
    ...changes,
    "reused event ID on a different physical row": () =>
      db.exec(
        "DELETE FROM events WHERE id=1; UPDATE events SET id=1 WHERE id=2",
      ),
    "changed evidence": () =>
      db.exec("UPDATE events SET message='Different' WHERE id=2"),
  }),
)("rechecks %s after the last provider await", async (_, change) => {
  let changed = false;
  const userinfo = f.provider.userinfo;
  f.provider.userinfo = async () => {
    changed = !!change();
    return userinfo();
  };
  expect(await confirm()).toEqual({ id, outcome: "rejected", sentAt: null });
  expect(changed).toBe(true);
  expect(f.provider.sent).toHaveLength(0);
});

it("keeps the original recipient history when the address changes after submission", async () => {
  f.provider.submit = async () => {
    store.savePreferences(binding, "another@dotmail.com", true);
    return Response.json({ id: "ok" });
  };
  expect(await confirm()).toMatchObject({ outcome: "accepted" });
  expect(f.provider.sent[0]).toContain("To: " + f.recipient + "\r\n");
  expect(service().lastSentAt(binding)).toBe(seedClock.toISOString());
  expect(service().lastSentAt(store.current()!)).toBeNull();
});

it("selects only the requested project when two projects have the same title and SDK event ID", async () => {
  const target = db
    .prepare<[], { issueId: number; eventId: string }>(
      "SELECT issue_id AS issueId,event_id AS eventId FROM events WHERE project_id=2",
    )
    .get()!;
  const result = await service().assignIssue(
    target.issueId,
    issueValidator(db, target.issueId)!,
    {
      ...input,
      projectId: 2,
      environment: "production",
      eventId: target.eventId,
    },
    binding.ownerKey,
  );
  expect(result.outcome).toBe("accepted");
  const raw = f.provider.sent[0]!;
  const body = Buffer.from(
    raw
      .split("Content-Transfer-Encoding: base64\r\n\r\n")[1]!
      .split("\r\n--")[0]!,
    "base64",
  ).toString();
  expect(body).toContain("/?project=billing&issue=" + target.issueId);
  expect(body).toContain("Environment: production");
  expect(body).not.toContain("shop-api");
});

it("recovers a lost client response after another occurrence without authorizing stale changes", async () => {
  const original = await confirm();
  expect(original.outcome).toBe("accepted");
  const next = new IssueRepository(db).recordOccurrence({
    projectId: 1,
    fingerprint: group.fingerprint,
    event: { ...group.events[0]!, id: "another-occurrence" },
    buildOutbox: () => {
      throw new Error("Unexpected issue transition");
    },
  });
  expect(next).toMatchObject({ issueId, generation: 1, duplicate: false });
  expect(issueValidator(db, issueId)).not.toBe(ifMatch);
  expect(await confirm()).toEqual(original);
  await expect(
    confirm({ instructions: "Replace instructions" }),
  ).rejects.toMatchObject({ statusCode: 409 });
  await expect(confirm({ id: otherId })).rejects.toMatchObject({
    statusCode: 412,
  });
  await expect(
    service().assignIssue(issueId, "W/" + ifMatch, input, binding.ownerKey),
  ).rejects.toMatchObject({ statusCode: 400 });
  await expect(
    service().assignIssue(issueId, ifMatch, input, "another"),
  ).rejects.toMatchObject({ statusCode: 403 });
  binding = store.savePreferences(binding, "another@dotmail.com", true)!;
  await expect(
    confirm({ bindingVersion: binding.bindingVersion }),
  ).rejects.toMatchObject({ statusCode: 409 });
  expect(f.provider.sent).toHaveLength(1);
});
