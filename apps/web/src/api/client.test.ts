import { afterEach, describe, expect, it, vi } from "vitest";
import { createApiClient, createReadOnlyApi } from "./client.js";
import { createFixtureApi } from "./fixture-api.js";

const validator = '"' + "a".repeat(43) + '"';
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

  const receipt = {
    id: 88,
    deliveryId: "retry-88",
    originalOutboxId: 77,
    state: "pending",
    attempts: 0,
    requestedAt: "2026-07-30T12:00:00.000Z",
    attemptedAt: null,
    lastError: null,
  };
  it("queues the original outbox ID once with no issue condition", async () => {
    const fetcher = vi.fn(async () => Response.json(receipt, { status: 202 }));
    const api = createApiClient(fetcher);
    await expect(api.retryDelivery(77)).resolves.toEqual(receipt);
    expect(fetcher).toHaveBeenCalledExactlyOnceWith(
      "/api/webhook-deliveries/77/retry",
      {
        method: "POST",
        mode: "same-origin",
        credentials: "same-origin",
        cache: "no-store",
        redirect: "error",
        headers: {
          Accept: "application/json",
          "Content-Type": "application/json",
        },
        body: "{}",
      },
    );
  });
  it.each([
    [200, receipt],
    [202, { ...receipt, id: 0 }],
    [202, { ...receipt, deliveryId: "" }],
    [202, { ...receipt, originalOutboxId: 78 }],
    [202, { ...receipt, state: "delivered" }],
    [202, { ...receipt, attempts: 1 }],
    [202, { ...receipt, attemptedAt: receipt.requestedAt }],
    [202, { ...receipt, lastError: "already tried" }],
    [202, { ...receipt, requestedAt: "invalid" }],
    [202, null],
  ] as const)(
    "rejects foreign or incompatible queue receipts (%i) without replay",
    async (status, payload) => {
      const fetcher = vi.fn(async () => Response.json(payload, { status }));
      await expect(
        createApiClient(fetcher).retryDelivery(77),
      ).rejects.toThrow();
      expect(fetcher).toHaveBeenCalledTimes(1);
    },
  );
  it("rejects a redirected receipt, lost response and invalid original outbox ID", async () => {
    const redirected = Response.json(receipt, { status: 202 });
    Object.defineProperty(redirected, "redirected", { value: true });
    const fetcher = vi
      .fn()
      .mockResolvedValueOnce(redirected)
      .mockRejectedValueOnce(new TypeError("Disconnected"));
    const api = createApiClient(fetcher);
    await expect(api.retryDelivery(77)).rejects.toThrow();
    await expect(api.retryDelivery(77)).rejects.toThrow();
    for (const id of [0, 1.5, Number.NaN])
      await expect(api.retryDelivery(id)).rejects.toThrow();
    expect(fetcher).toHaveBeenCalledTimes(2);
  });
  it.each([404, 409])("exposes HTTP %i for reconciliation", async (status) => {
    const fetcher = vi.fn(async () =>
      Response.json({ error: { message: "Unable to queue" } }, { status }),
    );
    await expect(
      createApiClient(fetcher).retryDelivery(77),
    ).rejects.toMatchObject({ status });
    expect(fetcher).toHaveBeenCalledTimes(1);
  });
  it("reads a valid operator issue without a cache or redirect", async () => {
    const issue = await createFixtureApi().getIssue(41);
    const snapshot = { issue, groupValidator: validator };
    const fetcher = vi.fn(async () => Response.json(snapshot));
    const signal = new AbortController().signal;
    await expect(
      createApiClient(fetcher).getOperatorIssue(41, signal),
    ).resolves.toEqual(snapshot);
    expect(fetcher).toHaveBeenCalledExactlyOnceWith(
      "/api/issues/41?view=operator",
      expect.objectContaining({
        method: "GET",
        signal,
        cache: "no-store",
        redirect: "error",
      }),
    );
  });

  it("rejects malformed or foreign operator snapshots before publishing details", async () => {
    const issue = await createFixtureApi().getIssue(42);
    for (const snapshot of [
      issue,
      { issue, groupValidator: "not-an-issue-validator" },
      { issue: { ...issue, id: 41 }, groupValidator: validator },
      { issue: { ...issue, occurrenceCount: 0 }, groupValidator: validator },
      {
        issue: { ...issue, project: { ...issue.project, id: "?" } },
        groupValidator: validator,
      },
      { issue: { ...issue, deliveries: [null] }, groupValidator: validator },
    ]) {
      const fetcher = vi.fn(async () => Response.json(snapshot));
      await expect(
        createApiClient(fetcher).getOperatorIssue(42),
      ).rejects.toThrow("Incompatible operator response");
      expect(fetcher).toHaveBeenCalledTimes(1);
    }
  });

  it("requests fresh issue evidence for a delivery review", async () => {
    const fetcher = vi.fn(async () => Response.json({ id: 41 }));
    await createApiClient(fetcher).getIssue(41);
    expect(fetcher).toHaveBeenCalledWith(
      "/api/issues/41",
      expect.objectContaining({
        method: "GET",
        cache: "no-store",
        redirect: "error",
        mode: "same-origin",
      }),
    );
  });
  it("deletes with a non-empty same-origin JSON request", async () => {
    const fetcher = vi.fn(async () => new Response(null, { status: 204 }));
    const api = createApiClient(fetcher);

    await api.mutateIssue("delete", 41, validator);

    expect(fetcher).toHaveBeenCalledWith("/api/issues/41", {
      method: "DELETE",
      redirect: "error",
      headers: {
        "If-Match": validator,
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
    await expect(api.mutateIssue("resolve", 41, validator)).resolves.toBe(
      "unknown",
    );
    await expect(api.mutateIssue("delete", 41, validator)).resolves.toBe(
      "unknown",
    );
    await expect(api.listIssues(new URLSearchParams())).rejects.toThrow(
      "Failed to fetch",
    );
    expect(fetcher).toHaveBeenCalledTimes(3);
  });

  it("requests an explicit streaming gzip file for a whole issue", () => {
    const api = createApiClient(vi.fn());
    expect(api.issueDownload(41)).toEqual({
      href: "/api/issues/41/download?archive=gzip",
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
  it("requires one valid condition on every action and the expected reopened shape", async () => {
    const fetcher = vi
      .fn()
      .mockResolvedValueOnce(
        Response.json({ ...resolved, status: "unresolved", resolvedAt: null }),
      )
      .mockResolvedValueOnce(
        Response.json({ ...resolved, status: "unresolved" }),
      )
      .mockResolvedValueOnce(
        Response.json({
          ...resolved,
          status: "unresolved",
          resolvedAt: null,
          generation: 0,
        }),
      )
      .mockResolvedValueOnce(
        Response.json(
          { error: { code: "stale_issue", message: "This issue changed." } },
          { status: 412 },
        ),
      )
      .mockResolvedValueOnce(Response.json(resolved))
      .mockResolvedValueOnce(new Response(null, { status: 204 }));
    const api = createApiClient(fetcher);
    for (const condition of ["", "unquoted", "*"])
      await expect(api.mutateIssue("delete", 41, condition)).resolves.toBe(
        "rejected",
      );
    expect(fetcher).not.toHaveBeenCalled();
    for (const expected of ["confirmed", "unknown", "unknown"])
      await expect(api.mutateIssue("reopen", 41, validator)).resolves.toBe(
        expected,
      );
    await expect(api.mutateIssue("resolve", 41, validator)).resolves.toBe(
      "stale",
    );
    await expect(api.mutateIssue("resolve", 41, validator)).resolves.toBe(
      "confirmed",
    );
    await expect(api.mutateIssue("delete", 41, validator)).resolves.toBe(
      "confirmed",
    );
    expect(fetcher).toHaveBeenCalledTimes(6);
    expect(fetcher.mock.calls[0]?.[0]).toBe("/api/issues/41/reopen");
    for (const [, init] of fetcher.mock.calls)
      expect(init).toMatchObject({
        body: "{}",
        redirect: "error",
        headers: {
          "If-Match": validator,
          "Content-Type": "application/json",
          Accept: "application/json",
        },
      });
  });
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
    await expect(api.mutateIssue("delete", 41, validator)).resolves.toBe(
      "confirmed",
    );
    await expect(api.mutateIssue("delete", 41, validator)).resolves.toBe(
      "unknown",
    );
    await expect(api.mutateIssue("resolve", 41, validator)).resolves.toBe(
      "confirmed",
    );
    for (let index = 0; index < 4; index += 1) {
      await expect(api.mutateIssue("resolve", 41, validator)).resolves.toBe(
        "unknown",
      );
    }
    await expect(api.mutateIssue("delete", 41, validator)).resolves.toBe(
      "unknown",
    );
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
      await expect(api.mutateIssue("delete", 41, validator)).resolves.toBe(
        outcome,
      );
    }
    expect(fetcher).toHaveBeenCalledTimes(6);
  });

  it("does not allow lifecycle mutations or retries through a read-only transport", async () => {
    const fetcher = vi.fn();
    const api = createReadOnlyApi(createApiClient(fetcher));
    await expect(api.retryDelivery(77)).rejects.toThrow(
      "Mutations are disabled",
    );
    await expect(api.mutateIssue("reopen", 41, validator)).rejects.toThrow(
      "Mutations are disabled",
    );
    await expect(api.mutateIssue("delete", 41, validator)).rejects.toThrow(
      "Mutations are disabled",
    );
    await expect(api.mutateIssue("resolve", 41, validator)).rejects.toThrow(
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

// Captured via the private Fastify application with the synthetic SQLite seed.
describe("operator responses from the private app", () => {
  const signal = new AbortController().signal;
  const list = {
    v: 1,
    items: [
      {
        id: 1,
        project: {
          id: "1",
          slug: "shop-api",
          name: "PPPPPPPPPPPPPPPPPPPPPPPPPPPPPP",
        },
        title: "TypeError: Webhook response missing",
        status: "unresolved",
        generation: 1,
        count: 143,
        occurrenceCount: 143,
        matchingCount: 48,
        matchingEventId: "00000000000000000000000000000002",
        firstSeen: "2026-07-30T11:57:38.000Z",
        lastSeen: "2026-07-30T12:00:00.000Z",
        lastReceivedAt: "2026-07-30T12:00:00.000Z",
        highestLevel: "fatal",
        resolvedAt: null,
        createdAt: "2026-07-30T12:00:00.000Z",
        updatedAt: "2026-07-30T12:00:00.000Z",
        firstMatchingAt: "2026-07-30T11:57:38.000Z",
        lastMatchingAt: "2026-07-30T11:59:59.000Z",
        matchingLevel: "error",
        validator: '"iYTJxP5OaPdIO_3HPHfABjTaZjsOO8jDe7Sb-zaobGE"',
        source: {
          service: "whatsapp-service",
          environment: "staging",
          release: "rev-0",
          exceptionType: "TypeError",
          title: "TypeError: Webhook response missing",
          culprit: "handleWebhook",
        },
        bins: [
          0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0,
          48,
        ],
      },
    ],
    facets: {
      project: [
        {
          value: "shop-api",
          label: "PPPPPPPPPPPPPPPPPPPPPPPPPPPPPP",
          count: 48,
          queryValue: "shop-api",
        },
      ],
      release: [
        {
          value: "later",
          queryValue: "~v1:s:bGF0ZXI",
          label: "later",
          count: 95,
        },
        {
          value: "rev-0",
          queryValue: "~v1:s:cmV2LTA",
          label: "rev-0",
          count: 48,
        },
      ],
      environment: [
        {
          value: "staging",
          queryValue: "staging",
          label: "staging",
          count: 48,
        },
      ],
      service: [
        {
          value: "whatsapp-service",
          queryValue: "~v1:s:d2hhdHNhcHAtc2VydmljZQ",
          label: "whatsapp-service",
          count: 48,
        },
      ],
      level: [
        { value: "error", queryValue: "error", label: "error", count: 48 },
      ],
      status: [
        {
          value: "unresolved",
          queryValue: "unresolved",
          label: "unresolved",
          count: 48,
        },
      ],
    },
    revision: "LBhE-bIOssum9UQC-FNaIev4IqZsi1UgOCdgPFQGuQU",
    serverTime: "2026-07-30T12:00:00.000Z",
    asOf: "2026-07-30T12:00:00.000Z",
    chartFrom: "2026-06-30T12:00:00.000Z",
    chartTo: "2026-07-30T12:00:00.000Z",
    from: null,
    to: null,
    nextCursor: null,
  };
  const history = {
    v: 1,
    mode: "matching",
    asOf: "2026-07-30T12:00:00.000Z",
    validator: '"iYTJxP5OaPdIO_3HPHfABjTaZjsOO8jDe7Sb-zaobGE"',
    retainedCount: 143,
    matchingCount: 48,
    firstId: "0000000000000000000000000000008f",
    latestId: "00000000000000000000000000000002",
    membership: "matching",
    selectedId: "00000000000000000000000000000002",
    olderId: "00000000000000000000000000000005",
    newerId: null,
    items: [
      {
        id: "00000000000000000000000000000002",
        rowId: 2,
        issueId: 1,
        projectId: 1,
        projectSlug: "shop-api",
        issueGeneration: 1,
        environment: "staging",
        release: "rev-0",
        service: "whatsapp-service",
        level: "error",
        platform: "node",
        title: "TypeError: Webhook response missing",
        message: "Webhook response missing",
        exceptionType: "TypeError",
        culprit: "handleWebhook",
        occurredAt: "2026-07-30T11:59:59.000Z",
        receivedAt: "2026-07-30T12:00:00.000Z",
        requestId: null,
        traceId: null,
        taskId: null,
        truncated: false,
      },
      {
        id: "00000000000000000000000000000005",
        rowId: 5,
        issueId: 1,
        projectId: 1,
        projectSlug: "shop-api",
        issueGeneration: 1,
        environment: "staging",
        release: "rev-0",
        service: "whatsapp-service",
        level: "error",
        platform: "node",
        title: "TypeError: Webhook response missing",
        message: "Webhook response missing",
        exceptionType: "TypeError",
        culprit: "handleWebhook",
        occurredAt: "2026-07-30T11:59:56.000Z",
        receivedAt: "2026-07-30T12:00:00.000Z",
        requestId: null,
        traceId: null,
        taskId: null,
        truncated: false,
      },
    ],
    olderCursor:
      "WzEsIjhPOVhaMXFaa1luVVVRTS1GbGJqeXdpSDR2Tk9GdVYwRGJUcUs0Wm9mQTgiLFsiMjAyNi0wNy0zMFQxMTo1OTo1Ni4wMDBaIiwiMDAwMDAwMDAwMDAwMDAwMDAwMDAwMDAwMDAwMDAwMDUiXV0",
    newerCursor: null,
  };
  const counts = {
    v: 1,
    counts: { "shop-api": 13, billing: 1, done: 0, disabled: 1, empty: 0 },
  };
  const params = new URLSearchParams(
    "project=shop-api&environment=staging&release=rev-0&issueId=1",
  );
  const historyParams = new URLSearchParams(
    "project=shop-api&environment=staging&release=rev-0&limit=2",
  );
  it("accepts the exact versioned samples, bypasses caches and refuses redirects", async () => {
    const fetcher = vi
      .fn()
      .mockResolvedValueOnce(Response.json(list))
      .mockResolvedValueOnce(Response.json(history))
      .mockResolvedValueOnce(Response.json(counts));
    const api = createApiClient(fetcher);
    expect(await api.operatorIssues(params, signal)).toEqual(list);
    expect(await api.operatorHistory(1, historyParams, signal)).toEqual(
      history,
    );
    expect(await api.projectCounts(signal)).toEqual(counts.counts);
    const opts = expect.objectContaining({
      signal,
      credentials: "same-origin",
      mode: "same-origin",
      redirect: "error",
      cache: "no-store",
    });
    expect(fetcher.mock.calls).toEqual([
      ["/api/operator/issues?" + params.toString(), opts],
      ["/api/operator/issues/1/history?" + historyParams.toString(), opts],
      ["/api/operator/project-counts", opts],
    ]);
    fetcher.mockResolvedValueOnce(
      Object.defineProperty(Response.json(list), "redirected", { value: true }),
    );
    await expect(api.operatorIssues(params, signal)).rejects.toThrow();
    expect(fetcher).toHaveBeenCalledTimes(4);
  });
  const row = list.items[0]!;
  const event = history.items[0]!;
  it.each([
    { v: 2 },
    { items: [{ ...row, validator: "stale" }] },
    { items: [{ ...row, matchingEventId: "" }] },
    { items: [{ ...row, bins: [0] }] },
    { items: [{ ...row, project: { ...row.project, slug: "billing" } }] },
    { items: [row, row] },
    { facets: null },
  ])("rejects incompatible issue pages without a fallback", async (patch) => {
    const fetcher = vi.fn(async () => Response.json({ ...list, ...patch }));
    await expect(
      createApiClient(fetcher).operatorIssues(params, signal),
    ).rejects.toThrow(/incompatible/i);
    expect(fetcher).toHaveBeenCalledTimes(1);
  });
  it.each([
    { v: 2 },
    { validator: "" },
    { items: [{ ...event, issueId: 2 }] },
    { items: [{ ...event, projectSlug: "other" }] },
    { items: [{ ...event, id: "" }] },
    { selectedId: "different" },
  ])("rejects invalid history identity", async (patch) => {
    await expect(
      createApiClient(async () =>
        Response.json({ ...history, ...patch }),
      ).operatorHistory(1, historyParams, signal),
    ).rejects.toThrow(/incompatible/i);
  });
  it.each([
    { v: 2 },
    { counts: { a: -1 } },
    { counts: { a: 1.2 } },
    { counts: [] },
  ])("rejects malformed counts", async (patch) => {
    await expect(
      createApiClient(async () =>
        Response.json({ ...counts, ...patch }),
      ).projectCounts(signal),
    ).rejects.toThrow(/incompatible/i);
  });
});

it("T10 validates receipt state and omits the read in preview", async () => {
  const fetcher = vi.fn(async () => Response.json({ v: 1, state: "waiting" }));
  const api = createApiClient(fetcher);
  const signal = new AbortController().signal;
  expect(await api.ingestState?.("1", signal)).toBe("waiting");
  expect(createReadOnlyApi(api)).not.toHaveProperty("ingestState");
  fetcher.mockResolvedValueOnce(Response.json({ v: 1, state: "ok" }));
  await expect(api.ingestState?.("1", signal)).rejects.toThrow();
});

it("does not render a malformed dashboard as an empty successful result", async () => {
  const fetcher = vi.fn<typeof fetch>().mockResolvedValue(
    Response.json({
      v: 1,
      asOf: "2026-12-22T12:00:00.000Z",
      from: "2026-12-21T12:00:00.000Z",
      rows: [
        {
          project: "A",
          environment: "prod",
          open: 1,
          created: 1,
          regressed: 0,
          events: 1,
        },
      ],
      bins: Array(24).fill(0),
      recent: [],
    }),
  );
  const api = createApiClient(fetcher);
  await expect(
    api.getDashboard(
      new URLSearchParams({ project: "A" }),
      new AbortController().signal,
    ),
  ).rejects.toThrow(/incompatible dashboard/iu);
});

it("accepts only a matching assignment receipt and exposes no read-only writes", async () => {
  const send = vi.fn<typeof fetch>();
  const client = createApiClient(send, "google");
  expect(createReadOnlyApi(client).dotmail).toBeUndefined();
  const api = client.dotmail!;
  expect(api.assignDot).toBeTypeOf("function");
  const input = {
    id: "cc94baa0-c6b6-45c5-8069-09153802b517",
    projectId: 1,
    environment: "production",
    eventId: "something",
    bindingVersion: 2,
    instructions: null,
  };
  await expect(api.assignDot(41, "*", input)).rejects.toThrow();
  expect(send).not.toHaveBeenCalled();
  for (const body of [
    { id: input.id, outcome: "accepted", sentAt: null },
    { id: input.id, outcome: "unknown", sentAt: "2026-07-30T12:00:00.000Z" },
    {
      id: "cc94baa0-c6b6-45c5-8069-09153802b518",
      outcome: "accepted",
      sentAt: "2026-07-30T12:00:00.000Z",
    },
  ]) {
    send.mockResolvedValueOnce(Response.json(body));
    await expect(api.assignDot(41, validator, input)).rejects.toThrow();
  }
  expect(send).toHaveBeenCalledTimes(3);
});

it("rejects malformed assignment details", async () => {
  const issue = await createFixtureApi().getIssue(41);
  const api = createApiClient(async () =>
    Response.json({
      issue,
      groupValidator: validator,
      dot: { status: "assigned", id: 2 },
    }),
  );
  await expect(api.getOperatorIssue(41)).rejects.toThrow();
});

it("accepts unavailable Dot details only without identifying fields or instructions", async () => {
  const issue = await createFixtureApi().getIssue(41);
  const read = (dot: object) =>
    createApiClient(async () =>
      Response.json({ issue, groupValidator: validator, dot }),
    ).getOperatorIssue(41);
  const dot = { status: "unavailable" };
  await expect(read(dot)).resolves.toMatchObject({ dot });
  await expect(
    read({ ...dot, id: "cc94baa0-c6b6-45c5-8069-09153802b517" }),
  ).rejects.toThrow();
  await expect(read({ ...dot, instructions: "old" })).rejects.toThrow();
});
