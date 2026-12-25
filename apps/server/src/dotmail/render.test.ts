import { expect, it } from "vitest";
import {
  seedClock,
  seedOperatorDatabase,
} from "../../test/operator-seed.fixture.js";
import { openDatabase } from "../storage/database.js";
import { previewNotice, readAssignmentNotice } from "./notice.js";
import {
  renderAssignment,
  renderNotice,
  renderTest,
  type RenderedMail,
} from "./render.js";

const consoleOrigin = new URL("https://console.example");
const delivery = "9824a6bc-a8dc-4d06-b0a2-bc7695d5303f";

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

it("renders the selected occurrence", () => {
  const db = openDatabase(":memory:");
  try {
    const { webhookId, lastMatchId } = seedOperatorDatabase(
      db,
      seedClock,
      "queue",
    );
    const instructions = "Zażółć & sprawdź.\n\nDrugi akapit ".padEnd(2000, "ą");
    const draft = previewNotice(db, webhookId, lastMatchId, instructions);
    if ("reason" in draft) throw new Error(draft.message);
    const notice = { ...draft, taskId: 42, revision: 1 };
    const mail = renderNotice(notice, consoleOrigin, delivery);
    expect(mail.subject).toBe("[SentryBox][ZLECENIE] shop-api · #42 · r1");
    expect(mail.text).toContain("rev-0");
    expect(mail.text).toContain("/?agentTask=42");
    expect(mail.text).toContain("TypeError · Webhook response missing");
    expect(mail.text).toContain("143 wystąpienia");
    expect(mail.text).toContain(lastMatchId);
    for (const [occurrenceCount, expected] of [
      [1, "1 wystąpienie"],
      [2, "2 wystąpienia"],
      [12, "12 wystąpień"],
    ] as const) {
      expect(
        renderNotice({ ...notice, occurrenceCount }, consoleOrigin, delivery)
          .text,
      ).toContain(expected + " w grupie");
    }
    expect(mail.text).toContain(delivery);
    expect(mail.text).toContain(instructions);
    expect(mail.text).not.toMatch(/later|src\/job|whatsapp-service/);
    checkParts(mail, "https://console.example/?agentTask=42");
    expect(
      renderNotice({ ...notice, instructions: null }, consoleOrigin, delivery)
        .text,
    ).toContain("Brak dodatkowych instrukcji");
    expect(() =>
      renderNotice(
        { ...notice, project: "fake\r\nBcc: forged" },
        consoleOrigin,
        delivery,
      ),
    ).toThrow();
    expect(() =>
      renderNotice(
        { ...notice, description: "<img src=x>" },
        consoleOrigin,
        delivery,
      ),
    ).toThrow();
    expect(() => renderNotice(notice, consoleOrigin, "fake\nheader")).toThrow();
  } finally {
    db.close();
  }
});
it("renders a fixed log-only sample with a code and no task", () => {
  const mail = renderTest("SB-TEST-1A2B3C4D", consoleOrigin);
  expect(mail.subject).toBe("[SentryBox][TEST] SB-TEST-1A2B3C4D");
  expect(mail.text).toContain("SB-TEST-1A2B3C4D");
  expect(mail.text).toMatch(/odnotuj/i);
  expect(mail.text).toMatch(/nie odpowiadaj/i);
  expect(mail.text).not.toContain("agentTask");
  checkParts(mail, "https://console.example/");
  expect(() =>
    renderTest("SB-TEST-1A2B3C4D\nCc: fake", consoleOrigin),
  ).toThrow();
  for (const origin of [
    "http://console.example",
    "https://demo@console.example",
    "https://console.example/sub",
    "https://console.example/?other",
    "https://console.example/#frag",
  ]) {
    expect(() => renderTest("SB-TEST-1A2B3C4D", new URL(origin))).toThrow();
  }
});

it("renders one assignment with the public project issue link and keeps untrusted text outside headers", () => {
  const db = openDatabase(":memory:");
  try {
    const { webhookId, lastMatchId } = seedOperatorDatabase(
      db,
      seedClock,
      "queue",
    );
    const notice = readAssignmentNotice(
      db,
      webhookId,
      lastMatchId,
      "Verify A & B.",
    );
    const mail = renderAssignment(notice, delivery);
    expect(mail.subject).toBe("[SentryBox][ZLECENIE] #1");
    expect(mail.text).toContain("shop-api");
    expect(mail.text).toContain("staging");
    expect(mail.text).toContain("2026-07-30T11:59:59.000Z");
    expect(mail.text).toContain("rev-0");
    expect(mail.text).toContain("TypeError");
    expect(mail.text).toContain("Webhook response missing");
    expect(mail.text.split("\n")).toContain("Assignment ID: " + delivery);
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
        renderAssignment({ ...notice, ...changes }, delivery),
      ).toThrow();
    }
  } finally {
    db.close();
  }
});
