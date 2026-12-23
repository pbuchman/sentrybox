import type { Scope } from "./project-scope.js";
import { useCallback, useEffect, useRef, useState } from "react";
import type { OperatorApi } from "./api/client.js";
import type { ProjectCatalogue, ProjectEntry } from "./api/project-contract.js";

const FOREGROUND_INTERVAL_MS = 1_000;
const MAX_BACKOFF_MS = 8_000;
const READ_DEADLINE_MS = 4_000;

export interface ProjectNavigation {
  readonly counts: Record<string, number> | null | undefined;
  readonly invalidateCounts: () => void;
  readonly apply: (scope: Scope) => void;
  readonly items: readonly ProjectEntry[] | null;
  readonly unavailable: boolean;
  readonly onRetry: () => void;
  readonly onCreate: ((trigger: HTMLButtonElement) => void) | undefined;
}

export function useProjectCounts(
  countsFor: OperatorApi["projectCounts"],
  revision: number,
  items?: ProjectNavigation["items"],
): ProjectNavigation["counts"] {
  const [snapshot, setSnapshot] = useState<{
    countsFor: OperatorApi["projectCounts"];
    revision: number;
    items: typeof items;
    value: Record<string, number> | null;
  }>();
  useEffect(() => {
    if (items === null || items?.length === 0) return;
    const controller = new AbortController();
    const { signal } = controller;
    const publish = (value: Record<string, number> | null) => {
      if (!signal.aborted) setSnapshot({ countsFor, revision, items, value });
    };
    void countsFor(signal).then(publish, () => publish(null));
    return () => controller.abort();
  }, [countsFor, revision, items]);

  // A new catalogue or revision must not render the previous count, even
  // during the render before its replacement request starts.
  return snapshot?.countsFor === countsFor &&
    snapshot.revision === revision &&
    snapshot.items === items
    ? snapshot.value
    : undefined;
}

export function projectCount(
  counts: ProjectNavigation["counts"],
  slug: string,
) {
  return counts && Object.hasOwn(counts, slug) ? counts[slug] : undefined;
}

export function allProjectCount(
  items: ProjectNavigation["items"],
  counts: ProjectNavigation["counts"],
): number | undefined {
  if (!items?.length || !counts) return undefined;
  let total = 0;
  for (const slug of new Set(items.map((item) => item.slug))) {
    const value = projectCount(counts, slug);
    if (value === undefined) return undefined;
    total += value;
  }
  return total;
}

export function useProjectCatalogue(
  api: OperatorApi,
  pollMs = FOREGROUND_INTERVAL_MS,
) {
  const [snapshot, setSnapshot] = useState<{
    api: OperatorApi;
    value: ProjectCatalogue | null;
    unavailable: boolean;
  }>({ api, value: null, unavailable: false });
  const [readingApi, setReadingApi] = useState<OperatorApi | null>(null);
  const revision = useRef(0);
  const requestRefresh = useRef<() => void>(() => undefined);

  useEffect(() => {
    let mounted = true;
    let timer: ReturnType<typeof setTimeout> | undefined;
    let flight: AbortController | undefined;
    let queued = false;
    let delay = pollMs;
    const visible = (): boolean => document.visibilityState !== "hidden";
    function schedule(ms: number): void {
      clearTimeout(timer);
      if (mounted && visible())
        timer = setTimeout(() => {
          void read();
        }, ms);
    }
    async function read(): Promise<void> {
      if (!mounted || !visible() || flight !== undefined) return;
      const controller = new AbortController();
      flight = controller;
      setReadingApi(api);
      queued = false;
      const readingRevision = revision.current;
      const timeout = setTimeout(() => controller.abort(), READ_DEADLINE_MS);
      try {
        const value = await api.listProjects(controller.signal);
        if (
          !mounted ||
          controller.signal.aborted ||
          revision.current !== readingRevision
        )
          return;
        delay = pollMs;
        setSnapshot((previous) =>
          previous.api === api &&
          !previous.unavailable &&
          sameCatalogue(previous.value, value)
            ? previous
            : { api, value, unavailable: false },
        );
      } catch {
        if (
          !mounted ||
          !visible() ||
          queued ||
          revision.current !== readingRevision
        )
          return;
        delay = Math.min(delay * 2, MAX_BACKOFF_MS);
        setSnapshot((previous) => ({
          api,
          value: previous.api === api ? previous.value : null,
          unavailable: true,
        }));
      } finally {
        clearTimeout(timeout);
        flight = undefined;
        if (mounted) setReadingApi(null);
        if (queued || pollMs) schedule(queued ? 0 : delay);
      }
    }
    function refresh(): void {
      clearTimeout(timer);
      if (!visible()) return;
      if (flight === undefined) void read();
      else queued = true;
    }
    function onVisibility(): void {
      if (visible()) refresh();
      else {
        clearTimeout(timer);
        flight?.abort();
        setReadingApi(null);
      }
    }
    requestRefresh.current = refresh;
    document.addEventListener("visibilitychange", onVisibility);
    refresh();
    return () => {
      mounted = false;
      clearTimeout(timer);
      flight?.abort();
      document.removeEventListener("visibilitychange", onVisibility);
      requestRefresh.current = () => undefined;
    };
  }, [api, pollMs]);

  const mergeCreated = useCallback(
    (project: ProjectEntry): void => {
      revision.current++;
      setSnapshot((previous) => {
        if (previous.api !== api || previous.value === null) return previous;
        const items = previous.value.items.filter(
          ({ id, slug }) => id !== project.id && slug !== project.slug,
        );
        items.push(project);
        items.sort(
          (a, b) =>
            compare(a.name, b.name) ||
            compare(a.slug, b.slug) ||
            compare(a.id, b.id),
        );
        return { ...previous, value: { ...previous.value, items } };
      });
      requestRefresh.current();
    },
    [api],
  );
  const retry = useCallback((): void => requestRefresh.current(), []);
  return {
    items: snapshot.api === api ? (snapshot.value?.items ?? null) : null,
    enabled:
      snapshot.api === api &&
      !snapshot.unavailable &&
      snapshot.value?.canCreate === true,
    unavailable: snapshot.api === api && snapshot.unavailable,
    reading: readingApi === api,
    mergeCreated,
    retry,
  };
}

function compare(a: string, b: string): number {
  return a < b ? -1 : a > b ? 1 : 0;
}

function sameCatalogue(
  a: ProjectCatalogue | null,
  b: ProjectCatalogue,
): boolean {
  return (
    a !== null &&
    a.canCreate === b.canCreate &&
    a.items.length === b.items.length &&
    a.items.every((item, index) => {
      const other = b.items[index];
      return (
        other !== undefined &&
        other.id === item.id &&
        other.slug === item.slug &&
        other.name === item.name &&
        other.enabled === item.enabled
      );
    })
  );
}
