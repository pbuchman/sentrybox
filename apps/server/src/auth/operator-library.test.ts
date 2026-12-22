import { it, expect } from "vitest";
import { createPrivateApp } from "../private-app.js";
import { createOperationsContext } from "../operations.js";
import { openDatabase } from "../storage/database.js";
import { openSessions } from "./sessions.js";

it("two_clients_one_library", async () => {
  const origin = "https://operator.test";
  const host = "operator.test";
  const viewer = { email: "a@workspace.test", name: null, picture: null };
  const sessions = openSessions(":memory:", Date.now);
  const db = openDatabase(":memory:");
  const unexpected = () => {
    throw new Error("Provider not used by this test");
  };
  const app = createPrivateApp({
    auth: {
      mode: "google",
      google: { begin: unexpected, finish: unexpected },
      sessions,
      registry: { verify: () => null, reload() {} },
    },
    operations: createOperationsContext(),
    database: db,
    organizationSlug: "org",
    privateOrigin: new URL(origin),
    allowedHosts: [host],
    allowedOrigins: [origin],
    publicIngestHosts: ["public.test"],
  });
  try {
    const cookie =
      "__Host-sentrybox=" + sessions.issue("issuer", "account-a", viewer);
    const browser = await app.inject({
      url: "/auth/session",
      headers: { host, cookie },
    });
    const web = { host, cookie, origin, "x-csrf-token": browser.json().csrf };
    const mobile = {
      host,
      authorization:
        "SentryBox-Mobile " +
        sessions.issueMobile("issuer", "account-a", viewer),
    };
    const other = {
      host,
      authorization:
        "SentryBox-Mobile " +
        sessions.issueMobile("issuer", "account-b", viewer),
    };
    const get = (headers: Record<string, string>) =>
      app.inject({ url: "/auth/library", headers });
    const put = (headers: Record<string, string>, payload: object) =>
      app.inject({ url: "/auth/library", method: "PUT", headers, payload });
    const initial = await get(mobile);
    expect(initial.statusCode).toBe(200);
    expect(initial.json()).toEqual({ revision: 0, views: [], favourites: [] });
    const proposed = {
      revision: 0,
      views: [
        {
          name: "A production",
          params: "project=A&environment=prod",
          includeText: false,
        },
      ],
      favourites: ["A"],
    };
    expect((await put(web, proposed)).statusCode).toBe(200);
    expect((await get(mobile)).json()).toEqual({ ...proposed, revision: 1 });
    const staleWrite = await put(mobile, { ...proposed, favourites: ["B"] });
    expect(staleWrite.statusCode).toBe(409);
    expect(staleWrite.json()).toEqual({ ...proposed, revision: 1 });
    expect((await get(other)).json()).toEqual({
      revision: 0,
      views: [],
      favourites: [],
    });
    expect(
      (
        await put(web, {
          ...proposed,
          revision: 1,
          views: [
            {
              ...proposed.views[0],
              params: "project=A&query=private",
              includeText: false,
            },
          ],
        })
      ).statusCode,
    ).toBe(400);
    expect(
      (
        await put(web, {
          ...proposed,
          revision: 1,
          views: [
            {
              ...proposed.views[0],
              params: "project=A&query=" + "x".repeat(65_536),
              includeText: true,
            },
          ],
        })
      ).statusCode,
    ).toBe(413);
    const changed = {
      ...proposed,
      revision: 1,
      views: [{ ...proposed.views[0], name: "Renamed" }],
      favourites: ["B"],
    };
    expect((await put(mobile, changed)).json()).toEqual({
      ...changed,
      revision: 2,
    });
    expect((await get(web)).json()).toEqual({ ...changed, revision: 2 });
    expect(
      (await put(web, { ...changed, revision: 2, views: [] })).statusCode,
    ).toBe(200);
    expect((await get(mobile)).json().views).toEqual([]);
    expect(
      (
        await app.inject({
          url: "/auth/preferences",
          method: "POST",
          headers: web,
          payload: { lastScope: "project=C" },
        })
      ).statusCode,
    ).toBe(204);
    expect((await get(mobile)).json()).not.toHaveProperty("lastScope");
  } finally {
    await app.close();
    sessions.close();
    db.close();
  }
});
