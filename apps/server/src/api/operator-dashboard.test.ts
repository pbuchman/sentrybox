import { expect, it } from "vitest";
import { fingerprintEvent } from "@sentrybox/domain";
import { randomUUID } from "node:crypto";
import { openDatabase } from "../storage/database.js";
import { IssueRepository } from "../storage/issue-repository.js";
import { ProjectRepository } from "../storage/project-repository.js";
import { seedOperatorDatabase } from "../../test/operator-seed.fixture.js";
import { parseOperatorQuery } from "./operator-query.js";
import { readOperatorPage } from "./operator-list.js";
import { readDashboard } from "./operator-dashboard.js";
const now = new Date("2026-12-22T12:00:00.000Z");
const hour = 3_600_000;
const before = (ms: number) => new Date(+now - ms).toISOString();
function fixture() {
  const db = openDatabase(":memory:");
  const source = seedOperatorDatabase(db, now, "queue").groups[0]!.events[0]!;
  const projects = new ProjectRepository(db);
  const issues = new IssueRepository(db);
  let sequence = 10_000;
  for (const [slug, id] of [
    ["A", 501],
    ["B", 502],
    ["C", 503],
  ] as const) {
    projects.create({
      id,
      slug,
      name: slug,
      enabled: true,
      createdAt: before(48 * hour),
    });
    for (const environment of slug === "A" ? ["prod", "dev"] : ["prod"]) {
      projects.setIngestKey({
        projectId: id,
        environment,
        publicKey: "synthetic-" + slug + "-" + environment,
        allowedOrigins: [],
        forwardingMode: "disabled",
        forwardingSecretRef: null,
        webhookMode: "disabled",
        webhookTargetUrl: null,
        webhookSecretRef: null,
        enabledAt: null,
      });
    }
  }
  function occurrence(
    projectId: number,
    environment: string,
    name: string,
    receivedAt: string,
    occurredAt = receivedAt,
    eventId = (++sequence).toString(16).padStart(32, "0"),
  ) {
    return issues.recordOccurrence({
      projectId,
      event: {
        ...source,
        id: eventId,
        environment,
        receivedAt,
        occurredAt,
        release: null,
        title: name,
        message: name,
      },
      fingerprint: fingerprintEvent({ fingerprint: [name] }),
      buildOutbox: () => ({
        deliveryId: randomUUID(),
        mode: "disabled",
        targetUrl: null,
        secretRef: null,
        signature: null,
        body: Buffer.from("{}"),
      }),
    });
  }
  return { db, issues, occurrence };
}
const selected = { scope: "set", project: ["A", "B"], window: "24h" };
it("dashboard_matches_drilldown", () => {
  const { db, issues, occurrence } = fixture();
  try {
    const p = occurrence(501, "prod", "P", before(24 * hour + 1)).issueId;
    issues.resolve(p, before(3 * hour));
    const regressed = occurrence(
      501,
      "prod",
      "P",
      before(2 * hour),
      before(72 * hour),
    );
    expect(regressed.outcome).toBe("regressed");
    occurrence(501, "prod", "P", before(2 * hour - 60_000));
    const dev = occurrence(501, "dev", "P", before(24 * hour));
    const q = occurrence(502, "prod", "Q", before(hour)).issueId;
    issues.resolve(q, before(500));
    const read = (filter: Record<string, unknown>) =>
      readOperatorPage(
        db,
        parseOperatorQuery(
          { ...selected, asOf: now.toISOString(), ...filter },
          now,
        ),
      );
    const dashboard = readDashboard(db, parseOperatorQuery(selected, now));
    expect(
      dashboard.rows.reduce(
        (total, row) => [
          total[0]! + row.open,
          total[1]! + row.created,
          total[2]! + row.regressed,
          total[3]! + row.events,
        ],
        [0, 0, 0, 0],
      ),
    ).toEqual([2, 1, 1, 4]);
    expect(dashboard.bins.reduce((a, b) => a + b, 0)).toBe(4);
    expect(
      read({ attention: "regressed", environment: "prod" }).items.map(
        (row) => row.id,
      ),
    ).toEqual([p]);
    expect(
      read({ attention: "created", environment: "dev" }).items.map(
        (row) => row.id,
      ),
    ).toEqual([dev.issueId]);
    const activity = read({ activity: "received" }).items;
    expect(activity.map((row) => row.id).sort()).toEqual(
      [p, dev.issueId, q].sort(),
    );
    expect(activity.reduce((sum, row) => sum + row.matchingCount, 0)).toBe(4);
    expect(
      readDashboard(
        db,
        parseOperatorQuery(
          { project: "A", environment: "prod", window: "24h" },
          now,
        ),
      ).rows,
    ).toEqual([
      {
        project: "A",
        environment: "prod",
        open: 1,
        created: 0,
        regressed: 1,
        events: 2,
        previousEvents: 1,
      },
    ]);
    expect(
      readDashboard(
        db,
        parseOperatorQuery({ project: "C", window: "24h" }, now),
      ).rows,
    ).toContainEqual({
      project: "C",
      environment: "prod",
      open: 0,
      created: 0,
      regressed: 0,
      events: 0,
      previousEvents: 0,
    });
    occurrence(501, "prod", "P", now.toISOString());
    expect(
      readDashboard(db, parseOperatorQuery(selected, now)).bins.reduce(
        (a, b) => a + b,
        0,
      ),
    ).toBe(4);
  } finally {
    db.close();
  }
});

it("retains all groups across pages and cursor is bound to the dashboard filter", () => {
  const { db, issues, occurrence } = fixture();
  try {
    const ids = Array.from(
      { length: 101 },
      (_, i) =>
        occurrence(501, "prod", "Group " + i, before(24 * hour - 2)).issueId,
    );
    const closed = occurrence(501, "prod", "old", before(26 * hour)).issueId;
    issues.resolve(closed, before(hour));
    issues.reopen(closed, before(500));
    const exact = {
      project: "A",
      window: "24h",
      attention: "created",
      limit: "10",
      asOf: now.toISOString(),
    };
    const complete: number[] = [];
    let cursor: string | null = null;
    do {
      const page = readOperatorPage(
        db,
        parseOperatorQuery({ ...exact, ...(cursor ? { cursor } : {}) }, now),
      );
      complete.push(...page.items.map((row) => row.id));
      cursor = page.nextCursor;
      if (cursor)
        expect(() =>
          readOperatorPage(
            db,
            parseOperatorQuery(
              { ...exact, cursor, attention: "regressed" },
              now,
            ),
          ),
        ).toThrow(/cursor/iu);
    } while (cursor);
    expect(complete.sort((a, b) => a - b)).toEqual(ids);
    expect(
      readDashboard(
        db,
        parseOperatorQuery({ project: "A", window: "24h" }, now),
      ).rows.find((row) => row.environment === "prod"),
    ).toMatchObject({ created: 101, open: 102, events: 101, regressed: 0 });
  } finally {
    db.close();
  }
});

it("ranks the full selection by production and transition, counting only received events in each half-open day", () => {
  const { db, issues, occurrence } = fixture();
  try {
    const id = occurrence(
      501,
      "prod",
      "Recurring",
      before(48 * hour + 1),
    ).issueId;
    occurrence(501, "prod", "Recurring", before(48 * hour));
    occurrence(501, "prod", "Recurring", before(24 * hour + 1));
    issues.resolve(id, before(24 * hour + 1));
    occurrence(501, "prod", "Recurring", before(24 * hour), before(72 * hour));
    const fresh = occurrence(502, "prod", "New", before(20 * hour));
    for (let k = 1; k <= 6; k++)
      occurrence(501, "dev", "Dev " + k, before(k * hour));
    occurrence(503, "prod", "Excluded", before(100));
    const closed = occurrence(501, "dev", "Noisy", before(9 * hour));
    occurrence(501, "dev", "Noisy", before(8 * hour));
    occurrence(501, "dev", "Noisy", now.toISOString());
    issues.resolve(closed.issueId, before(100));
    const board = readDashboard(db, parseOperatorQuery(selected, now));
    expect(board.recent.map((r) => r.id)).not.toContain(id);
    expect(board.priority.slice(0, 2)).toMatchObject([
      {
        id,
        cause: "regressed",
        matchingCount: 1,
        lastMatchingAt: before(24 * hour),
      },
      { id: fresh.issueId, cause: "created" },
    ]);
    expect(board.priority).toHaveLength(5);
    expect(board.priority.every((r) => r.status === "unresolved")).toBe(true);
    expect(board.frequent[0]).toMatchObject({
      id: closed.issueId,
      status: "resolved",
      matchingCount: 2,
      lastMatchingAt: before(8 * hour),
    });
    const byVolume = readOperatorPage(
      db,
      parseOperatorQuery(
        { ...selected, activity: "received", sort: "events-desc", limit: "5" },
        now,
      ),
    );
    expect(board.frequent.map((r) => r.matchingEventId)).toEqual(
      byVolume.items.map((r) => r.matchingEventId),
    );
    expect(
      board.rows.find((r) => r.project === "A" && r.environment === "prod"),
    ).toMatchObject({ events: 1, previousEvents: 2 });
    const dev = readDashboard(
      db,
      parseOperatorQuery({ ...selected, environment: "dev" }, now),
    );
    expect(dev.priority.every((r) => r.environment === "dev")).toBe(true);
    expect(dev.frequent.every((r) => r.environment === "dev")).toBe(true);
  } finally {
    db.close();
  }
});
