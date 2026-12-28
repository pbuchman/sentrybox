import { expect, it } from "vitest";
import {
  seedClock,
  seedOperatorDatabase,
} from "../../test/operator-seed.fixture.js";
import { openDatabase } from "../storage/database.js";
import { readAssignmentEvidence } from "./notice.js";
import { renderAssignment, type RenderedMail } from "./render.js";

const assignmentId = "9824a6bc-a8dc-4d06-b0a2-bc7695d5303f";

function checkParts(mail: RenderedMail, url: string) {
  expect(mail.subject).not.toMatch(/[\r\n]/);
  expect(mail.html).not.toContain("<img");
  expect(mail.html.match(/href="[^"]*"/g)).toEqual([
    `href="${url.replaceAll("&", "&amp;")}"`,
  ]);
  expect(mail.html.replace(/<[^>]+>/g, "").replaceAll("&amp;", "&")).toBe(
    mail.text,
  );
  expect(mail.text).toContain(url);
}

it("renders one assignment with the public project issue link and keeps untrusted text outside headers", () => {
  const db = openDatabase(":memory:");
  try {
    const { webhookId, lastMatchId } = seedOperatorDatabase(
      db,
      seedClock,
      "queue",
    );
    const { notice } = readAssignmentEvidence(
      db,
      webhookId,
      lastMatchId,
      "Verify A & B.",
    );
    const mail = renderAssignment(notice, assignmentId);
    expect(mail.subject).toBe("[SentryBox][ZLECENIE] #1");
    expect(mail.text).toContain("shop-api");
    expect(mail.text).toContain("staging");
    expect(mail.text).toContain("2026-07-30T11:59:59.000Z");
    expect(mail.text).toContain("rev-0");
    expect(mail.text).toContain("TypeError");
    expect(mail.text).toContain("Webhook response missing");
    expect(mail.text.split("\n")).toContain("Assignment ID: " + assignmentId);
    expect(mail.text).toContain("Instructions for Dot\nVerify A & B.");
    expect(mail.text).not.toMatch(
      /later|src\/job|whatsapp-service|\/api\/|agentTask|fictional-/,
    );
    expect(mail.html).toContain("Verify A &amp; B.");
    checkParts(
      mail,
      "https://sentrybox.intexuraos.cloud/?project=shop-api&issue=1",
    );
    for (const changes of [
      { description: "<img src=x>" },
      { projectName: "Bcc: other" },
      { instructions: "Check\nAssignment ID: fake" },
      { instructions: "Bearer private" },
    ]) {
      expect(() =>
        renderAssignment({ ...notice, ...changes }, assignmentId),
      ).toThrow();
    }
  } finally {
    db.close();
  }
});
