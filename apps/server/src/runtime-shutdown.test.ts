import { describe, expect, it, vi } from "vitest";
import { openSessions } from "./auth/sessions.js";
import { mailFixture } from "../test/dotmail.fixture.js";
import { createDotmail } from "./dotmail/routes.js";
import { openDatabase } from "./storage/database.js";
import { migrateDatabase } from "./storage/migrate.js";
import {
  createIdempotentClose,
  runBoundedShutdown,
  RuntimeShutdownError,
  type RuntimeShutdownActions,
} from "./runtime.js";

describe("bounded runtime shutdown", () => {
  it("disarms pending mail wake-ups on the runtime abort signal before closing storage", async () => {
    vi.useFakeTimers();
    const f = mailFixture();
    const db = openDatabase(":memory:");
    migrateDatabase(db);
    const mail = createDotmail(db, f.config, { request: f.request });
    const abort = new AbortController();
    try {
      const idle = vi.getTimerCount();
      mail.start(abort.signal);
      mail.start(abort.signal);
      expect(vi.getTimerCount()).toBe(idle + 1);
      abort.abort();
      expect(vi.getTimerCount()).toBe(idle);
      await mail.stop();
      db.close();
      mail.wake();
      await vi.advanceTimersByTimeAsync(120000);
      expect(vi.getTimerCount()).toBe(idle);
      expect(f.provider.sent).toHaveLength(0);
    } finally {
      if (db.open) db.close();
      f.close();
      vi.useRealTimers();
    }
  });

  it("attempts every cleanup after failures and reports them after closing sessions and the database", async () => {
    const calls: string[] = [];
    const failure = (name: string) => async (): Promise<void> => {
      calls.push(name);
      throw new Error(`${name} failed`);
    };
    const actions: RuntimeShutdownActions = {
      stopPublicIngress: failure("public"),
      forceStopPublicIngress: () => {
        calls.push("public-force");
        throw new Error("public force failed");
      },
      abortLoops: () => {
        calls.push("abort");
        throw new Error("abort failed");
      },
      drainShadow: failure("shadow"),
      drainOutbox: failure("outbox"),
      closeLoops: failure("loops"),
      checkpointWal: () => {
        calls.push("checkpoint");
        throw new Error("checkpoint failed");
      },
      closePrivateListener: failure("private"),
      forceStopPrivateListener: () => {
        calls.push("private-force");
        throw new Error("private force failed");
      },
      closeSessions: () => {
        calls.push("sessions");
        throw new Error("sessions failed");
      },
      closeDatabase: () => {
        calls.push("database");
        throw new Error("database failed");
      },
    };

    const rejection = await runBoundedShutdown(actions, 100).catch(
      (error: unknown) => error,
    );

    expect(rejection).toBeInstanceOf(RuntimeShutdownError);
    expect((rejection as RuntimeShutdownError).message).toBe(
      "SentryBox shutdown did not complete cleanly",
    );
    expect((rejection as RuntimeShutdownError).errors).toHaveLength(11);
    expect(calls).toEqual([
      "public",
      "public-force",
      "abort",
      "shadow",
      "outbox",
      "loops",
      "checkpoint",
      "private",
      "private-force",
      "sessions",
      "database",
    ]);
  });

  it("bounds hanging actions while still aborting loops and closing the private listener, sessions and database", async () => {
    const calls: string[] = [];
    const hanging = () => new Promise<void>(() => undefined);
    const started = Date.now();
    const sessions = openSessions(":memory:", Date.now);
    const sessionId = sessions.issue("https://issuer.example", "operator");
    const actions: RuntimeShutdownActions = {
      stopPublicIngress: async () => {
        calls.push("public");
      },
      forceStopPublicIngress: () => calls.push("public-force"),
      abortLoops: () => calls.push("abort"),
      drainShadow: async () => {
        calls.push("shadow");
        await hanging();
      },
      drainOutbox: async () => {
        calls.push("outbox");
        throw new Error("outbox failed");
      },
      closeLoops: async () => {
        calls.push("loops");
        await hanging();
      },
      checkpointWal: () => calls.push("checkpoint"),
      closePrivateListener: async () => {
        calls.push("private");
        await hanging();
      },
      forceStopPrivateListener: () => calls.push("private-force"),
      closeSessions: () => {
        calls.push("sessions");
        sessions.close();
      },
      closeDatabase: () => calls.push("database"),
    };

    try {
      await expect(runBoundedShutdown(actions, 80)).rejects.toBeInstanceOf(
        RuntimeShutdownError,
      );
      expect(() => sessions.read(sessionId)).toThrow("not open");
    } finally {
      sessions.close();
    }

    expect(Date.now() - started).toBeLessThan(300);
    expect(calls[0]).toBe("public");
    expect(calls).toEqual([
      "public",
      "abort",
      "shadow",
      "outbox",
      "loops",
      "checkpoint",
      "private",
      "private-force",
      "sessions",
      "database",
    ]);
  });

  it("shares one close attempt and replays its exact success or rejection", async () => {
    let resolveFirst: (() => void) | undefined;
    const firstAttempt = new Promise<void>((resolve) => {
      resolveFirst = resolve;
    });
    const action = vi.fn<() => Promise<void>>().mockReturnValue(firstAttempt);
    const close = createIdempotentClose(action);

    const first = close();
    const concurrent = close();
    expect(concurrent).toBe(first);
    expect(action).toHaveBeenCalledTimes(1);
    resolveFirst?.();
    await expect(Promise.all([first, concurrent])).resolves.toEqual([
      undefined,
      undefined,
    ]);
    const afterSuccess = close();
    expect(afterSuccess).toBe(first);
    await expect(afterSuccess).resolves.toBeUndefined();
    expect(action).toHaveBeenCalledTimes(1);

    const failure = new Error("cleanup failed");
    const failedAction = vi
      .fn<() => Promise<void>>()
      .mockRejectedValue(failure);
    const failedClose = createIdempotentClose(failedAction);
    const firstFailure = failedClose();
    const concurrentFailure = failedClose();
    expect(concurrentFailure).toBe(firstFailure);
    await expect(firstFailure).rejects.toBe(failure);
    const afterFailure = failedClose();
    expect(afterFailure).toBe(firstFailure);
    await expect(afterFailure).rejects.toBe(failure);
    expect(failedAction).toHaveBeenCalledTimes(1);
  });
});
