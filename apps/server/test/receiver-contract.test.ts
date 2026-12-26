import { describe, expect, it } from "vitest";
import {
  createSentryEventAlertBody,
  createStoredSentryEventAlertHeaders,
} from "../src/webhooks/payload.js";
import { signWebhookBody } from "../src/webhooks/signature.js";
import { FixtureReceiver } from "./receiver-contract.fixture.js";

const fixtureSecret = "synthetic-receiver-contract";
const origin = "https://hub.example.test:8443";
const currentAttempt = "00000000-0000-4000-8000-000000000001";
const secondAllowedAttempt = "00000000-0000-4000-8000-000000000003";
const otherAttempt = "00000000-0000-4000-8000-000000000002";

function notification(
  taskId: string,
  dispatchAttemptId: string,
  eventId: string,
  issueId = 41,
) {
  const body = createSentryEventAlertBody({
    privateHubOrigin: new URL(origin),
    organizationSlug: "sample",
    projectId: 1,
    projectSlug: "backend",
    environment: "dev",
    issueId,
    eventId,
    title: "Fixture failure",
    taskId,
    dispatchAttemptId,
  });
  const headers = createStoredSentryEventAlertHeaders({
    signature: signWebhookBody(body, fixtureSecret),
    deliveryId: `00000000-0000-4000-8000-${eventId.slice(0, 12)}`,
  });
  return { body, headers };
}

function receiver() {
  return new FixtureReceiver({
    secret: fixtureSecret,
    origin,
    organization: "sample",
    projectId: "1",
    projectSlug: "backend",
    environment: "dev",
    budget: 1,
    // This association exists before delivery and is owned by the receiver.
    tasks: new Map([
      [
        "task_primary",
        { projectId: "1", environment: "dev", attemptId: currentAttempt },
      ],
      [
        "task_second",
        { projectId: "1", environment: "dev", attemptId: secondAllowedAttempt },
      ],
      [
        "task_other",
        { projectId: "2", environment: "dev", attemptId: otherAttempt },
      ],
    ]),
  });
}

describe("receiver authorization contract using signed SentryBox notifications", () => {
  it("creates zero work for a signed task from another project or an attempt belonging to another task", () => {
    const fixture = receiver();
    expect(
      fixture.receive(notification("task_other", otherAttempt, "a".repeat(32))),
    ).toBe("unrelated");
    expect(
      fixture.receive(
        notification("task_primary", otherAttempt, "b".repeat(32)),
      ),
    ).toBe("unrelated");
    expect(fixture.workCount).toBe(0);
  });

  it("creates one authorized item, deduplicates retries and enforces the receiver budget", () => {
    const fixture = receiver();
    const first = notification("task_primary", currentAttempt, "c".repeat(32));
    expect(fixture.receive(first)).toBe("queued");
    expect(fixture.receive(first)).toBe("duplicate");
    const redelivery = {
      ...first,
      headers: {
        ...first.headers,
        "X-Error-Hub-Delivery": "00000000-0000-4000-8000-000000000099",
      },
    };
    expect(fixture.receive(redelivery)).toBe("duplicate");
    expect(
      fixture.receive(
        notification("task_second", secondAllowedAttempt, "d".repeat(32), 42),
      ),
    ).toBe("over_budget");
    expect(fixture.workCount).toBe(1);
  });

  it("rejects changed bytes before applying the receiver policy", () => {
    const fixture = receiver();
    const signed = notification("task_primary", currentAttempt, "c".repeat(32));
    expect(
      fixture.receive({
        ...signed,
        body: Buffer.concat([signed.body, Buffer.from(" ")]),
      }),
    ).toBe("invalid_signature");
    expect(fixture.workCount).toBe(0);
  });
});
