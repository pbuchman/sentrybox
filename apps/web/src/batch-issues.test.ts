import { describe, expect, it, vi } from "vitest";
import type { IssueMutationResult, IssueStatus } from "./api/client.js";
import { runIssueBatch } from "./batch-issues.js";

const validator = '"' + "a".repeat(43) + '"';
function targets(...ids: number[]) {
  return ids.map((id) => ({
    id,
    validator,
    projectSlug: "example",
    title: `Issue ${String(id)}`,
    status: "unresolved" as IssueStatus,
  }));
}

function controlledMutation() {
  const held = new Map<number, (outcome: IssueMutationResult) => void>();
  const mutateIssue = vi.fn(
    (_action: "delete" | "resolve" | "reopen", id: number) =>
      new Promise<IssueMutationResult>((done) => held.set(id, done)),
  );
  return {
    api: { mutateIssue },
    complete: (id: number, outcome: IssueMutationResult) =>
      held.get(id)?.(outcome),
  };
}

describe("batch runner", () => {
  it("deduplicates the confirmation snapshot and never retries stale targets", async () => {
    const mutateIssue = vi.fn().mockResolvedValue("stale");
    const original = targets(41)[0]!;
    const output = await runIssueBatch(
      { mutateIssue },
      "delete",
      [original, original],
      () => true,
    );
    expect(mutateIssue).toHaveBeenCalledExactlyOnceWith(
      "delete",
      41,
      validator,
    );
    expect(output.map((row) => row.result)).toEqual(["stale"]);
  });
  it("only reopens resolved issues and reports skipped targets", async () => {
    const mutateIssue = vi.fn().mockResolvedValue("confirmed");
    const [first, second] = targets(41, 44);
    const output = await runIssueBatch(
      { mutateIssue },
      "reopen",
      [first!, { ...second!, status: "resolved" }],
      () => true,
    );
    expect(mutateIssue).toHaveBeenCalledExactlyOnceWith(
      "reopen",
      44,
      validator,
    );
    expect(output.map((row) => row.result)).toEqual(["skipped", "confirmed"]);
  });
  it("refuses mixed projects and conflicting conditions before dispatch", async () => {
    for (const patch of [
      { projectSlug: "different" },
      { id: 41, validator: '"' + "b".repeat(43) + '"' },
    ]) {
      const [first, second] = targets(41, 42);
      const mutateIssue = vi.fn().mockResolvedValue("confirmed");
      const output = await runIssueBatch(
        { mutateIssue },
        "resolve",
        [first!, { ...second!, ...patch }],
        () => true,
      );
      expect(mutateIssue).not.toHaveBeenCalled();
      expect(output.every((x) => x.result === "not-submitted")).toBe(true);
    }
  });

  it("does not enqueue conflicting evidence for a duplicate issue", async () => {
    const changeAgentTask = vi.fn();
    const evidence = {
      eventId: "event-a",
      generation: 1,
      environment: "production",
    };
    const target = { ...targets(41)[0]!, evidence };
    for (const patch of [
      { eventId: "event-b" },
      { generation: 2 },
      { environment: "staging" },
    ]) {
      const outcomes = await runIssueBatch(
        { mutateIssue: vi.fn(), changeAgentTask },
        "enqueue",
        [target, { ...target, evidence: { ...evidence, ...patch } }],
        () => true,
      );
      expect(outcomes.map(({ result }) => result)).toEqual(["not-submitted"]);
    }
    expect(changeAgentTask).not.toHaveBeenCalled();
  });

  it("deduplicates work, caps dispatch at three and records outcomes in snapshot order", async () => {
    const { api, complete } = controlledMutation();
    const progress = vi.fn();
    const done = runIssueBatch(
      api,
      "delete",
      targets(1, 2, 1, 3, 4),
      () => true,
      progress,
    );
    expect(api.mutateIssue.mock.calls.map((call) => call[1])).toEqual([
      1, 2, 3,
    ]);
    complete(2, "missing");
    await Promise.resolve();
    expect(api.mutateIssue.mock.calls.map((call) => call[1])).toEqual([
      1, 2, 3, 4,
    ]);
    complete(4, "unknown");
    complete(1, "confirmed");
    complete(3, "rejected");
    expect(
      (await done).map((outcome) => [outcome.target.id, outcome.result]),
    ).toEqual([
      [1, "confirmed"],
      [2, "missing"],
      [3, "rejected"],
      [4, "unknown"],
    ]);
    expect(progress).toHaveBeenLastCalledWith(4);
  });

  it("does not dispatch remaining work after scope exit", async () => {
    const { api, complete } = controlledMutation();
    let active = true;
    const done = runIssueBatch(
      api,
      "resolve",
      targets(1, 2, 3, 4, 5),
      () => active,
    );
    active = false;
    complete(1, "confirmed");
    complete(2, "unknown");
    complete(3, "missing");
    expect((await done).map((outcome) => outcome.result)).toEqual([
      "confirmed",
      "unknown",
      "missing",
      "not-submitted",
      "not-submitted",
    ]);
    expect(api.mutateIssue).toHaveBeenCalledTimes(3);
  });

  it("skips already resolved rows and does not retry transport errors", async () => {
    const mutateIssue = vi.fn().mockRejectedValue(new Error("network"));
    const api = { mutateIssue };
    const [first, second] = targets(1, 2);
    if (!first || !second) throw new Error("Missing test targets");
    const result = await runIssueBatch(
      api,
      "resolve",
      [{ ...first, status: "resolved" }, second],
      () => true,
    );
    expect(result.map((outcome) => outcome.result)).toEqual([
      "skipped",
      "unknown",
    ]);
    expect(mutateIssue.mock.calls).toEqual([["resolve", 2, validator]]);
    expect(await runIssueBatch(api, "delete", [], () => true)).toEqual([]);
  });
});
