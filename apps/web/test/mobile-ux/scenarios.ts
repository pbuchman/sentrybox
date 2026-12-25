import type {
  EventSummary,
  IssueListItem,
  OperatorApi,
} from "../../src/api/client.js";
import { createFixtureApi } from "../../src/api/fixture-api.js";
import {
  fixtureReads,
  fixtureValidator,
} from "../../src/api/fixture-operator.js";
import {
  operatorIssue,
  type OperatorRow,
} from "../../src/api/operator-contract.js";
import {
  parseDashboard,
  type DashboardBucket,
  type DashboardIssue,
} from "../../src/api/dashboard.js";
import { emptyLibrary, type Library } from "../../src/api/library.js";
import { archiveKey, saveAndroidArchive } from "../../src/local-archive.js";
import type { OperatorContext } from "../../src/mobile/account.js";
import {
  initialDeviceScope,
  rememberScope,
  selection,
  writeScope,
} from "../../src/mobile/scope.js";
import { mobileBridge, type MobileBridge } from "../../src/mobile/transport.js";

import {
  v21Actions,
  v21Frames,
  v21Library,
  v21Now,
  v21Projects,
  v21Scenarios,
} from "./v21.js";

export const scenarioIds: readonly string[] = [
  ...v21Scenarios,
  "S1",
  "S2",
  "S2-extended",
  "S2-removed",
  "S3",
  "S3-hidden",
  "S4",
  "S4-legacy",
  "S4-zero",
  "S4-one",
  "S4-singles",
  "S4-recent",
  "S5-waiting",
  "S5-quiet",
  "S5-unknown",
  "S5-paused",
  "S5-first",
  "S5-refresh",
  "S5-race",
  "S5-catalogue",
  "S5-library",
  "S6",
  "S6-live",
  "S6-midnight",
  "S6-delayed",
  "S6-skew",
  "S6-title",
  "S6-service",
  "S6-staging",
  "S6-newer",
  "S7-first",
  "S7",
];
const minute = 60000,
  day = 1440 * minute;
const iso = (ms: number) => new Date(ms).toISOString();
const delay = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));
function accountFor(id: string) {
  if (!scenarioIds.includes(id)) throw new Error("Unknown QA scenario");
  return "qa-" + id;
}
const libraryKey = (account: string) => "qa.library." + account;
const datasetMinuteKey = (account: string) => "qa.dataset-minute." + account;
const floorMinute = (ms: number) => Math.floor(ms / minute) * minute;
const group41CreatedAt = "2026-01-01T00:00:00.000Z";
const quietSnapshot = (id: string) => id === "V21" || id === "V21-loading";
export function seedScenario(id: string) {
  const key = accountFor(id);
  if (v21Scenarios.includes(id)) {
    writeScope(key, { ...initialDeviceScope(), lastSet: ["A", "C", "D"] });
    const hidden = quietSnapshot(id)
      ? dataset(id, v21Now)
          .issues.filter((row) => row.id === 317)
          .map(archiveKey)
      : [];
    saveAndroidArchive(key, hidden);
    localStorage.removeItem(libraryKey(key));
    return;
  }
  if (!id.startsWith("S6"))
    localStorage.setItem(
      datasetMinuteKey(key),
      String(floorMinute(Date.now())),
    );
  const slugs = id.startsWith("S2")
    ? ["C"]
    : id.startsWith("S3")
      ? ["A", "B"]
      : ["A"];
  writeScope(
    key,
    id.startsWith("S7")
      ? initialDeviceScope()
      : rememberScope(initialDeviceScope(), selection(slugs)!),
  );
  saveAndroidArchive(
    key,
    id === "S3-hidden"
      ? [
          archiveKey({
            id: 41,
            project: catalogue(id)[0]!,
            generation: 2,
            createdAt: group41CreatedAt,
            status: "unresolved",
          }),
        ]
      : [],
  );
  localStorage.removeItem(libraryKey(key));
}
function catalogue(id: string) {
  const names = v21Scenarios.includes(id)
    ? v21Projects
    : [
        "Librus Calendar PROD",
        "Librus Calendar DEV",
        "IntexuraOS Backend",
        "IntexuraOS Web",
        "Dudu Home Routebook Backend",
        "Multi Device Context API",
      ];
  if (id === "S2-extended")
    names.push(
      "X".repeat(80),
      "Customer service integration Europe",
      "Customer service integration America",
      "Calendar PRODUCTION",
      "Łódź 🟢 API",
      ...Array.from({ length: 12 }, (_, i) => "Test project " + (i + 12)),
    );
  return names
    .map((name, i) => ({
      name,
      id: String(i + 1),
      slug: String.fromCharCode(65 + i),
      enabled: i !== 11,
    }))
    .filter((p) => id !== "S2-removed" || p.slug !== "C");
}
function dataset(id: string, t: number, newer = false) {
  const projects = catalogue(id);
  const design = v21Scenarios.includes(id);
  const issues: IssueListItem[] = [];
  const groups = new Map<number, EventSummary[]>();
  const events = (n: number) => groups.get(n) ?? [];
  function group(
    n: number,
    slug: string,
    environment: string,
    ages: number[],
    status: IssueListItem["status"] = "unresolved",
    title = "Sync failed " + n,
    service = id === "S6-service" ? null : "librus-sync",
  ) {
    const project = projects.find((p) => p.slug === slug)!;
    const generation = n === 41 ? 2 : 1;
    const rows = ages
      .map((age, i): EventSummary => {
        const time = iso(t - age * minute);
        return {
          id:
            design && n === 319 && i === 0
              ? "9f8c0000000000000000000000003a1b"
              : "e" + (age < 0 ? 310 : n) + (i && age >= 0 ? "-" + i : ""),
          rowId: n * (design ? 1000 : 100) + i + 1,
          issueId: n,
          projectId: Number(project.id),
          projectSlug: slug,
          issueGeneration: generation,
          environment,
          release: "1.0",
          service,
          level: "error",
          platform: null,
          title,
          message: title,
          exceptionType: null,
          culprit: null,
          occurredAt: time,
          receivedAt: time,
          requestId: null,
          traceId: null,
          taskId: null,
          truncated: false,
        };
      })
      .sort((a, b) => b.receivedAt.localeCompare(a.receivedAt));
    const firstSeen = rows.at(-1)!.receivedAt,
      lastSeen = rows[0]!.receivedAt;
    groups.set(n, rows);
    issues.push({
      id: n,
      project,
      title,
      status,
      generation,
      count: rows.length,
      occurrenceCount: rows.length,
      matchingCount: rows.length,
      firstSeen,
      lastSeen,
      lastReceivedAt: lastSeen,
      highestLevel: "error",
      resolvedAt: status === "resolved" ? lastSeen : null,
      createdAt: n === 41 ? group41CreatedAt : firstSeen,
      updatedAt: lastSeen,
    });
  }
  if (design) {
    // Different reference screens use different snapshots. In the quiet
    // snapshot all three groups belong to C; in the list snapshot #317
    // belongs to B and is recent, so it sorts first under last-desc.
    const quiet = quietSnapshot(id);
    const ages = (count: number, age: number) =>
      Array.from({ length: count }, (_, index) => age + index);
    group(
      319,
      "C",
      "prod",
      ages(id === "V21-history" ? 128 : 2, 2880),
      "unresolved",
      "linear-agent generateTitle failed",
      "code-agent",
    );
    group(
      318,
      "C",
      "prod",
      ages(12, 2890),
      "unresolved",
      "Webhook delivery timed out",
      "webhook-service",
    );
    group(
      317,
      quiet ? "C" : "B",
      "prod",
      ages(7, quiet ? 2910 : 14),
      "unresolved",
      "Failed to sync repository metadata",
      "code-agent",
    );
    // Only one occurrence above falls exactly on the previous day's start.
    if (quiet) group(316, "C", "prod", ages(20, 1800), "resolved");
  } else if (id.startsWith("S3")) {
    group(41, "A", "prod", [30, 31, 32], "unresolved", "Connection timed out");
    group(42, "B", "dev", [10], "unresolved", "Connection timed out");
    group(43, "A", "prod", [2880, 4320]);
    group(44, "A", "staging", [20, 21, 22, 23, 24, 25, 26], "resolved");
    group(45, "B", "dev", [40, 41], "resolved");
    group(46, "B", "dev", [50], "resolved");
  } else if (id.startsWith("S4")) {
    for (let i = 0; i < 6; i++)
      group(
        51 + i,
        "A",
        "prod",
        id === "S4-singles" ? [10 + i] : [10 + i, 20 + i],
      );
    if (id === "S4-one") group(57, "A", "prod", [1, 2, 3], "resolved");
    if (id === "S4-singles") {
      group(57, "A", "prod", [1], "resolved");
      group(59, "A", "prod", [2], "resolved");
    }
    if (id === "S4-recent") group(57, "A", "prod", [1], "resolved");
    if (!["S4-zero", "S4-singles"].includes(id))
      group(58, "A", "prod", [1500], "resolved");
  } else if (id === "S5-quiet") group(300, "A", "prod", [3000], "resolved");
  else if (!["S5-waiting", "S5-unknown", "S5-paused"].includes(id)) {
    group(
      309,
      "A",
      id === "S6-staging" ? "staging" : "prod",
      newer ? [119, -1] : [id === "S6-midnight" ? 2 : 119],
      "unresolved",
      "Librus discovery connection failed — " +
        (id === "S6-title" ? "permission denied" : "connection failure"),
    );
    group(307, "A", "prod", [1500], "resolved");
    group(308, "A", "prod", [1800], "resolved");
    if (id === "S5-race") group(401, "B", "dev", [5]);
  }
  const data = { projects, issues, events };
  return { ...data, actions: design ? v21Actions(id, data) : null };
}
type Match = { issue: IssueListItem; event: EventSummary };
function aggregate(
  items: readonly Match[],
  key: "project" | "status" | "level" | "release" | "service" | "environment",
) {
  const values = new Map<string | null, { count: number; lastSeen: string }>();
  for (const { issue, event } of items) {
    const value =
      key === "project"
        ? issue.project.slug
        : key === "status"
          ? issue.status
          : event[key];
    const prior = values.get(value);
    values.set(value, {
      count: (prior?.count ?? 0) + 1,
      lastSeen:
        prior && prior.lastSeen > event.receivedAt
          ? prior.lastSeen
          : event.receivedAt,
    });
  }
  return [...values].map(([value, data]) => ({
    ...data,
    value,
    label: value,
    queryValue: value ?? "~v1:n",
  }));
}
function facets(items: readonly Match[]) {
  return {
    project: aggregate(items, "project"),
    status: aggregate(items, "status"),
    release: aggregate(items, "release"),
    service: aggregate(items, "service"),
    level: aggregate(items, "level"),
    environment: aggregate(items, "environment"),
  };
}
function cause(issue: IssueListItem, from: string, asOf: string) {
  if (issue.status === "resolved") return;
  if (
    issue.generation > 1 &&
    issue.lastReceivedAt >= from &&
    issue.lastReceivedAt < asOf
  )
    return "regressed";
  if (issue.createdAt >= from && issue.createdAt < asOf) return "created";
  return;
}
function readsFor(
  data: ReturnType<typeof dataset>,
  asOf: string,
  input: URLSearchParams,
) {
  // The fixture reader implements cursors, history, validators and ordinary filters.
  // Apply dashboard-only filters here. Received and occurred times match in QA.
  const params = new URLSearchParams(input);
  const attention = params.get("attention");
  params.delete("attention");
  params.delete("activity");
  const reads = fixtureReads({
    projects: data.projects,
    issues: () =>
      data.actions
        ? data.issues.map((issue) => {
            const assigned = data.actions?.assigned.get(issue.id);
            return assigned
              ? { ...issue, dot: { id: assigned.id, status: assigned.status } }
              : issue;
          })
        : data.issues,
    events: data.events,
    facets,
    clock: () => new Date(asOf),
    filter(issues, filters) {
      const from = filters.get("from") ?? "",
        to = filters.get("to") ?? asOf;
      const includes = (key: string, value: string | null) =>
        !filters.has(key) || filters.has(key, value ?? "~v1:n");
      const query = filters.get("query")?.trim().toLowerCase() ?? "";
      return issues.flatMap((issue) => {
        if (
          !includes("project", issue.project.slug) ||
          !includes("status", issue.status) ||
          (attention && cause(issue, from, to) !== attention)
        )
          return [];
        return data
          .events(issue.id)
          .filter(
            (e) =>
              e.receivedAt >= from &&
              e.receivedAt < to &&
              includes("environment", e.environment) &&
              includes("service", e.service) &&
              includes("release", e.release) &&
              includes("level", e.level) &&
              e.title.toLowerCase().includes(query),
          )
          .map((event) => ({ issue, event }));
      });
    },
  });
  return { params, reads };
}
function ranked(row: OperatorRow): DashboardIssue {
  const {
    id,
    generation,
    createdAt,
    status,
    title,
    matchingLevel,
    matchingCount,
    matchingEventId,
    lastMatchingAt,
  } = row;
  return {
    id,
    generation,
    createdAt,
    status,
    title,
    matchingLevel,
    matchingCount,
    matchingEventId,
    lastMatchingAt,
    ...(row.dot && { dot: row.dot }),
    project: row.project.slug,
    environment: row.source.environment,
    service: row.source.service,
  };
}
async function dashboard(
  data: ReturnType<typeof dataset>,
  asOf: string,
  input: URLSearchParams,
  signal: AbortSignal,
  legacy: boolean,
) {
  const t = Date.parse(asOf),
    from = iso(t - day),
    previous = iso(t - 2 * day);
  const buckets = new Map<string, DashboardBucket>();
  const bins = Array<number>(24).fill(0);
  for (const issue of data.issues) {
    const project = issue.project.slug;
    if (input.get("scope") !== "all" && !input.has("project", project))
      continue;
    // Every QA group has one environment.
    const events = data.events(issue.id),
      environment = events[0]!.environment;
    if (input.has("environment") && !input.has("environment", environment))
      continue;
    const key = project + "/" + environment;
    const bucket: DashboardBucket = buckets.get(key) ?? {
      project,
      environment,
      open: 0,
      created: 0,
      regressed: 0,
      events: 0,
      ...(legacy ? {} : { previousEvents: 0 }),
    };
    if (issue.status === "unresolved") bucket.open++;
    const reason = cause(issue, from, asOf);
    if (reason) bucket[reason]++;
    for (const event of events) {
      const time = event.receivedAt;
      if (time >= asOf) continue;
      if (time >= from) {
        bucket.events++;
        const bin = Math.floor((Date.parse(time) - t + day) / 3600000);
        bins[bin] = (bins[bin] ?? 0) + 1;
      } else if (!legacy && time >= previous)
        bucket.previousEvents = (bucket.previousEvents ?? 0) + 1;
    }
    buckets.set(key, bucket);
  }
  const { reads, params } = readsFor(data, asOf, input);
  params.set("window", "24h");
  const { items } = await reads.operatorIssues(params, signal);
  const priority = items
    .flatMap((row) => {
      const reason = cause(row, from, asOf);
      return reason ? [{ ...ranked(row), cause: reason }] : [];
    })
    .sort(
      (a, b) =>
        Number(b.environment === "prod") - Number(a.environment === "prod"),
    )
    .slice(0, 5);
  const frequent = [...items]
    .sort((a, b) => b.matchingCount - a.matchingCount)
    .slice(0, 5)
    .map(ranked);
  return parseDashboard(
    {
      v: 1,
      asOf,
      from,
      rows: [...buckets.values()],
      bins,
      recent: items.slice(0, 5),
      ...(legacy ? {} : { priority, frequent }),
    },
    input,
  );
}
function unsupported(): never {
  throw new Error("Unavailable in offline QA");
}
function nativePort(id: string): MobileBridge {
  const notifications = id === "V21-notifications";
  const native =
    typeof window !== "undefined" && "Capacitor" in window
      ? mobileBridge()
      : null;
  return {
    addListener: (event, handler) =>
      event === "back" && native
        ? native.addListener(event, handler)
        : { remove: async () => {} },
    checkUpdate: async () =>
      id === "V21-updates"
        ? {
            currentVersion: "0.1.5",
            configured: true,
            candidate: { version: "0.1.6", versionCode: 7, size: 2_097_152 },
          }
        : {
            currentVersion: "QA",
            configured: false,
            candidate: null,
          },
    pushStatus: async () => ({
      configured: notifications,
      supported: notifications,
      allowed: notifications,
      optedIn: false,
      registered: false,
    }),
    pendingAlert: async () => ({ id: null }),
    probe: unsupported,
    downloadUpdate: unsupported,
    cancelUpdate: unsupported,
    installUpdate: unsupported,
    configurePush: unsupported,
    notificationSettings: unsupported,
    finishAlert: unsupported,
    openWeb: async () => unsupported(),
    signIn: unsupported,
    cancelLogin: unsupported,
    getSession: unsupported,
    signOut: unsupported,
    request: unsupported,
  };
}
export function createScenario(id: string, now: number): OperatorContext {
  const accountKey = accountFor(id);
  const design = v21Scenarios.includes(id);
  const notifications = id === "V21-notifications";
  const t = design ? v21Now : floorMinute(now);
  // A resumed drilldown can still carry the original dashboard's asOf.
  const seededMinute =
    design || id.startsWith("S6")
      ? NaN
      : Number(localStorage.getItem(datasetMinuteKey(accountKey)) ?? NaN);
  const data = dataset(id, Number.isFinite(seededMinute) ? seededMinute : t);
  // Only the detail API has seen the subsequent delivery, after the pinned list read.
  const detail = id === "S6-newer" || id === "S6" ? dataset(id, t, true) : data;
  const start = Date.now();
  const serverTime = () =>
    iso(design ? t : t + Math.max(0, Date.now() - start));
  const fixture = createFixtureApi(() => new Date(t));
  let dashboards = 0,
    catalogues = 0,
    libraries = 0;
  const refreshCase = id === "S5-catalogue" || id === "S5-library";
  const api: OperatorApi = {
    ...fixture,
    createProject: unsupported,
    listIssues: unsupported,
    getFacets: unsupported,
    projectCounts: unsupported,
    getIssue: unsupported,
    listIssueEvents: unsupported,
    getEvent: unsupported,
    mutateIssue: data.actions?.mutateIssue ?? unsupported,
    retryDelivery: unsupported,
    eventDownload: unsupported,
    issueDownload: unsupported,
    async listProjects(signal) {
      const n = ++catalogues;
      if (refreshCase && n === 2) await delay(1000);
      signal.throwIfAborted();
      if (id === "S5-catalogue" && n === 2)
        throw new Error("Catalogue unavailable");
      if (refreshCase && n === 3)
        data.projects.push({
          id: "7",
          slug: "G",
          name: "New project",
          enabled: true,
        });
      return { items: [...data.projects], canCreate: false };
    },
    async getDashboard(params, signal) {
      const n = ++dashboards;
      if ((id === "S5-first" && n === 1) || (id === "S5-refresh" && n === 2))
        throw new Error("Offline");
      const wait =
        id === "V21-loading" ||
        (id === "S5-race" && params.get("project") === "A")
          ? 8000
          : id === "S6-delayed"
            ? 2000
            : 0;
      const [result] = await Promise.all([
        dashboard(data, serverTime(), params, signal, id === "S4-legacy"),
        wait ? delay(wait) : undefined,
      ]);
      return result;
    },
    async ingestState(projectId, signal) {
      signal.throwIfAborted();
      return id === "S5-unknown"
        ? "unknown"
        : data.issues.some((i) => i.project.id === projectId)
          ? "received"
          : "waiting";
    },
    async getSystemStatus() {
      const status = await fixture.getSystemStatus();
      return { ...status, ingest: { accepting: id !== "S5-paused" } };
    },
    async operatorIssues(input, signal) {
      const { reads, params } = readsFor(data, serverTime(), input);
      return reads.operatorIssues(params, signal);
    },
    async operatorHistory(n, input, signal) {
      // Live detail reads happen just after delivery. A pinned history keeps
      // its original upper bound, even in mode=all.
      const delivered = t + minute;
      const asOf =
        input.get("asOf") ??
        (detail === data
          ? serverTime()
          : iso(Math.max(delivered + 1, Date.parse(serverTime()))));
      const snapshot = Date.parse(asOf) <= delivered ? data : detail;
      const { reads, params } = readsFor(snapshot, asOf, input);
      const page = await reads.operatorHistory(n, params, signal);
      if (snapshot === detail) return page;
      // The detail endpoint validates against the current retained group.
      const current = await api.getOperatorIssue(n, signal);
      return {
        ...page,
        validator: current.groupValidator,
        retainedCount: current.issue.occurrenceCount,
      };
    },
    async getOperatorIssue(n, signal) {
      signal?.throwIfAborted();
      const issue = detail.issues.find((i) => i.id === n);
      if (!issue) throw new Error("Missing QA group");
      const events = detail.events(n);
      return operatorIssue(
        {
          issue: {
            ...issue,
            facets: facets(events.map((event) => ({ issue, event }))),
            deliveries: [],
          },
          dot: detail.actions?.assigned.get(n),
          groupValidator: await fixtureValidator(issue, events),
        },
        n,
      );
    },
    async getIssueEvent(n, eventId, signal) {
      signal?.throwIfAborted();
      const event = detail.events(n).find((e) => e.id === eventId);
      if (!event) return null;
      const { environment, service, message, receivedAt } = event;
      return {
        ...event,
        id: event.rowId,
        eventId,
        normalized: {
          ...event,
          ...(design &&
            n === 319 && {
              exception: { frames: v21Frames(event === detail.events(n)[0]) },
              tags: { environment, service },
            }),
        },
        logLocator: {
          confidence: "not_applicable",
          query: null,
          grafanaUrl: null,
          from: receivedAt,
          to: receivedAt,
          criteria: { environment, service, identifier: null, message },
          explanation: "Offline QA",
        },
      };
    },
  };
  // Mobile UX scenarios use their own groups, separate from the demo API.
  if (data.actions) api.dotmail = data.actions.dotmail;
  else delete api.dotmail;
  // S7 shares the web demo's projects, validators, exact events and in-memory
  // assignments. Consent is simulated here. Nothing opens the real console.
  const dot = id.startsWith("S7") ? createFixtureApi() : null;
  if (dot) {
    const mail = dot.dotmail!;
    const status = mail.status;
    const ready =
      id === "S7"
        ? mail
            .connect(1)
            .then(() =>
              mail.update(2, { recipient: "qa@dotmail.com", enabled: true }),
            )
        : null;
    mail.status = async (signal) => {
      await ready;
      return status(signal);
    };
  }
  const key = libraryKey(accountKey);
  return {
    api: dot ?? api,
    ...(dot && {
      async openDotmailSettings() {
        const mail = dot.dotmail!;
        const state = await mail.status(new AbortController().signal);
        await mail.connect(state!.bindingVersion);
      },
    }),
    native: nativePort(id),
    online: true,
    lastReadAt: design ? t : now,
    signOut: async () => unsupported(),
    profile: {
      accountKey,
      email: dot ? "alex@example.com" : "qa@example.invalid",
      ...(design && {
        instanceHost: "sentry.example.invalid",
        versionName: "1.2.0",
        versionCode: 42,
      }),
      expiresAt: iso(t + day),
    },
    request: async (url, options) => {
      if (
        url === "/api/mobile/subscriptions" &&
        (!options?.method || options.method === "GET")
      )
        return Response.json({
          enabled: notifications,
          available: notifications
            ? [
                { project: "C", environment: "prod" },
                { project: "C", environment: "staging" },
                { project: "E", environment: "dev" },
              ]
            : [],
          selected: [],
        });
      return unsupported();
    },
    library: {
      async loadLibrary(signal) {
        const n = ++libraries;
        if (refreshCase && n === 2) await delay(2000);
        signal?.throwIfAborted();
        if (id === "S5-library" && n === 2)
          throw new Error("Library unavailable");
        const raw = localStorage.getItem(key);
        if (raw) return JSON.parse(raw) as Library;
        if (design) return v21Library(id);
        if (refreshCase && n >= 3)
          return { ...emptyLibrary, favourites: ["D"] };
        return emptyLibrary;
      },
      async saveLibrary(next, signal) {
        signal?.throwIfAborted();
        const saved = { ...next, revision: next.revision + 1 };
        localStorage.setItem(key, JSON.stringify(saved));
        return saved;
      },
    },
  };
}
