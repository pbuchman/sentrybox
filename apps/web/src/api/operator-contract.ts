import type { DotDetail, DotSummary } from "./dotmail.js";
import type {
  ErrorLevel,
  EventSummary,
  Facets,
  IssueDetail,
  IssueListItem,
} from "./client.js";

export interface OperatorIssue {
  readonly dot?: DotDetail;
  readonly issue: IssueDetail;
  readonly groupValidator: string;
}

export interface OperatorRow extends IssueListItem {
  readonly dot?: DotSummary;
  readonly matchingEventId: string;
  readonly firstMatchingAt: string;
  readonly lastMatchingAt: string;
  readonly matchingLevel: ErrorLevel;
  readonly validator: string;
  readonly source: Pick<
    EventSummary,
    | "service"
    | "environment"
    | "release"
    | "exceptionType"
    | "title"
    | "culprit"
  >;
  readonly bins: readonly number[];
}
export interface IssuePage {
  readonly v: 1;
  readonly items: readonly OperatorRow[];
  readonly facets: Facets | null;
  readonly nextCursor: string | null;
  readonly serverTime: string;
  readonly asOf: string;
  readonly chartFrom: string;
  readonly chartTo: string;
  readonly from: string | null;
  readonly to: string | null;
  readonly revision: string;
}
export interface HistoryPage {
  readonly v: 1;
  readonly items: readonly EventSummary[];
  readonly olderCursor: string | null;
  readonly newerCursor: string | null;
  readonly olderId: string | null;
  readonly newerId: string | null;
  readonly firstId: string | null;
  readonly latestId: string | null;
  readonly selectedId: string | null;
  readonly membership: "matching" | "outside" | "missing" | "empty";
  readonly matchingCount: number;
  readonly retainedCount: number;
  readonly mode: "matching" | "all";
  readonly asOf: string;
  readonly validator: string;
}

function check(condition: unknown): asserts condition {
  if (!condition)
    throw new Error("Incompatible operator response. Refresh to try again.");
}
function record(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}
function nonempty(value: unknown): value is string {
  return typeof value === "string" && value.trim().length > 0;
}
function text(value: unknown) {
  return value === null || typeof value === "string";
}
function natural(n: unknown): n is number {
  return typeof n === "number" && Number.isSafeInteger(n) && n >= 0;
}
function positive(n: unknown): n is number {
  return natural(n) && n > 0;
}
function level(n: unknown) {
  return n === "warn" || n === "error" || n === "fatal";
}
function cursor(n: unknown) {
  return n === null || (nonempty(n) && n.length <= 2048);
}
function date(n: unknown): n is string {
  return (
    nonempty(n) &&
    Number.isFinite(Date.parse(n)) &&
    new Date(n).toISOString() === n
  );
}
export function validValidator(value: unknown): value is string {
  return nonempty(value) && /^"[A-Za-z0-9_-]{43}"$/u.test(value);
}
function issueFacet(value: unknown) {
  return (
    record(value) &&
    text(value.value) &&
    text(value.label) &&
    typeof value.queryValue === "string" &&
    positive(value.count) &&
    date(value.lastSeen)
  );
}

function delivery(value: unknown) {
  return (
    record(value) &&
    positive(value.id) &&
    nonempty(value.deliveryId) &&
    positive(value.generation) &&
    (value.cause === "created" || value.cause === "regressed") &&
    ["pending", "retry", "delivered", "dead_letter", "suppressed"].some(
      (state) => state === value.state,
    ) &&
    natural(value.attempts) &&
    (value.nextAttempt === null || date(value.nextAttempt)) &&
    text(value.lastError) &&
    date(value.createdAt) &&
    (value.deliveredAt === null || date(value.deliveredAt)) &&
    Array.isArray(value.redrives) &&
    value.redrives.every(
      (redrive: unknown) =>
        record(redrive) &&
        positive(redrive.id) &&
        nonempty(redrive.deliveryId) &&
        redrive.originalOutboxId === value.id &&
        ["pending", "delivered", "dead_letter"].some(
          (state) => state === redrive.state,
        ) &&
        natural(redrive.attempts) &&
        date(redrive.requestedAt) &&
        (redrive.attemptedAt === null || date(redrive.attemptedAt)) &&
        text(redrive.lastError),
    )
  );
}

export function operatorIssue(value: unknown, id: number): OperatorIssue {
  check(record(value) && validValidator(value.groupValidator));
  const { issue } = value;
  check(record(issue));
  const { project, facets } = issue;
  check(
    positive(issue.id) &&
      issue.id === id &&
      record(project) &&
      nonempty(project.id) &&
      /^[1-9]\d*$/u.test(project.id) &&
      positive(Number(project.id)) &&
      nonempty(project.name) &&
      nonempty(project.slug) &&
      typeof issue.title === "string" &&
      (issue.status === "unresolved" || issue.status === "resolved") &&
      positive(issue.generation) &&
      positive(issue.occurrenceCount) &&
      issue.count === issue.occurrenceCount &&
      level(issue.highestLevel) &&
      date(issue.firstSeen) &&
      date(issue.lastSeen) &&
      date(issue.lastReceivedAt) &&
      date(issue.createdAt) &&
      date(issue.updatedAt) &&
      (issue.resolvedAt === null || date(issue.resolvedAt)) &&
      record(facets) &&
      ["environment", "release", "service", "level"].every((key) => {
        const items = facets[key];
        return Array.isArray(items) && items.every(issueFacet);
      }) &&
      Array.isArray(issue.deliveries) &&
      issue.deliveries.every(delivery),
  );
  check(validDot(value.dot, true));
  return value as unknown as OperatorIssue;
}

export const validDotId = (id: unknown) =>
  typeof id === "string" &&
  /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/iu.test(
    id,
  );

export function validDot(value: unknown, detail = false) {
  if (record(value) && value.status === "unavailable")
    return Object.keys(value).length === 1;
  return (
    value === undefined ||
    (record(value) &&
      validDotId(value.id) &&
      (value.status === "assigned" || value.status === "unknown") &&
      (detail
        ? value.instructions === null ||
          (nonempty(value.instructions) && value.instructions.length <= 2000)
        : !("instructions" in value)))
  );
}

function source(s: unknown) {
  return (
    record(s) &&
    text(s.service) &&
    text(s.release) &&
    nonempty(s.environment) &&
    text(s.exceptionType) &&
    typeof s.title === "string" &&
    text(s.culprit)
  );
}
export function validRow(row: OperatorRow, params: URLSearchParams) {
  const project = row?.project;
  return (
    record(project) &&
    nonempty(project.id) &&
    /^[1-9]\d*$/u.test(project.id) &&
    Number.isSafeInteger(Number(project.id)) &&
    nonempty(project.name) &&
    nonempty(project.slug) &&
    (params.get("scope") === "all" ||
      params.getAll("project").includes(project.slug)) &&
    validDot(row.dot) &&
    positive(row.id) &&
    (!params.has("issueId") || params.get("issueId") === String(row.id)) &&
    (row.status === "unresolved" || row.status === "resolved") &&
    (!params.has("status") || params.get("status") === row.status) &&
    typeof row.title === "string" &&
    positive(row.generation) &&
    positive(row.count) &&
    positive(row.occurrenceCount) &&
    positive(row.matchingCount) &&
    row.matchingCount <= row.occurrenceCount &&
    nonempty(row.matchingEventId) &&
    date(row.createdAt) &&
    date(row.updatedAt) &&
    date(row.lastReceivedAt) &&
    (row.resolvedAt === null || date(row.resolvedAt)) &&
    date(row.firstSeen) &&
    date(row.lastSeen) &&
    date(row.firstMatchingAt) &&
    date(row.lastMatchingAt) &&
    row.firstMatchingAt <= row.lastMatchingAt &&
    level(row.highestLevel) &&
    level(row.matchingLevel) &&
    validValidator(row.validator) &&
    source(row.source) &&
    Object.keys(row.source).length === 6 &&
    Array.isArray(row.bins) &&
    row.bins.length === 24 &&
    row.bins.every(natural) &&
    row.bins.reduce((a, b) => a + b, 0) <= row.matchingCount
  );
}
function validFacets(facets: Facets | null) {
  if (!record(facets)) return false;
  return [
    "project",
    "environment",
    "service",
    "release",
    "level",
    "status",
  ].every((key) => {
    const values = facets[key];
    return (
      Array.isArray(values) &&
      values.every(
        (item: unknown) =>
          record(item) &&
          text(item.value) &&
          text(item.label) &&
          typeof item.queryValue === "string" &&
          natural(item.count),
      )
    );
  });
}
function page(value: unknown, params: URLSearchParams) {
  check(
    record(value) &&
      value.v === 1 &&
      date(value.asOf) &&
      (!params.has("asOf") || value.asOf === params.get("asOf")) &&
      Array.isArray(value.items) &&
      value.items.length <= Math.min(100, Number(params.get("limit") ?? 50)) &&
      value.items.every(record),
  );
}
export function issuePage(value: unknown, params: URLSearchParams): IssuePage {
  page(value, params);
  const p = value as IssuePage;
  check(
    date(p.serverTime) &&
      date(p.chartFrom) &&
      date(p.chartTo) &&
      p.chartFrom <= p.chartTo &&
      (p.from === null || date(p.from)) &&
      (p.to === null || date(p.to)) &&
      nonempty(p.revision) &&
      cursor(p.nextCursor) &&
      (params.has("cursor") ? p.facets === null : validFacets(p.facets)) &&
      p.items.every((row) => validRow(row, params)) &&
      new Set(p.items.map((row) => row.id)).size === p.items.length,
  );
  return p;
}
function event(item: EventSummary, id: number, slug: string) {
  return (
    item.issueId === id &&
    item.projectSlug === slug &&
    positive(item.projectId) &&
    positive(item.issueGeneration) &&
    positive(item.rowId) &&
    nonempty(item.id) &&
    source(item) &&
    level(item.level) &&
    date(item.occurredAt) &&
    date(item.receivedAt) &&
    typeof item.truncated === "boolean" &&
    [
      item.platform,
      item.message,
      item.requestId,
      item.traceId,
      item.taskId,
    ].every(text)
  );
}
export function historyPage(
  value: unknown,
  id: number,
  params: URLSearchParams,
): HistoryPage {
  page(value, params);
  const p = value as HistoryPage;
  const slug = params.get("project");
  const anchor = params.get("anchor");
  check(
    nonempty(slug) &&
      params.getAll("project").length === 1 &&
      !params.has("scope") &&
      (p.mode === "matching" || p.mode === "all") &&
      ["matching", "outside", "missing", "empty"].includes(p.membership) &&
      validValidator(p.validator) &&
      natural(p.matchingCount) &&
      natural(p.retainedCount) &&
      p.matchingCount <= p.retainedCount &&
      [p.firstId, p.latestId, p.olderId, p.newerId, p.selectedId].every(
        (item) => item === null || nonempty(item),
      ) &&
      cursor(p.newerCursor) &&
      cursor(p.olderCursor) &&
      p.items.every(
        (e) => event(e, id, slug) && e.projectId === p.items[0]?.projectId,
      ) &&
      new Set(p.items.map((e) => e.id)).size === p.items.length,
  );
  if (p.membership === "missing" || p.membership === "empty") {
    check(
      p.selectedId === null &&
        !p.items.length &&
        p.olderId === null &&
        p.newerId === null &&
        p.olderCursor === null &&
        p.newerCursor === null &&
        (p.membership === "missing"
          ? anchor !== null && p.mode === "all"
          : anchor === null && p.latestId === null && p.firstId === null),
    );
  } else {
    check(
      nonempty(p.selectedId) &&
        p.selectedId === (anchor ?? p.latestId) &&
        nonempty(p.latestId) &&
        nonempty(p.firstId) &&
        p.retainedCount > 0 &&
        (p.membership === "outside" ? p.mode === "all" : p.matchingCount > 0) &&
        (params.has("cursor") || p.items.some((e) => e.id === p.selectedId)),
    );
  }
  return p;
}
export function projectCounts(value: unknown): Record<string, number> {
  check(
    record(value) &&
      value.v === 1 &&
      record(value.counts) &&
      Object.entries(value.counts).every(
        ([key, n]) => nonempty(key) && natural(n),
      ),
  );
  return value.counts as Record<string, number>;
}
