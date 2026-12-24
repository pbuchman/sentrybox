import type { AgentQueueItem, AgentTask } from "./agent-queue.js";
import { ApiRequestError } from "./client.js";
import { type DashboardBucket } from "./dashboard.js";
import { validValidator } from "./operator-contract.js";
import {
  demoClock,
  fixtureReads,
  fixtureValidator,
} from "./fixture-operator.js";
import type {
  ProjectEntry,
  ProjectForm,
  ProjectReceipt,
} from "./project-contract.js";
import type {
  EventDetail,
  EventSummary,
  Facets,
  IssueDetail,
  IssueListItem,
  IssueStatus,
  OperatorApi,
  Project,
  WebhookRedrive,
} from "./client.js";

const projects: readonly Project[] = [
  { id: "1", slug: "intexuraos", name: "IntexuraOS" },
  { id: "2", slug: "billing-portal", name: "Billing Portal" },
  { id: "3", slug: "website", name: "Website" },
];

const seedIssues: readonly IssueListItem[] = [
  makeIssue(
    41,
    0,
    "TypeError: Cannot read properties of undefined",
    "error",
    143,
  ),
  makeIssue(
    45,
    0,
    "TypeError: Cannot read properties of undefined",
    "error",
    21,
    8,
  ),
  makeIssue(
    42,
    0,
    "TimeoutError: upstream request exceeded 10s",
    "fatal",
    38,
    22,
  ),
  makeIssue(
    43,
    0,
    "Message delivery returned an invalid response",
    "warn",
    12,
    79,
  ),
  makeIssue(
    44,
    0,
    "Authentication token is no longer valid",
    "error",
    7,
    150,
    "resolved",
  ),
  makeIssue(
    51,
    1,
    "Invoice export failed during PDF rendering",
    "error",
    24,
    11,
  ),
  makeIssue(52, 1, "Payment provider rate limit reached", "warn", 9, 64),
  makeIssue(61, 2, "Failed to preload the product image", "warn", 17, 7),
];

const seedOccurrences = new Map(
  seedIssues.map((issue) => [issue.id, makeOccurrences(issue)]),
);

export function createFixtureApi(clock = demoClock): OperatorApi {
  let issues = [...seedIssues];
  let sequence = 0;
  const tasks = new Map<number, AgentTask>();
  function latest(id: number) {
    return [...tasks.values()].findLast((task) => task.issueId === id) ?? null;
  }
  const catalogue: ProjectEntry[] = [
    ...projects.map((project) => ({ ...project, enabled: true })),
    { id: "4", slug: "empty-fixture", name: "Empty fixture", enabled: true },
  ];
  const attempts = new Map<
    string,
    { form: ProjectForm; receipt: ProjectReceipt }
  >();

  const redrives = new Map<number, WebhookRedrive>();
  const detailFor = (id: number): IssueDetail => {
    const issue = requiredIssue(issues, id);
    return {
      ...issue,
      facets: {
        environment: aggregate(occurrencesFor(id), (item) => item.environment),
        release: aggregate(
          occurrencesFor(id),
          (item) => item.release,
          "release",
        ),
        service: aggregate(
          occurrencesFor(id),
          (item) => item.service,
          "service",
        ),
        level: aggregate(occurrencesFor(id), (item) => item.level),
      },
      deliveries:
        id === 42
          ? [
              {
                id: 7042,
                deliveryId: "fixture-delivery-42",
                generation: 1,
                cause: "created",
                state: "dead_letter",
                attempts: 3,
                nextAttempt: null,
                lastError: "Destination returned 503",
                createdAt: issue.createdAt,
                deliveredAt: null,
                redrives: redrives.has(7042) ? [redrives.get(7042)!] : [],
              },
            ]
          : [],
    };
  };

  const reads = fixtureReads({
    projects: catalogue,
    issues: () =>
      issues.map((issue) => ({
        ...issue,
        agentStatus: latest(issue.id)?.status ?? null,
      })),
    events: occurrencesFor,
    filter: filterOccurrences,
    facets: facetsFor,
    clock,
  });
  return {
    ...reads,
    async getDashboard(input, signal) {
      signal.throwIfAborted();
      const asOf = clock().toISOString(),
        from = new Date(Date.parse(asOf) - 86_400_000).toISOString();
      const projects = input.getAll("project"),
        env = input.getAll("environment");
      const rows = new Map<string, DashboardBucket>();
      const bins = Array<number>(24).fill(0);
      for (const issue of issues) {
        if (
          input.get("scope") !== "all" &&
          !projects.includes(issue.project.slug)
        )
          continue;
        const open = new Set<string>();
        for (const event of occurrencesFor(issue.id)) {
          if (env.length && !env.includes(event.environment)) continue;
          const key = JSON.stringify([issue.project.slug, event.environment]);
          const row = rows.get(key) ?? {
            project: issue.project.slug,
            environment: event.environment,
            open: 0,
            created: 0,
            regressed: 0,
            events: 0,
          };
          if (issue.status === "unresolved" && !open.has(key)) {
            row.open++;
            if (
              issue.generation === 1 &&
              issue.createdAt >= from &&
              issue.createdAt < asOf
            )
              row.created++;
            open.add(key);
          }
          if (event.receivedAt >= from && event.receivedAt < asOf) {
            row.events++;
            const index = Math.floor(
              (Date.parse(event.receivedAt) - Date.parse(from)) / 3_600_000,
            );
            bins[index] = (bins[index] ?? 0) + 1;
          }
          rows.set(key, row);
        }
      }
      const query = new URLSearchParams(input);
      query.set("window", "24h");
      query.set("asOf", asOf);
      query.set("limit", "5");
      const { items: recent } = await reads.operatorIssues(query, signal);
      return { v: 1, asOf, from, rows: [...rows.values()], bins, recent };
    },
    async listProjects(signal) {
      signal.throwIfAborted();
      return {
        items: catalogue.toSorted(
          (a, b) =>
            a.name.localeCompare(b.name) || a.slug.localeCompare(b.slug),
        ),
        canCreate: true,
      };
    },
    async createProject(form, token, operationId, signal) {
      signal.throwIfAborted();
      if (token !== "f".repeat(64)) return { kind: "denied" };
      const previous = attempts.get(operationId);
      if (previous !== undefined) {
        return previous.form.slug === form.slug &&
          previous.form.name === form.name
          ? { kind: "created", receipt: previous.receipt }
          : { kind: "conflict" };
      }
      if (catalogue.some(({ slug }) => slug === form.slug))
        return { kind: "conflict" };
      const project = {
        id: String(catalogue.length + 1),
        slug: form.slug,
        name: form.name,
        enabled: true,
      };
      const receipt: ProjectReceipt = {
        project,
        ingest: {
          environment: "staging",
          url: `https://ingest.example.test/api/${project.id}/envelope/`,
          dsn: `https://${"0".repeat(32)}@ingest.example.test/${project.id}`,
        },
      };
      catalogue.push(project);
      attempts.set(operationId, { form, receipt });
      return { kind: "created", receipt };
    },
    async listIssues(filters) {
      const matches = filterOccurrences(issues, filters);
      const sorted = issues.toSorted(
        (a, b) => b.lastSeen.localeCompare(a.lastSeen) || b.id - a.id,
      );
      const filtered = sorted.flatMap((issue) => {
        const events = matches.filter((match) => match.issue.id === issue.id);
        const first = events[0];
        return first === undefined
          ? []
          : [
              {
                ...issue,
                matchingCount: events.length,
                matchingEventId: first.event.id,
              },
            ];
      });
      return {
        ...paginate(
          filtered,
          filters.get("cursor"),
          Number(filters.get("limit") ?? 50),
        ),
        facets: facetsFor(matches),
      };
    },
    async getFacets(filters) {
      return facetsFor(filterOccurrences(issues, filters));
    },
    async getSystemStatus() {
      return {
        status: "ok",
        storage: { physicalBytes: 1_932_735_283, budgetBytes: 5_368_709_120 },
        ingest: { accepting: true },
        outbox: { deadLetter: 0 },
      };
    },
    async getIssue(id) {
      return detailFor(id);
    },
    async getOperatorIssue(id, signal) {
      signal?.throwIfAborted();
      const issue = detailFor(id);
      const groupValidator = await fixtureValidator(issue, occurrencesFor(id));
      signal?.throwIfAborted();
      return { issue, groupValidator, agentTask: latest(id) };
    },
    async agentQueue(params, signal) {
      signal.throwIfAborted();
      const items: AgentQueueItem[] = [];
      for (const task of tasks.values()) {
        if (
          params.get("scope") !== "all" &&
          !params.getAll("project").includes(task.project)
        )
          continue;
        if (
          params.has("environment") &&
          !params.getAll("environment").includes(task.environment)
        )
          continue;
        if (params.has("status") && params.get("status") !== task.status)
          continue;
        if (task.id <= Number(params.get("after"))) continue;
        const { title, occurrenceCount } = requiredIssue(issues, task.issueId);
        items.push({ ...task, title, occurrenceCount });
      }
      return {
        v: 1,
        items: items.slice(0, 100),
        nextAfter: items.length > 100 ? items[99]!.id : null,
      };
    },
    async changeAgentTask(id, validator, action) {
      const original = requiredIssue(issues, id);
      const expected = await fixtureValidator(original, occurrencesFor(id));
      if (
        original !== requiredIssue(issues, id) ||
        original.status !== "unresolved" ||
        validator !== expected
      )
        throw new ApiRequestError(412, "Issue changed.");
      const prior = latest(id);
      const now = clock().toISOString();
      let task: AgentTask;
      if (action.action === "enqueue") {
        const event = occurrencesFor(id).find(
          (item) => item.id === action.eventId,
        );
        if (
          !event ||
          action.previousTaskId !== prior?.id ||
          (prior && prior.status !== "cancelled" && prior.status !== "deployed")
        )
          throw new ApiRequestError(409, "Task changed.");
        task = {
          id: ++sequence,
          revision: 1,
          issueId: id,
          generation: original.generation,
          project: original.project.slug,
          environment: event.environment,
          eventId: event.id,
          status: "queued",
          requestedBy: "Demo operator",
          requestedAt: now,
          updatedAt: now,
          instructions: action.instructions?.trim() || null,
          message: null,
          leaseUntil: null,
          evidenceAvailable: true,
          issueAvailable: true,
        };
      } else {
        if (
          !prior ||
          prior.id !== action.taskId ||
          prior.revision !== action.revision ||
          prior.status !== "queued" ||
          action.action === "retry"
        )
          throw new ApiRequestError(409, "Task changed.");
        task = {
          ...prior,
          revision: prior.revision + 1,
          updatedAt: now,
          ...(action.action === "cancel"
            ? { status: "cancelled" as const }
            : { instructions: action.instructions?.trim() || null }),
        };
      }
      tasks.set(task.id, task);
      return task;
    },
    async listIssueEvents(id, cursor) {
      requiredIssue(issues, id);
      return paginate(occurrencesFor(id), cursor ?? null, 50);
    },
    async getIssueEvent(id, eventId, signal, taskId) {
      signal?.throwIfAborted();
      if (taskId !== undefined) {
        const task = tasks.get(taskId);
        if (!task || task.issueId !== id || task.eventId !== eventId)
          return null;
      }
      const issue = requiredIssue(issues, id);
      const event = occurrencesFor(id).find((item) => item.id === eventId);
      return event === undefined ? null : eventFor(issue, event);
    },
    async getEvent(rowId) {
      const issue = requiredIssue(issues, Math.floor(rowId / 1_000));
      return eventFor(issue, occurrenceFor(issue.id, rowId));
    },
    async mutateIssue(action, id, validator) {
      if (!validValidator(validator)) return "rejected";
      const original = issues.find((issue) => issue.id === id);
      if (!original) return "missing";
      const expected = await fixtureValidator(original, occurrencesFor(id));
      // WebCrypto can yield to another gesture. Compare the immutable entry
      // again in the same turn as the update, just like the SQLite transaction.
      const current = issues.find((issue) => issue.id === id);
      if (!current) return "missing";
      if (original !== current || expected !== validator) return "stale";
      for (const task of tasks.values()) {
        if (task.issueId !== id) continue;
        if (action === "delete") tasks.delete(task.id);
        else if (action === "resolve" && task.status === "queued")
          tasks.set(task.id, {
            ...task,
            revision: task.revision + 1,
            status: "cancelled",
            updatedAt: clock().toISOString(),
            message: "Issue resolved.",
          });
      }
      issues =
        action === "delete"
          ? issues.filter((issue) => issue.id !== id)
          : updateStatus(
              issues,
              id,
              action === "resolve" ? "resolved" : "unresolved",
            );
      return "confirmed";
    },
    async retryDelivery(id): Promise<WebhookRedrive> {
      const entry = issues.some((item) => item.id === 42)
        ? detailFor(42).deliveries.find((item) => item.id === id)
        : undefined;
      if (!entry) throw new ApiRequestError(404, "Delivery not found");
      if (
        entry.state !== "dead_letter" ||
        entry.redrives.some((item) => item.state === "pending")
      )
        throw new ApiRequestError(409, "Delivery cannot be retried");
      const receipt: WebhookRedrive = {
        id: id + 1,
        deliveryId: `fixture-redrive-${String(id)}`,
        originalOutboxId: id,
        state: "pending",
        attempts: 0,
        requestedAt: demoClock().toISOString(),
        attemptedAt: null,
        lastError: null,
      };
      redrives.set(id, receipt);
      return receipt;
    },
    eventDownload(rowId) {
      const issue = requiredIssue(issues, Math.floor(rowId / 1_000));
      const occurrence = occurrenceFor(issue.id, rowId);
      return {
        filename: `event-${occurrence.id}.json`,
        createBlob: async () =>
          new Blob([JSON.stringify(eventFor(issue, occurrence).normalized)], {
            type: "application/json",
          }),
      };
    },
    issueDownload(id) {
      const issue = requiredIssue(issues, id);
      return {
        filename: `issue-${String(id)}.ndjson.gz`,
        async createBlob() {
          const records = occurrencesFor(id)
            .toReversed()
            .map(
              (occurrence) =>
                `${JSON.stringify(eventFor(issue, occurrence).normalized)}\n`,
            );
          const compressed = new Blob(records)
            .stream()
            .pipeThrough(new CompressionStream("gzip"));
          return new Blob([await new Response(compressed).arrayBuffer()], {
            type: "application/gzip",
          });
        },
      };
    },
  };
}

function makeIssue(
  id: number,
  projectIndex: number,
  title: string,
  highestLevel: IssueListItem["highestLevel"],
  occurrenceCount: number,
  minutesAgo = 2,
  status: IssueStatus = "unresolved",
): IssueListItem {
  const lastSeen = new Date(
    Date.UTC(2026, 6, 30, 11, 58) - minutesAgo * 60_000,
  ).toISOString();
  const firstSeen = occurrenceTime(lastSeen, occurrenceCount - 1);
  return {
    id,
    project: projects[projectIndex] ?? projects[0]!,
    title,
    status,
    generation: 1,
    count: occurrenceCount,
    occurrenceCount,
    matchingCount: occurrenceCount,
    firstSeen,
    lastSeen,
    lastReceivedAt: new Date(Date.parse(lastSeen) + 1_000).toISOString(),
    highestLevel,
    resolvedAt: status === "resolved" ? lastSeen : null,
    createdAt: firstSeen,
    updatedAt: lastSeen,
  };
}

interface OccurrenceMatch {
  readonly issue: IssueListItem;
  readonly event: EventSummary;
}

function filterOccurrences(
  issues: readonly IssueListItem[],
  filters: URLSearchParams,
): readonly OccurrenceMatch[] {
  const projects = filters.getAll("project");
  const statuses = filters.getAll("status");
  const releases = filters.getAll("release");
  const environments = filters.getAll("environment");
  const services = filters.getAll("service");
  const levels = filters.getAll("level");
  const from = filters.get("from");
  const to = filters.get("to");
  const query = filters.get("query")?.trim().toLowerCase() ?? "";
  return issues.flatMap((issue) => {
    if (
      (filters.has("issueId") && String(issue.id) !== filters.get("issueId")) ||
      (projects.length > 0 &&
        !projects.includes(issue.project.slug) &&
        !projects.includes(issue.project.id)) ||
      (statuses.length > 0 && !statuses.includes(issue.status))
    )
      return [];
    return occurrencesFor(issue.id)
      .filter(
        (event) =>
          includesNullable(releases, event.release) &&
          includesNullable(services, event.service) &&
          (environments.length === 0 ||
            environments.includes(event.environment)) &&
          (levels.length === 0 || levels.includes(event.level)) &&
          (from === null || event.occurredAt >= from) &&
          (to === null || event.occurredAt <= to) &&
          (query.length === 0 ||
            [
              issue.title,
              event.title,
              event.message,
              event.exceptionType,
              event.culprit,
            ].some((value) => value?.toLowerCase().includes(query) === true)),
      )
      .map((event) => ({ issue, event }));
  });
}

function includesNullable(
  values: readonly string[],
  value: string | null,
): boolean {
  return (
    values.length === 0 ||
    values.includes(nullableQueryValue(value)) ||
    (value !== null && values.includes(value))
  );
}

function facetsFor(items: readonly OccurrenceMatch[]): Facets {
  return {
    project: aggregate(
      items.map(({ issue, event }) => ({ ...event, issue })),
      (item) => item.issue.project.slug,
    ).map((item) => ({
      ...item,
      label:
        projects.find((project) => project.slug === item.value)?.name ??
        item.label,
    })),
    release: aggregate(
      items.map(({ event }) => event),
      (item) => item.release,
      "release",
    ),
    environment: aggregate(
      items.map(({ event }) => event),
      (item) => item.environment,
    ),
    service: aggregate(
      items.map(({ event }) => event),
      (item) => item.service,
      "service",
    ),
    level: aggregate(
      items.map(({ event }) => event),
      (item) => item.level,
    ),
    status: aggregate(
      items.map(({ issue, event }) => ({ ...event, status: issue.status })),
      (item) => item.status,
    ),
  };
}

function aggregate<Event extends EventSummary>(
  events: readonly Event[],
  valueFor: (event: Event) => string | null,
  nullable?: "release" | "service",
) {
  const groups = new Map<string | null, { count: number; lastSeen: string }>();
  for (const event of events) {
    const value = valueFor(event);
    const group = groups.get(value);
    groups.set(value, {
      count: (group?.count ?? 0) + 1,
      lastSeen:
        group !== undefined && group.lastSeen > event.occurredAt
          ? group.lastSeen
          : event.occurredAt,
    });
  }
  return [...groups].map(([value, group]) => ({
    ...group,
    value,
    queryValue:
      nullable === undefined ? (value ?? "") : nullableQueryValue(value),
    label: value ?? (nullable === "release" ? "Unknown version" : null),
  }));
}

function nullableQueryValue(value: string | null): string {
  if (value === null) return "~v1:n";
  const bytes = Array.from(new TextEncoder().encode(value), (byte) =>
    String.fromCharCode(byte),
  ).join("");
  return `~v1:s:${btoa(bytes).replaceAll("+", "-").replaceAll("/", "_").replace(/=+$/u, "")}`;
}

function paginate<T>(
  items: readonly T[],
  cursor: string | null,
  limit: number,
) {
  const start = cursor === null ? 0 : Number(cursor);
  const end = start + limit;
  return {
    items: items.slice(start, end),
    nextCursor: end < items.length ? String(end) : null,
  };
}

function serviceFor(issue: Pick<IssueListItem, "project" | "id">): string {
  if (issue.project.slug === "billing-portal") return "billing-api";
  if (issue.project.slug === "website") return "web-app";
  if (issue.id === 45) return "checkout-worker";
  return issue.id === 42 ? "gateway-service" : "whatsapp-service";
}

function occurrencesFor(issueId: number): readonly EventSummary[] {
  return seedOccurrences.get(issueId) ?? [];
}

function occurrenceFor(issueId: number, rowId: number): EventSummary {
  const event = occurrencesFor(issueId).find((item) => item.rowId === rowId);
  if (event === undefined) throw new Error("Fixture occurrence not found");
  return event;
}

function occurrenceTime(lastSeen: string, offset: number): string {
  return new Date(Date.parse(lastSeen) - offset * 25 * 60_000).toISOString();
}

function makeOccurrences(issue: IssueListItem): readonly EventSummary[] {
  const currentRelease =
    issue.project.slug === "website" ? "web-2026.07.30" : "2026.07.30-a";
  return Array.from({ length: issue.occurrenceCount }, (_, offset) => {
    const variant = issue.id === 41 ? offset % 3 : 0;
    const occurredAt = occurrenceTime(issue.lastSeen, offset);
    return {
      id: `fixture-${String(issue.id)}-${String(offset)}`,
      rowId: issue.id * 1_000 + offset,
      issueId: issue.id,
      projectId: Number(issue.project.id),
      projectSlug: issue.project.slug,
      issueGeneration: 1,
      environment: issue.id === 45 ? "staging" : "production",
      release:
        variant === 1 ? "2026.07.29-b" : variant === 2 ? null : currentRelease,
      service: variant === 1 ? "worker-service" : serviceFor(issue),
      level: issue.highestLevel,
      platform: "node",
      title: issue.title,
      message: "The operation did not complete successfully.",
      exceptionType: issue.title.split(":")[0] ?? "Error",
      culprit: issue.id === 45 ? "settleInvoice" : "processRequest",
      occurredAt,
      receivedAt: new Date(Date.parse(occurredAt) + 1_000).toISOString(),
      requestId: `req-${String(issue.id)}-${String(offset)}`,
      traceId: null,
      taskId: null,
      truncated: false,
    };
  });
}

function eventFor(issue: IssueListItem, occurrence: EventSummary): EventDetail {
  const query = `{environment="${occurrence.environment}",service="${occurrence.service ?? ""}"} |= "${occurrence.requestId}"`;
  return {
    ...occurrence,
    id: occurrence.rowId,
    eventId: occurrence.id,
    logLocator: {
      confidence: "exact_identifier",
      query,
      grafanaUrl: null,
      from: new Date(Date.parse(occurrence.occurredAt) - 120_000).toISOString(),
      to: new Date(Date.parse(occurrence.occurredAt) + 120_000).toISOString(),
      criteria: {
        environment: occurrence.environment,
        service: occurrence.service,
        identifier: { kind: "requestId", value: occurrence.requestId ?? "" },
        message: occurrence.message,
      },
      explanation:
        "Matches the request identifier within a four-minute log window.",
    },
    normalized: {
      id: occurrence.id,
      occurredAt: occurrence.occurredAt,
      receivedAt: occurrence.receivedAt,
      level: occurrence.level,
      title: occurrence.title,
      message: occurrence.message,
      exception: {
        type: occurrence.exceptionType,
        value: issue.title,
        mechanism: { handled: true },
        frames: [
          {
            filename: "node_modules/framework/router.js",
            function: "dispatch",
            lineno: 88,
            in_app: false,
          },
          {
            filename: "src/workflows/process-request.ts",
            function: "processRequest",
            lineno: 42,
            colno: 17,
            in_app: true,
          },
          {
            filename:
              issue.id === 45
                ? "src/checkout/settle.ts"
                : "src/routes/webhook.ts",
            function: issue.id === 45 ? "settleInvoice" : "handleWebhook",
            lineno: 119,
            colno: 9,
            in_app: true,
          },
        ],
      },
      breadcrumbs: Array.from({ length: 9 }, (_, index) => ({
        timestamp: new Date(
          Date.parse(occurrence.occurredAt) - (9 - index) * 5_000,
        ).toISOString(),
        category: index % 2 === 0 ? "request" : "app",
        message:
          index === 8
            ? "POST /webhooks/message"
            : `Processing step ${String(index + 1)}`,
      })),
      tags: { region: "home-dev", runtime: "node" },
      release: occurrence.release,
      environment: occurrence.environment,
      serverName: occurrence.service,
      platform: occurrence.platform,
      requestId: occurrence.requestId,
      payload: {
        contexts: { runtime: { name: "node", version: "22.23.2" } },
        extras: { operation: "process request", authorization: "[REDACTED]" },
      },
      payloadBytes: 2_048,
      truncated: false,
      truncationReasons: [],
    },
  };
}

function updateStatus(
  items: readonly IssueListItem[],
  id: number,
  status: IssueStatus,
) {
  requiredIssue(items, id);
  return items.map((issue) =>
    issue.id === id
      ? {
          ...issue,
          status,
          updatedAt: new Date(
            Math.max(demoClock().getTime(), Date.parse(issue.updatedAt) + 1),
          ).toISOString(),
          resolvedAt: status === "resolved" ? demoClock().toISOString() : null,
        }
      : issue,
  );
}

function requiredIssue(items: readonly IssueListItem[], id: number) {
  const issue = items.find((item) => item.id === id);
  if (issue === undefined) throw new ApiRequestError(404, "Issue not found");
  return issue;
}
