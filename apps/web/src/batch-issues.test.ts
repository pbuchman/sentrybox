import { describe, expect, it, vi } from "vitest";
import type { IssueMutationResult, IssueStatus } from "./api/client.js";
import { runIssueBatch } from "./batch-issues.js";

function targets(...ids: number[]) {
  return ids.map((id) => ({
    id,
    title: `Issue ${String(id)}`,
    status: "unresolved" as IssueStatus,
  }));
}

function controlledMutation() {
  const held = new Map<number, (outcome: IssueMutationResult) => void>();
  const mutateIssue = vi.fn(
    (_action: "delete" | "resolve", id: number) =>
      new Promise<IssueMutationResult>((done) => held.set(id, done)),
  );
  return {
    api: { mutateIssue },
    complete: (id: number, outcome: IssueMutationResult) =>
      held.get(id)?.(outcome),
  };
}

describe("batch runner", () => {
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
    expect(mutateIssue.mock.calls).toEqual([["resolve", 2]]);
    expect(await runIssueBatch(api, "delete", [], () => true)).toEqual([]);
  });
});
