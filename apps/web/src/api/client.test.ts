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

  it.each([
    {
      path: "/api/issues/41",
      request: (api: ReturnType<typeof createApiClient>, signal: AbortSignal) =>
        api.getIssue(41, signal),
    },
    {
      path: "/api/issues/41/events?cursor=cursor",
      request: (api: ReturnType<typeof createApiClient>, signal: AbortSignal) =>
        api.listIssueEvents(41, "cursor", signal),
    },
    {
      path: "/api/issues/41/events/by-id?eventId=sdk-event",
      request: (api: ReturnType<typeof createApiClient>, signal: AbortSignal) =>
        api.getIssueEvent(41, "sdk-event", signal),
    },
    {
      path: "/api/events/501",
      request: (api: ReturnType<typeof createApiClient>, signal: AbortSignal) =>
        api.getEvent(501, signal),
    },
  ])(
    "retries one transport interruption for $path",
    async ({ path, request }) => {
      const signal = new AbortController().signal;
      const fetcher = vi
        .fn()
        .mockRejectedValueOnce(new TypeError("Failed to fetch"))
        .mockResolvedValueOnce(Response.json({ id: 501 }));
      await expect(request(createApiClient(fetcher), signal)).resolves.toEqual({
        id: 501,
      });
      expect(fetcher).toHaveBeenCalledTimes(2);
      for (const [url, options] of fetcher.mock.calls) {
        expect(url).toBe(path);
        expect(options).toMatchObject({ method: "GET", signal });
      }
    },
  );

  it("does not retry cancelled evidence reads or fetches already aborted", async () => {
    const controller = new AbortController();
    const fetcher = vi.fn(async () => {
      controller.abort();
      throw new TypeError("Failed to fetch");
    });
    const api = createApiClient(fetcher);
    await expect(api.getEvent(501, controller.signal)).rejects.toThrow();
    await expect(api.getIssue(41, controller.signal)).rejects.toMatchObject({
      name: "AbortError",
    });
    expect(fetcher).toHaveBeenCalledOnce();
  });

  it("does not retry after an abort between the first failure and the replay", async () => {
    vi.useFakeTimers();
    try {
      const controller = new AbortController();
      const fetcher = vi
        .fn()
        .mockRejectedValue(new TypeError("Failed to fetch"));
      const settled = createApiClient(fetcher).getEvent(501, controller.signal);
      const rejected = expect(settled).rejects.toMatchObject({
        name: "AbortError",
      });
      await vi.advanceTimersByTimeAsync(0);
      controller.abort();
      await vi.runAllTimersAsync();
      await rejected;
      expect(fetcher).toHaveBeenCalledOnce();
    } finally {
      vi.useRealTimers();
    }
  });

  it("returns the second transport failure without a third evidence request", async () => {
    const fetcher = vi
      .fn()
      .mockRejectedValueOnce(new TypeError("network changed"))
      .mockRejectedValueOnce(new TypeError("still offline"));
    await expect(createApiClient(fetcher).getEvent(501)).rejects.toThrow(
      "still offline",
    );
    expect(fetcher).toHaveBeenCalledTimes(2);
  });

  it("does not retry evidence HTTP errors or unreadable success bodies", async () => {
    const fetcher = vi
      .fn()
      .mockResolvedValueOnce(new Response(null, { status: 503 }))
      .mockResolvedValueOnce(
        Object.assign(new Response(""), {
          json: async () => {
            throw new TypeError("body stream closed");
          },
        }),
      );
    const api = createApiClient(fetcher);
    await expect(api.getIssue(41)).rejects.toThrow("503");
    await expect(api.getEvent(501)).rejects.toThrow("body stream closed");
    expect(fetcher).toHaveBeenCalledTimes(2);
  });

  it("never replays a mutation or a non-evidence read after a lost response", async () => {
    const fetcher = vi.fn().mockRejectedValue(new TypeError("Failed to fetch"));
    const api = createApiClient(fetcher);
    await expect(api.resolveIssue(41)).rejects.toThrow("Failed to fetch");
    await expect(api.deleteIssue(41)).rejects.toThrow("Failed to fetch");
    await expect(api.listIssues(new URLSearchParams())).rejects.toThrow(
      "Failed to fetch",
    );
    expect(fetcher).toHaveBeenCalledTimes(3);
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

describe("project provisioning transport", () => {
  const form = { slug: "fixture-project", name: "Fixture project" };
  const project = { ...form, id: "2", enabled: true };
  const token = "f".repeat(64);
  const operation = "ebf7c878-ebac-4f3d-b8c1-3f21d0727233";
  const receipt = {
    project,
    ingest: {
      environment: "staging",
      url: "https://ingest.example.test/api/2/envelope/",
      dsn: `https://${"a".repeat(32)}@ingest.example.test/2`,
    },
  };
  it("treats a readonly proxy as unable to create even with a capable backend", async () => {
    const fetcher = vi.fn(async () =>
      Response.json({ items: [project], canCreate: true }),
    );
    const api = createReadOnlyApi(createApiClient(fetcher));
    const signal = new AbortController().signal;
    await expect(api.listProjects(signal)).resolves.toEqual({
      items: [project],
      canCreate: false,
    });
    await expect(
      api.createProject(form, token, operation, signal),
    ).resolves.toEqual({ kind: "denied" });
    expect(fetcher).toHaveBeenCalledOnce();
    expect(fetcher).toHaveBeenCalledWith(
      "/api/projects",
      expect.objectContaining({
        cache: "no-store",
        redirect: "error",
        signal,
        headers: { Accept: "application/json" },
      }),
    );
  });

  it("accepts only matched staging receipts and never returns arbitrary error details", async () => {
    const fetcher = vi
      .fn()
      .mockResolvedValueOnce(Response.json(receipt, { status: 201 }))
      .mockResolvedValueOnce(
        Response.json(
          { ...receipt, ingest: { ...receipt.ingest, environment: "prod" } },
          { status: 200 },
        ),
      )
      .mockResolvedValueOnce(
        Response.json(
          {
            ...receipt,
            ingest: {
              ...receipt.ingest,
              url: "https://another.example.test/api/2/envelope/",
            },
          },
          { status: 200 },
        ),
      )
      .mockResolvedValueOnce(
        Response.json({ ...receipt, authorization: token }, { status: 200 }),
      )
      .mockResolvedValueOnce(Response.json({ message: token }, { status: 409 }))
      .mockRejectedValueOnce(new Error(token));
    const api = createApiClient(fetcher);
    const signal = new AbortController().signal;
    await expect(
      api.createProject(form, token, operation, signal),
    ).resolves.toEqual({ kind: "created", receipt });
    for (let attempt = 0; attempt < 3; attempt++) {
      await expect(
        api.createProject(form, token, operation, signal),
      ).resolves.toEqual({ kind: "uncertain" });
    }
    await expect(
      api.createProject(form, token, operation, signal),
    ).resolves.toEqual({ kind: "conflict" });
    await expect(
      api.createProject(form, token, operation, signal),
    ).resolves.toEqual({ kind: "uncertain" });
    const [path, init] = fetcher.mock.calls[0] as [string, RequestInit];
    expect(path).toBe("/api/projects");
    expect(init).toMatchObject({
      method: "POST",
      cache: "no-store",
      mode: "same-origin",
      redirect: "error",
      signal,
      body: JSON.stringify(form),
    });
    expect(
      new Headers(init.headers).get("Authorization") === `Bearer ${token}`,
    ).toBe(true);
    expect(new Headers(init.headers).get("Idempotency-Key")).toBe(operation);
  });
});
