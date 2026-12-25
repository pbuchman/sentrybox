import { unlinkSync } from "node:fs";
import { dirname, join } from "node:path";
import { afterEach, beforeEach, expect, it } from "vitest";
import { mailFixture } from "../../test/dotmail.fixture.js";
import { createDotStore, type DotBinding } from "./grants.js";
import { dotSettings, saveSettings } from "./settings.js";

let f: ReturnType<typeof mailFixture>;
let store: ReturnType<typeof createDotStore>;
let first: DotBinding;
beforeEach(() => {
  f = mailFixture();
  store = f.provisionDot();
  first = store.current()!;
});
afterEach(() => f.close());

const connect = () => store.setConsent(first, f.provider.refreshToken)!;
const change = (bindingVersion: number) => ({
  bindingVersion,
  enabled: true,
  recipient: f.recipient,
});

it("requires a separate Gmail grant and an explicit choice after each connection", () => {
  const { config, sender, recipient } = f;
  const { ownerKey } = first;
  expect(dotSettings(first)).toEqual({
    sender,
    recipient: null,
    connected: false,
    enabled: false,
    bindingVersion: first.bindingVersion,
    lastSentAt: null,
  });
  expect(() =>
    saveSettings(config, ownerKey, change(first.bindingVersion)),
  ).toThrow();
  const connected = connect();
  expect(dotSettings(connected)).toMatchObject({
    connected: true,
    enabled: false,
    recipient: null,
  });
  const active = saveSettings(
    config,
    ownerKey,
    change(connected.bindingVersion),
  );
  expect(active).toMatchObject({ enabled: true, recipient, connected: true });
  const before = store.current()!;
  expect(store.disconnect(connected)).toBeNull();
  const disconnected = store.disconnect(before)!;
  expect(disconnected).toMatchObject({
    grant: null,
    grantId: null,
    enabled: false,
    recipient,
  });
  expect(f.sessions.read(f.id)).toMatchObject({ sub: "owner" });
  expect(store.setConsent(connected, f.provider.refreshToken)).toBeNull();
  const after = store.setConsent(disconnected, f.provider.refreshToken)!;
  expect(after).toMatchObject({
    recipient,
    enabled: false,
    recipientVersion: before.recipientVersion,
  });
  expect(after.grantId).not.toBe(before.grantId);
  expect(store.invalidate(before, "grant_lost")).toBe("replaced");
  expect(() =>
    saveSettings(config, ownerKey, change(before.bindingVersion)),
  ).toThrow();
  expect(f.provider.sent).toEqual([]);
});

it("rejects other accounts, stale writes and malformed or ambiguous settings atomically", () => {
  const connected = connect();
  const input = change(connected.bindingVersion);
  expect(() => saveSettings(f.config, "unrelated", input)).toThrow();
  const invalidChanges: object[] = [
    { ownerKey: connected.ownerKey },
    { sender: f.sender },
    { enabled: undefined },
    ...[
      "",
      "x@dotmail.com.example",
      "a@dotmail.com,b@dotmail.com",
      "x@dotmail.com\r\nBcc: other@dotmail.com",
      "x\n@dotmail.com",
      "x".repeat(243) + "@dotmail.com",
    ].map((recipient) => ({ recipient })),
  ];
  for (const invalid of invalidChanges)
    expect(() =>
      saveSettings(f.config, connected.ownerKey, { ...input, ...invalid }),
    ).toThrow();
  expect(store.current()).toEqual(connected);
  saveSettings(f.config, connected.ownerKey, input);
  expect(() =>
    saveSettings(f.config, connected.ownerKey, { ...input, enabled: false }),
  ).toThrow(expect.objectContaining({ statusCode: 409 }));
  expect(store.current()?.enabled).toBe(true);
});

it("keeps the send history through Off and isolates each address change even on returning to an old address", () => {
  const connected = connect();
  const { ownerKey } = connected;
  const enabled = saveSettings(
    f.config,
    ownerKey,
    change(connected.bindingVersion),
  );
  const recipientVersion = store.current()!.recipientVersion;
  const sent = "2026-01-02T03:04:05.000Z";
  const history = (b: DotBinding) =>
    b.ownerKey === ownerKey && b.recipientVersion === recipientVersion
      ? sent
      : null;
  const off = saveSettings(
    f.config,
    ownerKey,
    { ...change(enabled.bindingVersion), enabled: false },
    history,
  );
  expect(off).toMatchObject({
    enabled: false,
    connected: true,
    recipient: f.recipient,
    lastSentAt: sent,
  });
  expect(off.bindingVersion).toBeGreaterThan(enabled.bindingVersion);
  const edited = saveSettings(
    f.config,
    ownerKey,
    { ...change(off.bindingVersion), recipient: "another@dotmail.com" },
    history,
  );
  expect(edited.lastSentAt).toBeNull();
  const back = saveSettings(
    f.config,
    ownerKey,
    change(edited.bindingVersion),
    history,
  );
  expect(back.lastSentAt).toBeNull();
  expect(createDotStore(f.config).current()).toMatchObject({
    recipientVersion: recipientVersion + 2,
    grantId: connected.grantId,
  });
});

it("invalidates a lost grant across preference changes and fails closed on missing storage", () => {
  const connected = connect();
  const active = saveSettings(
    f.config,
    connected.ownerKey,
    change(connected.bindingVersion),
  );
  expect(store.invalidate(connected, "grant_lost")).toBe("invalidated");
  expect(store.current()).toMatchObject({
    enabled: false,
    grant: null,
    recipient: f.recipient,
    bindingVersion: active.bindingVersion + 1,
  });
  unlinkSync(join(dirname(f.config.sessionPath), "dotmail.key"));
  expect(store.current()).toBeNull();
  expect(() =>
    saveSettings(f.config, connected.ownerKey, change(active.bindingVersion)),
  ).toThrow();
});

it.each([77, 254])(
  "preserves a %i-character recipient through Off",
  (length) => {
    const { ownerKey, bindingVersion } = connect();
    const recipient =
      "a".repeat(length - "@dotmail.com".length) + "@dotmail.com";
    const active = saveSettings(f.config, ownerKey, {
      bindingVersion,
      recipient,
      enabled: true,
    });
    expect(active).toMatchObject({ recipient, enabled: true });
    const off = saveSettings(f.config, ownerKey, {
      bindingVersion: active.bindingVersion,
      recipient,
      enabled: false,
    });
    expect(off).toMatchObject({ recipient, enabled: false });
  },
);
