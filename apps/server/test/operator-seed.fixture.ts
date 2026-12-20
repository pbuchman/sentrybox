import { fingerprintEvent } from "@sentrybox/domain";
import type { NormalizedEvent } from "@sentrybox/protocol";
import type { ErrorHubDatabase } from "../src/storage/database.js";
import { IssueRepository } from "../src/storage/issue-repository.js";
import { ProjectRepository } from "../src/storage/project-repository.js";
import { migrateDatabase } from "../src/storage/migrate.js";

export type SeedEvent = NormalizedEvent & { id: string; environment: string };
export interface SeedGroup {
  id: number;
  slug: string;
  events: SeedEvent[];
  fingerprint: ReturnType<typeof fingerprintEvent>;
}
export interface SeedFacts {
  groups: SeedGroup[];
  webhookId: number;
  lastMatchId: string;
  slugs: string[];
}
export const seedClock = new Date("2026-07-30T12:00:00.000Z");

export function seedOperatorDatabase(
  db: ErrorHubDatabase,
  now: Date,
  size: "queue" | "large",
): SeedFacts {
  const iso = (age: number) => new Date(now.getTime() - age).toISOString();
  migrateDatabase(db, iso(0));
  const projects = new ProjectRepository(db);
  const issues = new IssueRepository(db);
  const slugs = ["shop-api", "billing", "done", "disabled", "empty"];
  const groups: SeedGroup[] = [];
  let index = 0;
  function group(projectId: number, n: number, count: number) {
    const events: SeedEvent[] = [];
    const slug = slugs[projectId - 1]!;
    const duplicate = n < 6;
    const type = duplicate ? "TypeError" : "Error";
    const reason = duplicate
      ? [
          "Webhook response missing",
          "Order lookup failed",
          "Invoice unavailable",
        ][Math.floor(n / 2)]!
      : n === 8
        ? "Discount 100%_off"
        : n === 11 || n === 12
          ? "Long message " +
            n +
            " request failed while sending a notification to the configured webhook endpoint. ".repeat(
              3,
            )
          : "Task " + n + " stopped";
    const title = type + ": " + reason;
    const service =
      n === 9
        ? null
        : n === 10
          ? "~v1:n"
          : n % 2
            ? "checkout-worker"
            : "whatsapp-service";
    const fingerprint = fingerprintEvent({
      server_name: service,
      fingerprint: ["queue-" + n],
      exception: { values: [{ type, value: reason }] },
    });
    let id = 0;
    const environment = projectId !== 2 && n < 8 ? "staging" : "production";
    for (let j = 0; j < count; j++) {
      const earlierRelease =
        environment === "staging" && (n !== 0 || j % 3 === 1);
      const event: SeedEvent = {
        id: (n * 1000 + j + 1).toString(16).padStart(32, "0"),
        occurredAt: iso((Math.floor(n / 2) * 100 + (j === 75 ? 74 : j)) * 1000),
        receivedAt: iso(0),
        title,
        level:
          n === 0
            ? earlierRelease
              ? "error"
              : "fatal"
            : n < 8
              ? "error"
              : (["warn", "error", "fatal"] as const)[n % 3]!,
        message: reason,
        environment,
        serverName: service,
        release:
          n === 9
            ? null
            : n === 10
              ? "~v1:n"
              : earlierRelease
                ? "rev-" + (n % 3)
                : "later",
        exception: {
          type,
          value: reason,
          mechanism: {},
          discardedValues: 0,
          frames:
            n === 9
              ? []
              : [
                  {
                    in_app: true,
                    function: n === 0 ? "handleWebhook" : "run" + n,
                    filename:
                      "src/" + (n === 11 ? "żółć/".repeat(50) : "") + "job.ts",
                    lineno: 119,
                    colno: 9,
                  },
                ],
        },
        breadcrumbs:
          n === 11
            ? Array.from({ length: 10 }, (_, b) =>
                b === 9
                  ? { message: "unknown" }
                  : {
                      timestamp: iso(43220000 - b * 5000),
                      message: "step " + b,
                    },
              )
            : [],
        tags: {},
        platform: "node",
        logger: null,
        requestId: null,
        traceId: null,
        taskId: null,
        payload: {},
        payloadBytes: 10,
        truncated: n === 12,
        truncationReasons: n === 12 ? ["test"] : [],
      };
      events.push(event);
      const result = issues.recordOccurrence({
        projectId,
        event,
        fingerprint,
        buildOutbox: () => ({
          deliveryId:
            "11111111-1111-4111-8111-" + String(++index).padStart(12, "0"),
          mode: "disabled",
          targetUrl: null,
          secretRef: null,
          signature: null,
          body: Buffer.from("{}"),
        }),
      });
      if (id && result.issueId !== id) throw new Error("Seed grouping changed");
      id = result.issueId;
    }
    events.sort(
      (a, b) =>
        b.occurredAt.localeCompare(a.occurredAt) || b.id.localeCompare(a.id),
    );
    groups.push({ id, slug, events, fingerprint });
    if (slug === "done") issues.resolve(id, iso(0));
  }
  db.transaction(() => {
    slugs.forEach((slug, i) => {
      const projectId = i + 1;
      projects.create({
        id: projectId,
        slug,
        name: i < 2 ? "P".repeat(i ? 95 : 30) : slug,
        enabled: slug !== "disabled",
        createdAt: iso(0),
      });
      for (const environment of ["production", "staging"])
        projects.setIngestKey({
          projectId,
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
    });
    for (let n = 0; n < (size === "queue" ? 13 : 113); n++)
      group(1, n, n === 0 ? 143 : n === 2 ? 74 : n === 3 ? 76 : 1 + (n % 5));
    group(2, 0, 1);
    group(3, 1, 7);
    group(4, 2, 3);
  })();
  return {
    groups,
    slugs,
    webhookId: groups[0]!.id,
    lastMatchId: groups[0]!.events.find((e) => e.release === "rev-0")!.id,
  };
}
