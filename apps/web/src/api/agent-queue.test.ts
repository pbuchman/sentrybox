import { expect, it, vi } from "vitest";
import { createApiClient, createReadOnlyApi } from "./client.js";
import { createFixtureApi } from "./fixture-api.js";
import { operatorIssue } from "./operator-contract.js";

const signal = new AbortController().signal;
const scope = new URLSearchParams(
  "project=intexuraos&environment=production&status=queued",
);
const enqueue = {
  action: "enqueue" as const,
  eventId: "fixture-41-1",
  instructions: "Check the affected release.",
};
async function selected() {
  const api = createFixtureApi();
  const { groupValidator } = await api.getOperatorIssue(41);
  const task = await api.changeAgentTask!(41, groupValidator, enqueue);
  return { api, groupValidator, task };
}
it("keeps the selected occurrence through edits and cancels outstanding requests on resolution", async () => {
  const { api, groupValidator, task } = await selected();
  expect(task).toMatchObject({
    eventId: enqueue.eventId,
    status: "queued",
    instructions: enqueue.instructions,
  });
  await expect(
    api.changeAgentTask!(41, groupValidator, enqueue),
  ).rejects.toThrow();
  expect(
    (
      await api.operatorIssues(
        new URLSearchParams("project=intexuraos"),
        signal,
      )
    ).items[0]?.agentStatus,
  ).toBe("queued");
  const next = await api.changeAgentTask!(41, groupValidator, {
    action: "edit",
    taskId: task.id,
    revision: task.revision,
    instructions: "Updated",
  });
  expect((await api.agentQueue!(scope, signal)).items).toMatchObject([
    { ...next, occurrenceCount: 143 },
  ]);
  await expect(
    api.changeAgentTask!(41, groupValidator, {
      action: "cancel",
      taskId: task.id,
      revision: task.revision,
    }),
  ).rejects.toThrow();
  expect(await api.mutateIssue("resolve", 41, groupValidator)).toBe(
    "confirmed",
  );
  expect((await api.agentQueue!(scope, signal)).items).toEqual([]);
  expect((await api.getOperatorIssue(41)).agentTask?.status).toBe("cancelled");
});
it("checks response identity, revision and occurrence without replaying uncertain writes", async () => {
  const { groupValidator, task } = await selected();
  const fetcher = vi
    .fn()
    .mockResolvedValueOnce(Response.json({ v: 1, task }))
    .mockResolvedValueOnce(
      Response.json({ v: 1, task: { ...task, eventId: "other" } }),
    )
    .mockResolvedValueOnce(Response.json({ v: 1, task }))
    .mockResolvedValueOnce(
      Response.json({ v: 1, task: { ...task, issueId: 42 } }),
    )
    .mockRejectedValueOnce(new TypeError("disconnected"));
  const api = createApiClient(fetcher);
  expect(await api.changeAgentTask!(41, groupValidator, enqueue)).toEqual(task);
  expect(fetcher).toHaveBeenCalledExactlyOnceWith(
    "/api/issues/41/agent",
    expect.objectContaining({
      method: "POST",
      body: JSON.stringify(enqueue),
      headers: expect.objectContaining({ "If-Match": groupValidator }),
      mode: "same-origin",
      redirect: "error",
      cache: "no-store",
    }),
  );
  await expect(
    api.changeAgentTask!(41, groupValidator, enqueue),
  ).rejects.toThrow();
  await expect(
    api.changeAgentTask!(41, groupValidator, {
      action: "edit",
      taskId: task.id,
      revision: task.revision,
    }),
  ).rejects.toThrow();
  await expect(
    api.changeAgentTask!(41, groupValidator, enqueue),
  ).rejects.toThrow();
  await expect(
    api.changeAgentTask!(41, groupValidator, enqueue),
  ).rejects.toThrow();
  await expect(api.changeAgentTask!(41, "", enqueue)).rejects.toThrow();
  expect(fetcher).toHaveBeenCalledTimes(5);
  expect(createReadOnlyApi(api).changeAgentTask).toBeUndefined();
  expect(createReadOnlyApi(api).agentQueue).toBeUndefined();
});
it("rejects foreign scopes, invalid statuses, mismatched tasks and nonadvancing pages", async () => {
  const { api, task } = await selected();
  const page = await api.agentQueue!(scope, signal);
  const row = page.items[0]!;
  const detail = await api.getOperatorIssue(41);
  expect(operatorIssue(detail, 41).agentTask).toEqual(task);
  for (const field of [
    { project: "other" },
    { generation: 2 },
    { issueId: 42 },
    { status: "other" },
    { leaseUntil: task.updatedAt },
  ]) {
    expect(() =>
      operatorIssue({ ...detail, agentTask: { ...task, ...field } }, 41),
    ).toThrow();
  }
  for (const bad of [
    { items: [row, row] },
    { nextAfter: 2 },
    { items: [{ ...row, environment: "dev" }] },
    { items: [{ ...row, project: "website" }] },
    { items: [{ ...row, status: "blocked" }] },
  ]) {
    const client = createApiClient(async () =>
      Response.json({ ...page, ...bad }),
    );
    await expect(client.agentQueue!(scope, signal)).rejects.toThrow();
  }
  const client = createApiClient(async () => Response.json(page));
  expect(await client.agentQueue!(scope, signal)).toEqual(page);
});
it("binds task evidence to its original occurrence even with a reused SDK ID", async () => {
  const fetcher = vi.fn(async () => Response.json({}, { status: 404 }));
  const api = createApiClient(fetcher);
  expect(await api.getIssueEvent(41, "original", signal, 77)).toBeNull();
  expect(fetcher).toHaveBeenCalledExactlyOnceWith(
    "/api/issues/41/events/by-id?eventId=original&taskId=77",
    expect.anything(),
  );
  await expect(api.getIssueEvent(41, "original", signal, 0)).rejects.toThrow();
  expect(fetcher).toHaveBeenCalledTimes(1);
});
