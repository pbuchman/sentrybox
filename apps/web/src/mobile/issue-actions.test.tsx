import { expect, it, vi } from "vitest";
import type { OperatorApi } from "../api/client.js";
import type { OperatorIssue } from "../api/operator-contract.js";
import { changeStatus } from "./issue-actions.js";
const proof = {
  issue: {
    id: 3,
    project: { slug: "A", id: "1", name: "A" },
    status: "unresolved",
    generation: 1,
  },
  groupValidator: '"' + "a".repeat(43) + '"',
} as OperatorIssue;
it("stale_or_uncertain_status", async () => {
  const mutateIssue = vi
    .fn<OperatorApi["mutateIssue"]>()
    .mockResolvedValueOnce("stale")
    .mockResolvedValueOnce("unknown");
  let response!: (value: OperatorIssue) => void;
  const getOperatorIssue = vi
    .fn<OperatorApi["getOperatorIssue"]>()
    .mockImplementation(
      () =>
        new Promise((resolve) => {
          response = resolve;
        }),
    );
  const api = { mutateIssue, getOperatorIssue };
  expect(
    await changeStatus(api, "resolve", proof, new AbortController().signal),
  ).toBe("stale");
  expect(getOperatorIssue).not.toHaveBeenCalled();
  let successBeforeReadback = false;
  const attempt = changeStatus(
    api,
    "resolve",
    proof,
    new AbortController().signal,
  ).then((result) => {
    successBeforeReadback = true;
    return result;
  });
  await vi.waitFor(() => expect(getOperatorIssue).toHaveBeenCalledTimes(1));
  expect(successBeforeReadback).toBe(false);
  expect(mutateIssue).toHaveBeenCalledTimes(2);
  response({ ...proof, issue: { ...proof.issue, status: "resolved" } });
  expect(await attempt).toBe("verified-after-uncertain");
  expect(mutateIssue).toHaveBeenCalledTimes(2);
});
it("does not report success when the readback has the wrong owner or cannot complete", async () => {
  const api = {
    mutateIssue: vi
      .fn<OperatorApi["mutateIssue"]>()
      .mockResolvedValue("unknown"),
    getOperatorIssue: vi
      .fn<OperatorApi["getOperatorIssue"]>()
      .mockResolvedValue({
        ...proof,
        issue: {
          ...proof.issue,
          project: { ...proof.issue.project, slug: "B" },
          status: "resolved",
        },
      }),
  };
  expect(
    await changeStatus(api, "resolve", proof, new AbortController().signal),
  ).toBe("unknown");
  api.getOperatorIssue.mockRejectedValue(new Error("offline"));
  expect(
    await changeStatus(api, "resolve", proof, new AbortController().signal),
  ).toBe("unknown");
});
