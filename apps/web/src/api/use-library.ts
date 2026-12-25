import { useCallback, useEffect, useRef, useState } from "react";
import {
  emptyLibrary,
  LibraryConflict,
  type Library,
  type LibraryPort,
} from "./library.js";
import type { SavedView } from "../preferences.js";

export type LibraryPatch = Partial<Pick<Library, "views" | "favourites">>;
export const sameView = (a: SavedView, b: SavedView) =>
  a.name === b.name && a.params === b.params && a.includeText === b.includeText;
export interface LibraryDraft {
  base: Library;
  patch: LibraryPatch;
}
export function applyLibraryDraft(
  current: Library,
  { base, patch }: LibraryDraft,
): Library {
  const favourites =
    patch.favourites === undefined
      ? current.favourites
      : [
          ...current.favourites.filter(
            (key) =>
              !base.favourites.includes(key) || patch.favourites!.includes(key),
          ),
          ...patch.favourites.filter(
            (key) =>
              !base.favourites.includes(key) &&
              !current.favourites.includes(key),
          ),
        ];
  if (!patch.views) return { ...current, favourites };
  const views = current.views.filter((view) => {
    const original = base.views.find(
      (candidate) => candidate.name === view.name,
    );
    if (
      !original ||
      patch.views!.some((candidate) => candidate.name === view.name)
    )
      return true;
    if (!sameView(original, view))
      throw new Error(
        "This view changed on another device. Discard the draft and review the current view before removing it.",
      );
    return false;
  });
  for (const view of patch.views) {
    if (base.views.some((original) => sameView(original, view))) continue;
    const existing = views.findIndex(
      (candidate) => candidate.name === view.name,
    );
    if (existing < 0) views.push(view);
    else if (!sameView(views[existing]!, view)) {
      if (!base.views.some((before) => before.name === view.name))
        throw new Error(
          "A view with this name already exists. Choose another name or discard the draft.",
        );
      views[existing] = view;
    }
  }
  return { ...current, favourites, views };
}

export function useOperatorLibrary(port?: LibraryPort) {
  const [present, setPresent] = useState<Library | null>(null);
  const [draft, setDraft] = useState<LibraryDraft | null>(null);
  const [problem, setProblem] = useState("");
  const [busy, setBusy] = useState(false);
  const [isReading, setIsReading] = useState(false);
  const lifetime = useRef<AbortController | null>(null);
  const reading = useRef<AbortController | null>(null);
  const current = useRef<Library | null>(null);
  const writing = useRef(false);
  const pending = useRef<LibraryDraft | null>(null);
  const publish = useCallback((value: Library | null) => {
    current.current = value;
    setPresent(value);
  }, []);
  const stage = useCallback((value: LibraryDraft | null) => {
    pending.current = value;
    setDraft(value);
  }, []);

  const refresh = useCallback(async () => {
    const session = lifetime.current;
    if (!port || !session || session.signal.aborted || writing.current) return;
    reading.current?.abort();
    const operation = new AbortController();
    reading.current = operation;
    setIsReading(true);
    const cancellation = () => operation.abort();
    session.signal.addEventListener("abort", cancellation, { once: true });
    try {
      const value = await port.loadLibrary(operation.signal);
      if (operation.signal.aborted) return;
      publish(value);
      if (!pending.current) setProblem("");
    } catch {
      if (!operation.signal.aborted && !pending.current)
        setProblem(
          "Views and favourites are unavailable. Refresh to try again.",
        );
    } finally {
      session.signal.removeEventListener("abort", cancellation);
      if (reading.current === operation) {
        reading.current = null;
        setIsReading(false);
      }
    }
  }, [port, publish]);

  useEffect(() => {
    setIsReading(false);
    if (!port) return;
    const session = new AbortController();
    lifetime.current = session;
    publish(null);
    stage(null);
    setBusy(false);
    writing.current = false;
    setProblem("");
    void refresh();
    const focus = () => {
      if (document.visibilityState !== "hidden") void refresh();
    };
    window.addEventListener("focus", focus);
    document.addEventListener("visibilitychange", focus);
    return () => {
      session.abort();
      reading.current = null;
      lifetime.current = null;
      window.removeEventListener("focus", focus);
      document.removeEventListener("visibilitychange", focus);
    };
  }, [port, publish, refresh, stage]);

  const save = useCallback(
    async (proposal: LibraryDraft) => {
      const session = lifetime.current,
        base = current.current;
      if (
        !port ||
        !session ||
        !base ||
        session.signal.aborted ||
        writing.current
      )
        return;
      stage(proposal);
      let next: Library;
      try {
        next = applyLibraryDraft(base, proposal);
      } catch (error) {
        setProblem((error as Error).message);
        return;
      }
      reading.current?.abort();
      reading.current = null;
      setIsReading(false);
      writing.current = true;
      setBusy(true);
      try {
        const saved = await port.saveLibrary(next, session.signal);
        if (session.signal.aborted) return;
        publish(saved);
        stage(null);
        setProblem("");
      } catch (error) {
        if (session.signal.aborted) return;
        if (error instanceof LibraryConflict) {
          publish(error.current);
          setProblem(
            "Changed on another device. Review the refreshed library before retrying your change.",
          );
        } else
          setProblem("The change could not be confirmed. Your draft was kept.");
      } finally {
        if (!session.signal.aborted) {
          writing.current = false;
          setBusy(false);
        }
      }
    },
    [port, publish, stage],
  );

  const edit = useCallback(
    (patch: LibraryPatch) => {
      const base = current.current;
      if (!base || writing.current || pending.current) return false;
      void save({ base, patch });
      return true;
    },
    [save],
  );
  return {
    enabled: Boolean(port),
    library: present ?? emptyLibrary,
    ready: present !== null,
    busy,
    reading: isReading,
    draft,
    problem,
    edit,
    refresh,
    retry: () => {
      if (pending.current) void save(pending.current);
      else void refresh();
    },
    discard: () => {
      if (!writing.current) {
        stage(null);
        setProblem("");
      }
    },
    current: () => current.current ?? emptyLibrary,
  };
}
