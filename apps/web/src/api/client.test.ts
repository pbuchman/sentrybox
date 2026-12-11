import { afterEach, describe, expect, it, vi } from "vitest";
import { createApiClient, createReadOnlyApi } from "./client.js";

describe("private API client", () => {
  afterEach(() => {
    vi.restoreAllMocks();
  });

  it("preserves repeated filters and server-returned nullable query values", async () => {
    const fetcher = vi.fn(
      async () =>
        new Response(
          JSON.stringify({ items: [], nextCursor: null, facets: {} }),
          { status: 200, headers: { "Content-Type": "application/json" } },
        ),
    );
    const api = createApiClient(fetcher);
    const filters = new URLSearchParams();
    filters.append("release", "~v1:n");
    filters.append("release", "~v1:s:YWJj");
    filters.append("environment", "prod");
    filters.set("status", "unresolved");

    await api.listIssues(filters);

    expect(fetcher).toHaveBeenCalledWith(
      "/api/issues?release=%7Ev1%3An&release=%7Ev1%3As%3AYWJj&environment=prod&status=unresolved",
      expect.objectContaining({ headers: { Accept: "application/json" } }),
    );
  });

  it.each([
    ["resolveIssue", "/api/issues/41/resolve"],
    ["reopenIssue", "/api/issues/41/reopen"],
    ["retryDelivery", "/api/webhook-deliveries/77/retry"],
  ] as const)("%s sends a same-origin JSON POST", async (method, path) => {
    const fetcher = vi.fn(
      async () =>
        new Response(JSON.stringify({ id: 41 }), {
          status: 200,
          headers: { "Content-Type": "application/json" },
        }),
    );
    const api = createApiClient(fetcher);

    await api[method](method === "retryDelivery" ? 77 : 41);

    expect(fetcher).toHaveBeenCalledWith(path, {
      method: "POST",
      headers: {
        Accept: "application/json",
        "Content-Type": "application/json",
      },
      body: "{}",
    });
  });

  it("deletes with a non-empty same-origin JSON request", async () => {
    const fetcher = vi.fn(async () => new Response(null, { status: 204 }));
    const api = createApiClient(fetcher);

    await api.deleteIssue(41);

    expect(fetcher).toHaveBeenCalledWith("/api/issues/41", {
      method: "DELETE",
      headers: {
        Accept: "application/json",
        "Content-Type": "application/json",
      },
      body: "{}",
    });
  });

  it("uses the occurrence rowId for event routes and downloads", async () => {
    const fetcher = vi.fn(
      async () =>
        new Response(JSON.stringify({ id: 501, eventId: "sdk-event" }), {
          status: 200,
          headers: { "Content-Type": "application/json" },
        }),
    );
    const api = createApiClient(fetcher);

    await api.getEvent(501);

    expect(fetcher).toHaveBeenCalledWith(
      "/api/events/501",
      expect.objectContaining({ headers: { Accept: "application/json" } }),
    );
    expect(api.eventDownload(501)).toEqual({
      href: "/api/events/501/download",
    });
  });

  it("returns null only for a missing occurrence and encodes its SDK id", async () => {
    const fetcher = vi
      .fn()
      .mockResolvedValueOnce(new Response(null, { status: 404 }))
      .mockResolvedValueOnce(new Response(null, { status: 503 }));
    const api = createApiClient(fetcher);
    await expect(api.getIssueEvent(41, "sdk/id?x")).resolves.toBeNull();
    expect(fetcher).toHaveBeenCalledWith(
      "/api/issues/41/events/by-id?eventId=sdk%2Fid%3Fx",
      expect.objectContaining({ headers: { Accept: "application/json" } }),
    );
    await expect(api.getIssueEvent(41, "sdk/id?x")).rejects.toThrow("503");
  });

  it("passes an opaque cursor when loading another occurrence page", async () => {
    const fetcher = vi.fn(
      async () =>
        new Response(JSON.stringify({ items: [], nextCursor: null }), {
          status: 200,
          headers: { "Content-Type": "application/json" },
        }),
    );
    const api = createApiClient(fetcher);

    await api.listIssueEvents(41, "opaque+/cursor");

    expect(fetcher).toHaveBeenCalledWith(
      "/api/issues/41/events?cursor=opaque%2B%2Fcursor",
      expect.objectContaining({ headers: { Accept: "application/json" } }),
    );
  });
});

describe("batch write acknowledgements", () => {
  const resolved = {
    id: 41,
    status: "resolved",
    generation: 1,
    resolvedAt: "2026-07-29T11:58:00.000Z",
  };
  it("requires non-redirected exact contract responses", async () => {
    const fetcher = vi
      .fn()
      .mockResolvedValueOnce(new Response(null, { status: 204 }))
      .mockResolvedValueOnce(new Response(null, { status: 202 }))
      .mockResolvedValueOnce(Response.json(resolved))
      .mockResolvedValueOnce(Response.json({ ...resolved, id: 42 }))
      .mockResolvedValueOnce(Response.json({ id: 41, status: "resolved" }))
      .mockResolvedValueOnce(new Response("<html>sign in</html>"))
      .mockResolvedValueOnce(new Response(null, { status: 302 }))
      .mockResolvedValueOnce(
        Object.defineProperty(
          new Response(null, { status: 204 }),
          "redirected",
          {
            value: true,
          },
        ),
      );
    const api = createApiClient(fetcher);
    await expect(api.mutateIssue("delete", 41)).resolves.toBe("confirmed");
    await expect(api.mutateIssue("delete", 41)).resolves.toBe("unknown");
    await expect(api.mutateIssue("resolve", 41)).resolves.toBe("confirmed");
    for (let index = 0; index < 4; index += 1) {
      await expect(api.mutateIssue("resolve", 41)).resolves.toBe("unknown");
    }
    await expect(api.mutateIssue("delete", 41)).resolves.toBe("unknown");
    expect(fetcher).toHaveBeenNthCalledWith(
      1,
      "/api/issues/41",
      expect.objectContaining({
        method: "DELETE",
        redirect: "error",
        body: "{}",
      }),
    );
    expect(fetcher).toHaveBeenNthCalledWith(
      3,
      "/api/issues/41/resolve",
      expect.objectContaining({
        method: "POST",
        redirect: "error",
        body: "{}",
      }),
    );
  });

  it("distinguishes issue-not-found from proxy and transport failures", async () => {
    const fetcher = vi
      .fn()
      .mockResolvedValueOnce(
        Response.json(
          { error: { code: "not_found", message: "Issue not found" } },
          { status: 404 },
        ),
      )
      .mockResolvedValueOnce(
        Response.json(
          { error: { code: "not_found", message: "Route not found" } },
          { status: 404 },
        ),
      )
      .mockResolvedValueOnce(new Response("proxy", { status: 404 }))
      .mockResolvedValueOnce(new Response(null, { status: 403 }))
      .mockResolvedValueOnce(new Response(null, { status: 503 }))
      .mockRejectedValueOnce(new TypeError("disconnected"));
    const api = createApiClient(fetcher);
    for (const outcome of [
      "missing",
      "unknown",
      "unknown",
      "rejected",
      "unknown",
      "unknown",
    ]) {
      await expect(api.mutateIssue("delete", 41)).resolves.toBe(outcome);
    }
    expect(fetcher).toHaveBeenCalledTimes(6);
  });

  it("does not allow batch mutations through a read-only transport", async () => {
    const fetcher = vi.fn();
    const api = createReadOnlyApi(createApiClient(fetcher));
    await expect(api.mutateIssue("resolve", 41)).rejects.toThrow(
      "Mutations are disabled",
    );
    expect(fetcher).not.toHaveBeenCalled();
  });
});
