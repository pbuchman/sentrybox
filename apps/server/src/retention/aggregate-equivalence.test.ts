import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { normalizeEvent, type ErrorLevel } from "@sentrybox/protocol";
import { expect, it } from "vitest";
import { createOperationsContext } from "../operations.js";
import { openDatabase, type ErrorHubDatabase } from "../storage/database.js";
import { IssueRepository } from "../storage/issue-repository.js";
import { migrateDatabase } from "../storage/migrate.js";
import { ProjectRepository } from "../storage/project-repository.js";
import { DEFAULT_RETENTION_CONFIG } from "./storage-budget.js";
import { RetentionSweeper } from "./sweeper.js";

const sweepAt = "2026-08-28T10:00:00.000Z";
const boundary = "2026-07-29T10:00:00.000Z";
const belowBoundary = "2026-07-29T09:59:59.999Z";
const laterReceipt = "2026-07-31T10:00:00.000Z";
const olderOccurrence = "2026-07-24T09:00:00.000Z";
const newerOccurrence = "2026-07-28T09:00:00.000Z";
const expiredOccurrence = "2026-07-29T09:00:00.000Z";

type Sample = readonly [
  projectId: number,
  group: string,
  receivedAt: string,
  occurredAt: string,
  level: ErrorLevel,
  release: string | null,
  service: string | null,
  keep: boolean,
];

// "keep" is an independent fixture expectation, not the sweeper's predicate.
// Occurrence times arrive out of order, with several identical receipt times.
const samples: readonly Sample[] = [
  [1, "a", belowBoundary, expiredOccurrence, "fatal", "old", "old", false],
  [1, "a", boundary, newerOccurrence, "error", "current", "api", true],
  [2, "a", belowBoundary, expiredOccurrence, "error", "old", "old", false],
  [1, "a", laterReceipt, olderOccurrence, "warn", null, null, true],
  [1, "c", belowBoundary, olderOccurrence, "error", null, null, false],
  [2, "a", laterReceipt, olderOccurrence, "fatal", null, "worker", true],
  [
    1,
    "a",
    laterReceipt,
    "2026-07-27T09:00:00.000Z",
    "warn",
    "current",
    "api",
    true,
  ],
  [1, "b", laterReceipt, olderOccurrence, "warn", null, null, true],
  [2, "a", laterReceipt, newerOccurrence, "warn", null, "worker", true],
];

function seed(db: ErrorHubDatabase, includeExpired: boolean) {
  migrateDatabase(db, "2026-07-01T00:00:00.000Z");
  const projects = new ProjectRepository(db);
  for (const id of [1, 2]) {
    const slug = `project-${id}`;
    projects.create({
      id,
      slug,
      name: slug,
      enabled: true,
      createdAt: "2026-07-01T00:00:00.000Z",
    });
    projects.setIngestKey({
      projectId: id,
      environment: "staging",
      publicKey: `synthetic-${slug}`,
      allowedOrigins: [],
      forwardingMode: "disabled",
      forwardingSecretRef: null,
      webhookMode: "disabled",
      webhookTargetUrl: null,
      webhookSecretRef: null,
      enabledAt: null,
    });
  }
  const repository = new IssueRepository(db);
  const groups = new Map<string, number>();
  for (const [
    index,
    [projectId, group, receipt, occurrence, level, release, service, keep],
  ] of samples.entries()) {
    if (!includeExpired && !keep) continue;
    const eventId = `retention-event-${index}`;
    const normalized = normalizeEvent(
      {
        event_id: eventId,
        timestamp: occurrence,
        message: `Synthetic group ${group}`,
        environment: "staging",
        level,
        release,
        server_name: service,
      },
      receipt,
    );
    if (!normalized.accepted) throw new Error("Fixture event was not admitted");
    const { issueId } = repository.recordOccurrence({
      projectId,
      event: normalized.event,
      fingerprint: {
        version: 1,
        digest: group.repeat(64),
        explanation: ["synthetic group"],
      },
      buildOutbox: () => ({
        mode: "disabled",
        targetUrl: null,
        secretRef: null,
        signature: null,
        deliveryId: eventId,
        body: Buffer.from("{}"),
      }),
    });
    groups.set(`${projectId}/${group}`, issueId);
  }
  return { repository, groups };
}

function projection({ repository, groups }: ReturnType<typeof seed>) {
  return Object.fromEntries(
    [...groups].flatMap(([group, id]) => {
      const issue = repository.getById(id);
      return issue === null
        ? []
        : [
            [
              group,
              {
                occurrenceCount: issue.occurrenceCount,
                firstSeen: issue.firstSeen,
                lastSeen: issue.lastSeen,
                lastReceivedAt: issue.lastReceivedAt,
                highestLevel: issue.highestLevel,
                facets: repository.listFacets(id),
              },
            ] as const,
          ];
    }),
  );
}

it("keeps issue aggregates equivalent after age retention and incremental ingestion of survivors", async () => {
  const directory = mkdtempSync(
    join(tmpdir(), "sentrybox-retention-equivalence-"),
  );
  const databases: ErrorHubDatabase[] = [];
  function open(name: string) {
    const db = openDatabase(join(directory, name + ".sqlite"));
    databases.push(db);
    return db;
  }
  try {
    const withExpired = open("all-events");
    const all = seed(withExpired, true);
    const survivors = seed(open("survivors"), false);
    expect(projection(all)["1/a"]?.highestLevel).toBe("fatal");
    expect(projection(all)["1/c"]?.occurrenceCount).toBe(1);

    const retention = new RetentionSweeper({
      database: withExpired,
      clock: () => new Date(sweepAt),
      operations: createOperationsContext({
        ...DEFAULT_RETENTION_CONFIG,
        batchSize: 1,
      }),
      readPhysicalUsage: () => ({
        databaseBytes: 1_024,
        walBytes: 1_024,
        shmBytes: 1_024,
        temporaryBytes: 0,
        dataDirectoryOtherBytes: 0,
        totalBytes: 3_072,
        freeBytes: 10 * 1024 ** 3,
      }),
    });
    expect(await retention.run()).toMatchObject({
      success: true,
      removedEvents: { age: 3, budget: 0 },
    });

    const expected = projection(survivors);
    expect(Object.keys(expected).sort()).toEqual(["1/a", "1/b", "2/a"]);
    expect(expected["1/a"]).toMatchObject({
      occurrenceCount: 3,
      firstSeen: olderOccurrence,
      lastSeen: newerOccurrence,
      lastReceivedAt: laterReceipt,
      highestLevel: "error",
      facets: expect.arrayContaining([
        {
          facetType: "service",
          facetValue: null,
          count: 1,
          lastSeen: olderOccurrence,
        },
        {
          facetType: "service",
          facetValue: "api",
          count: 2,
          lastSeen: newerOccurrence,
        },
        {
          facetType: "release",
          facetValue: null,
          count: 1,
          lastSeen: olderOccurrence,
        },
      ]),
    });
    expect(expected["2/a"]).toMatchObject({
      occurrenceCount: 2,
      highestLevel: "fatal",
    });
    expect(projection(all)).toEqual(expected);
  } finally {
    for (const db of databases) db.close();
    rmSync(directory, { recursive: true, force: true });
  }
});
