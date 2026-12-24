import type { EventDetail, OperatorApi } from "../api/client.js";
import type { HistoryPage, OperatorIssue } from "../api/operator-contract.js";
import { operatorParams } from "../issue-query.js";
export interface EventTargetRef {
  project: string;
  issueId: number;
  eventId: string;
}
export type EventTarget = Omit<EventTargetRef, "eventId"> & {
  eventId?: string;
};
export type OccurrenceTarget = EventTarget & { taskId?: number };
export interface Occurrence {
  group: OperatorIssue;
  history: HistoryPage;
  event: EventDetail | null;
  params: URLSearchParams;
}
const slug = /^[a-zA-Z0-9._-]{1,128}$/u;
const unsafe = /[\p{Cc}\p{Bidi_Control}]/u;
export function validTarget(value: EventTarget) {
  return (
    value &&
    slug.test(value.project) &&
    Number.isSafeInteger(value.issueId) &&
    value.issueId > 0 &&
    (value.eventId === undefined ||
      (typeof value.eventId === "string" &&
        !!value.eventId.trim() &&
        value.eventId.length <= 1024 &&
        !unsafe.test(value.eventId)))
  );
}
export function webLink(origin: URL, target: EventTarget): URL {
  if (
    !validTarget(target) ||
    origin.protocol !== "https:" ||
    (!origin.hostname.endsWith(".ts.net") &&
      origin.origin !== "https://sentrybox.intexuraos.cloud") ||
    origin.username ||
    origin.password ||
    origin.pathname !== "/" ||
    origin.search ||
    origin.hash
  )
    throw new Error("Invalid console link");
  const link = new URL("/", origin);
  link.searchParams.set("project", target.project);
  link.searchParams.set("issue", String(target.issueId));
  if (target.eventId) link.searchParams.set("event", target.eventId);
  return link;
}
export function matchesHistory(group: OperatorIssue, history: HistoryPage) {
  return (
    history.validator === group.groupValidator &&
    history.retainedCount === group.issue.occurrenceCount &&
    history.items.every(
      (row) =>
        row.issueId === group.issue.id &&
        row.projectSlug === group.issue.project.slug &&
        String(row.projectId) === group.issue.project.id,
    )
  );
}
export async function openOccurrence(
  api: Pick<
    OperatorApi,
    "getOperatorIssue" | "operatorHistory" | "getIssueEvent"
  >,
  target: OccurrenceTarget,
  filters: string,
  signal: AbortSignal,
): Promise<Occurrence> {
  if (
    !validTarget(target) ||
    (target.taskId !== undefined &&
      (!target.eventId ||
        !Number.isSafeInteger(target.taskId) ||
        target.taskId <= 0))
  )
    throw new Error("Invalid occurrence target");
  const local = new URLSearchParams(filters);
  const params = operatorParams(local, local.get("asOf") ?? undefined);
  for (const field of ["scope", "status", "sort", "issueId"])
    params.delete(field);
  params.set("project", target.project);
  params.set("limit", "30");
  params.set("mode", "all");
  if (target.eventId) params.set("anchor", target.eventId);
  for (let attempt = 0; attempt < 2; attempt++) {
    signal.throwIfAborted();
    const group = await api.getOperatorIssue(target.issueId, signal);
    if (
      group.issue.id !== target.issueId ||
      group.issue.project.slug !== target.project
    )
      throw new Error("This group does not belong to the requested project");
    const history = await api.operatorHistory(target.issueId, params, signal);
    signal.throwIfAborted();
    if (!matchesHistory(group, history)) continue;
    if (history.membership === "missing" || !history.selectedId)
      return { group, history, event: null, params };
    const chosen = target.eventId ?? history.selectedId;
    const source = history.items.find((row) => row.id === chosen);
    if (!source || history.selectedId !== chosen) continue;
    const event =
      target.taskId === undefined
        ? await api.getIssueEvent(target.issueId, chosen, signal)
        : await api.getIssueEvent(
            target.issueId,
            chosen,
            signal,
            target.taskId,
          );
    signal.throwIfAborted();
    if (!event)
      return {
        group,
        history: { ...history, membership: "missing" },
        event: null,
        params,
      };
    if (
      event.eventId === chosen &&
      event.id === source.rowId &&
      event.issueId === target.issueId &&
      String(event.projectId) === group.issue.project.id &&
      event.issueGeneration === source.issueGeneration &&
      event.environment === source.environment &&
      event.service === source.service &&
      event.release === source.release &&
      event.occurredAt === source.occurredAt &&
      event.receivedAt === source.receivedAt
    ) {
      return { group, history, event, params };
    }
  }
  throw new Error(
    "The group changed or could not be verified. Retry the full read.",
  );
}
