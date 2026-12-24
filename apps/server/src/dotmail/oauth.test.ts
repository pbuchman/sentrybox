import { afterEach, beforeEach, expect, it } from "vitest";
import { mailFixture } from "../../test/dotmail.fixture.js";
import type { DotBinding } from "./grants.js";
import { refreshSender } from "./oauth.js";

let f: ReturnType<typeof mailFixture>;
let connected: DotBinding;
beforeEach(() => {
  f = mailFixture();
  const store = f.provisionDot();
  connected = store.setConsent(store.current()!, f.provider.refreshToken)!;
});
afterEach(() => f.close());

function signedRefresh(extra: object, invalid = false) {
  f.provider.invalidSignature = invalid;
  f.provider.refresh = async () =>
    Response.json({
      access_token: "fictional-access",
      token_type: "Bearer",
      id_token: f.provider.signed(extra),
    });
  return refreshSender(
    f.config,
    f.request,
    connected,
    AbortSignal.timeout(1000),
  );
}
it("accepts a signed refresh without requiring a new nonce or userinfo hd", async () => {
  expect(await signedRefresh({})).toMatchObject({ kind: "verified" });
});

it.each([
  [{ email: "changed@workspace.invalid" }, "grant_lost"],
  [{ email_verified: false }, "grant_lost"],
  [{ sub: "another" }, "grant_lost"],
  [{ hd: "other.invalid" }, "grant_lost"],
  [{ azp: "other" }, "grant_lost"],
  // The provider library rejects these tokens before exposing the claims.
  [{ aud: ["unknown", "test.apps.googleusercontent.com"] }, "unavailable"],
  [{ exp: 1 }, "unavailable"],
] as const)(
  "rejects contradictory signed refresh data %o despite matching userinfo",
  async (changes, kind) => {
    expect(await signedRefresh(changes)).toEqual({ kind });
  },
);

it("rejects an unsigned or incorrectly signed identity on refresh", async () => {
  expect(await signedRefresh({}, true)).toEqual({ kind: "unavailable" });
});

it("refuses refreshed access that includes mailbox reading", async () => {
  f.provider.scope += " https://www.googleapis.com/auth/gmail.readonly";
  expect(
    await refreshSender(
      f.config,
      f.request,
      connected,
      AbortSignal.timeout(1000),
    ),
  ).toEqual({ kind: "grant_lost" });
  expect(f.provider.sent).toEqual([]);
});
