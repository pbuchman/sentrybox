import { afterEach, beforeEach, expect, it } from "vitest";
import { mailFixture } from "../../test/dotmail.fixture.js";
import { createGmail } from "./gmail.js";

let f: ReturnType<typeof mailFixture>;
beforeEach(() => {
  f = mailFixture();
  f.provision();
});
afterEach(() => f.close());

async function sendWithRefresh(extra: object, invalid = false) {
  const b = f.store.change(f.store.current()!, (next) => {
    next.grant = f.provider.refreshToken;
    next.mode = "test";
    next.bindingVersion++;
  })!;
  f.provider.invalidSignature = invalid;
  f.provider.refresh = async () =>
    Response.json({
      access_token: "fictional-access",
      token_type: "Bearer",
      id_token: f.provider.signed(extra),
    });
  return createGmail(f.config, f.request).sendTest(
    "SB-TEST-11223344",
    b,
    () => true,
  );
}
it("accepts a signed refresh without requiring a new nonce or userinfo hd", async () => {
  expect(await sendWithRefresh({})).toMatchObject({ kind: "accepted" });
  expect(f.provider.sent).toHaveLength(1);
});

it.each([
  { email: "changed@workspace.invalid" },
  { email_verified: false },
  { sub: "another" },
  { hd: "other.invalid" },
  { aud: ["unknown", "test.apps.googleusercontent.com"] },
  { azp: "other" },
  { exp: 1 },
])(
  "rejects contradictory signed refresh data %o despite matching userinfo",
  async (changes) => {
    expect(await sendWithRefresh(changes)).toMatchObject({ kind: "rejected" });
    expect(f.provider.sent).toHaveLength(0);
  },
);

it("rejects an unsigned or incorrectly signed identity on refresh", async () => {
  expect(await sendWithRefresh({}, true)).toMatchObject({ kind: "rejected" });
  expect(f.provider.sent).toHaveLength(0);
});
