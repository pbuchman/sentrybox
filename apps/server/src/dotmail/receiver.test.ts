import { afterEach, beforeEach, expect, it } from "vitest";
import { issueValidator } from "../api/issue-validator.js";
import { IssueRepository } from "../storage/issue-repository.js";
import { fixture, machines, path } from "../../test/dotmail-routes.fixture.js";

let f: ReturnType<typeof fixture>;
beforeEach(() => {
  f = fixture();
});
afterEach(async () => f.close());

const skill = {
  host: "private.invalid",
  authorization: "Bearer " + machines.skill,
};
const read = (url: string) => f.internal.inject({ url, headers: skill });
function emailedId(index: number) {
  const part = f.provider.sent[index]!.split(
    "Content-Transfer-Encoding: base64\r\n\r\n",
  )[1]!.split("\r\n--")[0]!;
  const text = Buffer.from(part, "base64").toString();
  return /^Assignment ID: (\S+)$/mu.exec(text)![1]!;
}
async function accepted() {
  f.provision();
  await f.active();
  expect((await f.assign()).json().outcome).toBe("accepted");
  return path + "/assignments/" + emailedId(0);
}

it("returns only the selected evidence on repeated private skill reads", async () => {
  const url = await accepted();
  const issueId = f.facts.webhookId;
  const eventId = f.facts.lastMatchId;
  f.database.pragma("query_only=ON");
  for (let i = 0; i < 2; i++) {
    const response = await read(url);
    expect(response.statusCode).toBe(200);
    expect(response.headers["cache-control"]).toBe("no-store");
    expect(response.json()).toEqual({
      v: 1,
      id: emailedId(0),
      projectId: 1,
      project: "shop-api",
      issueId,
      generation: 1,
      environment: "staging",
      eventId,
      instructions: "Żółć",
      event: expect.objectContaining({
        projectId: 1,
        issueId,
        environment: "staging",
        eventId,
        normalized: expect.any(Object),
      }),
    });
    expect(response.body).not.toMatch(
      /https?:.*grafana|fictional-refresh|ownerKey|bindingVersion/,
    );
  }
  expect(f.provider.sent).toHaveLength(1);
  for (const url of [
    f.issue + "?view=operator",
    "/api/operator/issues?scope=all",
  ]) {
    const operator = await read(url);
    expect(operator.statusCode).toBe(200);
    expect(operator.body).not.toMatch(/"dot"|Żółć/);
  }
  expect((await f.get(f.owner, url)).statusCode).toBe(403);
  expect((await f.get({ ...skill, host: f.owner.host }, url)).statusCode).toBe(
    401,
  );
  for (const headers of [
    { cookie: f.owner.cookie },
    { authorization: "Bearer " + machines.dev },
    {
      authorization:
        "SentryBox-Mobile " +
        f.sessions.issueMobile(f.issuer, "owner", f.viewer),
    },
  ])
    expect(
      (
        await f.internal.inject({
          url,
          headers: { host: skill.host, ...headers },
        })
      ).statusCode,
    ).toBe(403);
  expect(
    (await f.local.inject({ url, headers: { host: skill.host } })).statusCode,
  ).toBe(403);
});

it("denies ambiguous and unavailable assignments", async () => {
  const url = await accepted();
  expect((await read(url + "?taskId=1")).statusCode).toBe(400);
  expect((await read(path + "/assignments/bad-id")).statusCode).toBe(400);
  expect(
    (await read(path + "/assignments/00000000-0000-4000-8000-000000000001"))
      .statusCode,
  ).toBe(404);
  expect((await read(path + "/assignments")).statusCode).toBe(403);
  await f.post("settings", f.settings(false));
  expect((await read(url)).statusCode).toBe(404);
  await f.post("settings", f.settings(true, "changed@dotmail.com"));
  expect((await read(url)).statusCode).toBe(404);
  await f.post("settings", f.settings());
  expect((await read(url)).statusCode).toBe(404);
});

it.each([
  "UPDATE dot_assignments SET outcome='unknown',sent_at=NULL",
  "UPDATE dot_assignments SET outcome='rejected',sent_at=NULL",
  "UPDATE dot_assignments SET owner_key=replace(hex(zeroblob(43)),'00','A')",
  "UPDATE dot_assignments SET recipient_version=recipient_version+1",
  "UPDATE dot_assignments SET environment='other'",
  "UPDATE dot_assignments SET event_id='other'",
  "UPDATE projects SET enabled=0 WHERE id=1",
  "UPDATE issues SET generation=generation+1",
  "UPDATE issues SET status='resolved',resolved_at=updated_at",
  "DELETE FROM dot_assignments",
  "DELETE FROM events WHERE id IN (SELECT event_row_id FROM dot_assignments)",
  "UPDATE events SET id=id+10000 WHERE id IN (SELECT event_row_id FROM dot_assignments)",
])(
  "withholds instructions when the assignment becomes unavailable: %s",
  async (sql) => {
    const url = await accepted();
    f.database.exec(sql);
    const response = await read(url);
    expect(response.statusCode).toBe(404);
    expect(response.body).not.toMatch(/Żółć|gmail|owner|binding/i);
  },
);

it("never redirects an old email after erasure and reuse of the client confirmation ID", async () => {
  const oldUrl = await accepted();
  const original = (await read(oldUrl)).json();
  expect(original.issueId).toBe(f.facts.webhookId);
  expect(new IssueRepository(f.database).delete(original.issueId)).toBe(true);
  const replacement = f.facts.groups[1]!;
  const eventId = replacement.events[0]!.id;
  const decision = { ...f.decision(), eventId, instructions: "Replacement" };
  const submit = () =>
    f.post("/api/issues/" + replacement.id + "/dot", decision, f.owner, f.web, {
      "if-match": issueValidator(f.database, replacement.id)!,
    });
  const result = (await submit()).json();
  expect(result).toMatchObject({ id: decision.id, outcome: "accepted" });
  expect((await submit()).json()).toEqual(result);
  expect(f.provider.sent).toHaveLength(2);
  expect((await read(oldUrl)).statusCode).toBe(404);
  const id = emailedId(1);
  expect(id).not.toBe(emailedId(0));
  expect((await read(path + "/assignments/" + decision.id)).statusCode).toBe(
    404,
  );
  expect((await read(path + "/assignments/" + id)).json()).toMatchObject({
    id,
    issueId: replacement.id,
    eventId,
    instructions: "Replacement",
  });
});
