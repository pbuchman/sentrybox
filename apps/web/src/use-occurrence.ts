import { useLayoutEffect, useRef, useState } from "react";
import {
  ApiRequestError,
  type EventDetail,
  type IssueDetail,
  type OperatorApi,
} from "./api/client.js";
import type { HistoryPage } from "./api/operator-contract.js";
import { consoleQuery, operatorParams } from "./issue-query.js";

type Mode = HistoryPage["mode"];
type Direction = "older" | "newer";
type Selection = { anchor: string | null; mode: Mode; asOf?: string };
type Snapshot = {
  for: Selection;
  page?: HistoryPage;
  event?: EventDetail;
  problem?: "changed" | "unverified" | "unavailable" | "expired";
  paging?: Direction | "failed" | null;
};
export type OccurrenceState = ReturnType<typeof useOccurrence>;

function historyParams(
  query: URLSearchParams,
  project: string,
  selection: Selection,
) {
  const params = operatorParams(query, selection.asOf);
  for (const key of ["scope", "status", "sort"]) params.delete(key);
  params.set("project", project);
  params.set("limit", "30");
  params.set("mode", selection.mode);
  if (selection.anchor !== null) params.set("anchor", selection.anchor);
  return params;
}

function remember(
  issue: IssueDetail,
  id: string | null,
  mode: Mode,
  asOf?: string,
) {
  const url = new URLSearchParams(
    location.pathname === "/" ? location.search : "",
  );
  url.set("issue", String(issue.id));
  if (id !== null) url.set("event", id);
  else url.delete("event");
  if (
    asOf &&
    url.has("window") &&
    !["all", "custom"].includes(url.get("window")!)
  )
    url.set("asOf", asOf);
  const next = { ...history.state, occurrenceMode: mode, asOf };
  if (next.agentEvidence?.eventId !== id) delete next.agentEvidence;
  history.replaceState(next, "", "/?" + consoleQuery(url, location.search));
}

function consistent(
  issue: IssueDetail,
  groupValidator: string,
  page: HistoryPage,
) {
  return (
    page.validator === groupValidator &&
    page.retainedCount === issue.occurrenceCount &&
    page.items.every(
      (item) =>
        item.issueId === issue.id &&
        item.projectSlug === issue.project.slug &&
        String(item.projectId) === issue.project.id,
    )
  );
}

export function useOccurrence(
  api: OperatorApi,
  issue: IssueDetail,
  groupValidator: string,
  query: URLSearchParams,
  anchor: string | null,
  linked?: { taskId: number; onSelect(id: string | null): void },
) {
  const [selection, setSelection] = useState<Selection>(() => {
    if (linked) return { anchor, mode: "all" };
    const asOf: unknown = query.get("asOf") ?? history.state?.asOf;
    return {
      anchor,
      mode: history.state?.occurrenceMode === "all" ? "all" : "matching",
      ...(typeof asOf === "string" ? { asOf } : {}),
    };
  });
  // An SDK can reuse an event ID after retention. Only the server can
  // verify that a task still points to this particular occurrence.
  const evidence = history.state?.agentEvidence;
  const taskId: number | null =
    linked?.taskId ??
    (evidence?.issueId === issue.id &&
    evidence.eventId === selection.anchor &&
    Number.isSafeInteger(evidence.taskId) &&
    evidence.taskId > 0
      ? evidence.taskId
      : null);
  const [snapshot, publish] = useState<Snapshot | null>(null);
  const paging = useRef<AbortController | null>(null);
  const current = snapshot?.for === selection ? snapshot : null;
  const page = current?.page;
  const slug = issue.project.slug;
  const params = historyParams(query, slug, selection).toString();

  useLayoutEffect(() => {
    const controller = new AbortController();
    const { signal } = controller;
    const read = async () => {
      const response = await api.operatorHistory(
        issue.id,
        new URLSearchParams(params),
        signal,
      );
      if (signal.aborted) return;
      if (!consistent(issue, groupValidator, response)) {
        publish({ for: selection, problem: "changed" });
        return;
      }
      const snapshot: Snapshot = { for: selection, page: response };
      const id = response.selectedId;
      if (!id) {
        publish(snapshot);
        return;
      }
      const row = response.items.find((e) => e.id === id);
      if (!row || (selection.anchor !== null && id !== selection.anchor)) {
        publish({ for: selection, problem: "unverified" });
        return;
      }
      if (history.state?.occurrenceMode && selection.anchor === null)
        remember(issue, id, response.mode, response.asOf);
      // Keep navigation available during a slow payload read. A new selection
      // synchronously hides every byte and download from the previous event.
      publish(snapshot);
      const event =
        taskId === null
          ? await api.getIssueEvent(issue.id, id, signal)
          : await api.getIssueEvent(issue.id, id, signal, taskId);
      if (signal.aborted) return;
      if (!event) {
        publish({ ...snapshot, problem: "expired" });
        return;
      }
      if (
        event.id !== row.rowId ||
        event.eventId !== id ||
        event.issueId !== issue.id ||
        String(event.projectId) !== issue.project.id ||
        event.occurredAt !== row.occurredAt ||
        event.service !== row.service ||
        event.environment !== row.environment ||
        event.release !== row.release
      ) {
        publish({ for: selection, problem: "unverified" });
        return;
      }
      publish({ ...snapshot, event });
    };
    void read().catch((error: unknown) => {
      if (!signal.aborted)
        publish({
          for: selection,
          problem:
            error instanceof ApiRequestError && error.status === 404
              ? "changed"
              : "unavailable",
        });
    });
    return () => {
      controller.abort();
      paging.current?.abort();
      paging.current = null;
    };
  }, [api, groupValidator, issue, params, selection, taskId]);

  function select(id: string | null, mode: Mode) {
    if (!page) return;
    if (linked) {
      // Only a deliberate change leaves the bound link. Back restores the task.
      if (id !== selection.anchor) linked.onSelect(id);
      return;
    }
    remember(issue, id, mode, page.asOf);
    setSelection({ anchor: id, mode, asOf: page.asOf });
  }
  async function load(direction: Direction) {
    const cursor =
      direction === "older" ? page?.olderCursor : page?.newerCursor;
    if (!page || !current?.event || !cursor || paging.current) return;
    const controller = new AbortController();
    paging.current = controller;
    publish({ ...current, paging: direction });
    try {
      const query = new URLSearchParams(params);
      query.set("mode", page.mode);
      query.set("asOf", page.asOf);
      query.set("direction", direction);
      query.set("cursor", cursor);
      const result = await api.operatorHistory(
        issue.id,
        query,
        controller.signal,
      );
      if (controller.signal.aborted) return;
      if (
        !consistent(issue, groupValidator, result) ||
        result.selectedId !== page.selectedId ||
        result.mode !== page.mode ||
        result.asOf !== page.asOf ||
        result.matchingCount !== page.matchingCount
      ) {
        publish({ for: selection, problem: "changed" });
        return;
      }
      const older = direction === "older";
      const items = older
        ? [...page.items, ...result.items]
        : [...result.items, ...page.items];
      if (
        !result.items.length ||
        new Set(items.map((item) => item.id)).size !== items.length
      )
        throw new Error("History changed");
      publish({
        ...current,
        paging: null,
        page: {
          ...page,
          items,
          olderCursor: older ? result.olderCursor : page.olderCursor,
          newerCursor: older ? page.newerCursor : result.newerCursor,
        },
      });
    } catch {
      if (!controller.signal.aborted) publish({ ...current, paging: "failed" });
    } finally {
      if (paging.current === controller) paging.current = null;
    }
  }
  return {
    page,
    event: current?.event,
    problem: current?.problem,
    paging: current?.paging,
    select,
    load,
    settled:
      !!current &&
      !current.problem &&
      (!!current.event ||
        page?.membership === "empty" ||
        page?.membership === "missing"),
  };
}
