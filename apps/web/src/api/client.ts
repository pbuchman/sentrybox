import {
  historyPage,
  issuePage,
  projectCounts,
  type IssuePage,
  type HistoryPage,
} from "./operator-contract.js";
import {
  projectCatalogue,
  projectReceipt,
  type ProjectCatalogue,
  type ProjectCreation,
  type ProjectForm,
} from "./project-contract.js";

export type ErrorLevel = "warn" | "error" | "fatal";
export type IssueStatus = "unresolved" | "resolved";

export interface Project {
  readonly id: string;
  readonly slug: string;
  readonly name: string;
}

export interface FacetValue {
  readonly value: string | null;
  readonly queryValue: string;
  readonly label: string | null;
  readonly count: number;
}

export interface IssueFacetValue extends FacetValue {
  readonly lastSeen: string;
}

export interface IssueListItem {
  readonly id: number;
  readonly project: Project;
  readonly title: string;
  readonly status: IssueStatus;
  readonly generation: number;
  readonly count: number;
  readonly occurrenceCount: number;
  readonly matchingCount: number;
  readonly matchingEventId?: string;
  readonly firstSeen: string;
  readonly lastSeen: string;
  readonly lastReceivedAt: string;
  readonly highestLevel: ErrorLevel;
  readonly resolvedAt: string | null;
  readonly createdAt: string;
  readonly updatedAt: string;
}

export interface Facets {
  readonly project: readonly FacetValue[];
  readonly release: readonly FacetValue[];
  readonly environment: readonly FacetValue[];
  readonly service: readonly FacetValue[];
  readonly level: readonly FacetValue[];
  readonly status: readonly FacetValue[];
}

export interface IssueListResponse {
  readonly items: readonly IssueListItem[];
  readonly nextCursor: string | null;
  readonly facets: Facets;
}

export type DeliveryState =
  "pending" | "retry" | "delivered" | "dead_letter" | "suppressed";

export interface WebhookRedrive {
  readonly id: number;
  readonly deliveryId: string;
  readonly originalOutboxId: number;
  readonly state: "pending" | "delivered" | "dead_letter";
  readonly attempts: number;
  readonly requestedAt: string;
  readonly attemptedAt: string | null;
  readonly lastError: string | null;
}

export interface WebhookDelivery {
  readonly id: number;
  readonly deliveryId: string;
  readonly generation: number;
  readonly cause: "created" | "regressed";
  readonly state: DeliveryState;
  readonly attempts: number;
  readonly nextAttempt: string | null;
  readonly lastError: string | null;
  readonly createdAt: string;
  readonly deliveredAt: string | null;
  readonly redrives: readonly WebhookRedrive[];
}

export interface IssueDetail extends Omit<
  IssueListItem,
  "matchingCount" | "matchingEventId" | "project"
> {
  readonly project: Project;
  readonly facets: {
    readonly environment: readonly IssueFacetValue[];
    readonly release: readonly IssueFacetValue[];
    readonly service: readonly IssueFacetValue[];
    readonly level: readonly IssueFacetValue[];
  };
  readonly deliveries: readonly WebhookDelivery[];
}

export interface EventSummary {
  readonly id: string;
  readonly rowId: number;
  readonly issueId: number;
  readonly projectId: number;
  readonly projectSlug: string;
  readonly issueGeneration: number;
  readonly environment: string;
  readonly release: string | null;
  readonly service: string | null;
  readonly level: ErrorLevel;
  readonly platform: string | null;
  readonly title: string;
  readonly message: string | null;
  readonly exceptionType: string | null;
  readonly culprit: string | null;
  readonly occurredAt: string;
  readonly receivedAt: string;
  readonly requestId: string | null;
  readonly traceId: string | null;
  readonly taskId: string | null;
  readonly truncated: boolean;
}

export interface EventListResponse {
  readonly items: readonly EventSummary[];
  readonly nextCursor: string | null;
}

export type LogCorrelationConfidence =
  "exact_identifier" | "time_message_fallback" | "not_applicable";

export interface LogLocator {
  readonly confidence: LogCorrelationConfidence;
  readonly query: string | null;
  readonly grafanaUrl: string | null;
  readonly from: string;
  readonly to: string;
  readonly criteria: {
    readonly environment: string;
    readonly service: string | null;
    readonly identifier: {
      readonly kind: "traceId" | "requestId" | "taskId";
      readonly value: string;
    } | null;
    readonly message: string | null;
  };
  readonly explanation: string;
}

export interface NormalizedFrame {
  readonly filename?: unknown;
  readonly function?: unknown;
  readonly module?: unknown;
  readonly lineno?: unknown;
  readonly colno?: unknown;
  readonly in_app?: unknown;
  readonly [key: string]: unknown;
}

export interface NormalizedEvent {
  readonly id?: unknown;
  readonly occurredAt?: unknown;
  readonly receivedAt?: unknown;
  readonly level?: unknown;
  readonly title?: unknown;
  readonly message?: unknown;
  readonly exception?: {
    readonly type?: unknown;
    readonly value?: unknown;
    readonly mechanism?: unknown;
    readonly frames?: readonly NormalizedFrame[];
    readonly discardedValues?: unknown;
  } | null;
  readonly breadcrumbs?: readonly Readonly<Record<string, unknown>>[];
  readonly tags?: Readonly<Record<string, unknown>>;
  readonly release?: unknown;
  readonly environment?: unknown;
  readonly serverName?: unknown;
  readonly platform?: unknown;
  readonly logger?: unknown;
  readonly requestId?: unknown;
  readonly traceId?: unknown;
  readonly taskId?: unknown;
  readonly payload?: {
    readonly contexts?: unknown;
    readonly extras?: unknown;
    readonly [key: string]: unknown;
  };
  readonly payloadBytes?: unknown;
  readonly truncated?: unknown;
  readonly truncationReasons?: unknown;
  readonly [key: string]: unknown;
}

export interface EventDetail extends Omit<
  EventSummary,
  "id" | "rowId" | "projectSlug"
> {
  readonly id: number;
  readonly eventId: string;
  readonly logLocator: LogLocator;
  readonly normalized: NormalizedEvent;
}

export interface SystemStatus {
  readonly status: "ok" | "not_ready" | "critical";
  readonly storage: {
    readonly physicalBytes: number | null;
    readonly budgetBytes: number;
  };
  readonly ingest: { readonly accepting: boolean };
  readonly outbox: { readonly deadLetter: number };
}

export type DownloadSource =
  | { readonly href: string }
  | { readonly filename: string; readonly createBlob: () => Promise<Blob> };

export type IssueMutation = "resolve" | "delete";
export type IssueMutationResult =
  "confirmed" | "missing" | "rejected" | "unknown";

export interface OperatorApi {
  operatorIssues(
    params: URLSearchParams,
    signal: AbortSignal,
  ): Promise<IssuePage>;
  operatorHistory(
    id: number,
    params: URLSearchParams,
    signal: AbortSignal,
  ): Promise<HistoryPage>;
  projectCounts(signal: AbortSignal): Promise<Record<string, number>>;
  listProjects(signal: AbortSignal): Promise<ProjectCatalogue>;
  createProject(
    form: ProjectForm,
    token: string,
    operationId: string,
    signal: AbortSignal,
  ): Promise<ProjectCreation>;
  listIssues(filters: URLSearchParams): Promise<IssueListResponse>;
  getFacets(filters: URLSearchParams): Promise<Facets>;
  getSystemStatus(): Promise<SystemStatus>;
  getIssue(id: number, signal?: AbortSignal): Promise<IssueDetail>;
  listIssueEvents(
    id: number,
    cursor?: string,
    signal?: AbortSignal,
  ): Promise<EventListResponse>;
  getIssueEvent(
    id: number,
    eventId: string,
    signal?: AbortSignal,
  ): Promise<EventDetail | null>;
  getEvent(rowId: number, signal?: AbortSignal): Promise<EventDetail>;
  resolveIssue(id: number): Promise<IssueDetail>;
  reopenIssue(id: number): Promise<IssueDetail>;
  deleteIssue(id: number): Promise<void>;
  mutateIssue(action: IssueMutation, id: number): Promise<IssueMutationResult>;
  retryDelivery(id: number): Promise<WebhookRedrive>;
  eventDownload(rowId: number): DownloadSource;
  issueDownload(id: number): DownloadSource;
}

export function createReadOnlyApi(api: OperatorApi): OperatorApi {
  const disabled = async (): Promise<never> => {
    throw new Error(
      "Mutations are disabled in local development. Verify actions with fixture data or deploy the reviewed change.",
    );
  };
  return {
    ...api,
    async listProjects(signal) {
      const catalogue = await api.listProjects(signal);
      return { ...catalogue, canCreate: false };
    },
    async createProject() {
      return { kind: "denied" };
    },
    resolveIssue: disabled,
    reopenIssue: disabled,
    deleteIssue: disabled,
    mutateIssue: disabled,
    retryDelivery: disabled,
  };
}

type Fetcher = (
  input: RequestInfo | URL,
  init?: RequestInit,
) => Promise<Response>;

const READ_OPTIONS: RequestInit = {
  headers: { Accept: "application/json" },
};
const JSON_MUTATION_OPTIONS: RequestInit = {
  method: "POST",
  headers: {
    Accept: "application/json",
    "Content-Type": "application/json",
  },
  body: "{}",
};

export function createApiClient(
  fetcher: Fetcher = globalThis.fetch.bind(globalThis),
): OperatorApi {
  async function readOperator(
    path: string,
    signal: AbortSignal,
  ): Promise<unknown> {
    signal.throwIfAborted();
    const response = await fetcher("/api/operator/" + path, {
      ...READ_OPTIONS,
      cache: "no-store",
      redirect: "error",
      credentials: "same-origin",
      mode: "same-origin",
      signal,
    });
    if (response.status !== 200 || response.redirected)
      throw new ApiRequestError(
        response.status,
        "The operator API is unavailable. Try again.",
      );
    if (
      !response.headers
        .get("Content-Type")
        ?.toLowerCase()
        .startsWith("application/json")
    )
      throw new Error("Incompatible operator response. Refresh to try again.");
    const value: unknown = await response.json();
    signal.throwIfAborted();
    return value;
  }
  return {
    async operatorIssues(params, signal) {
      const query = new URLSearchParams(params);
      return issuePage(
        await readOperator("issues?" + query.toString(), signal),
        query,
      );
    },
    async operatorHistory(id, params, signal) {
      const query = new URLSearchParams(params);
      return historyPage(
        await readOperator(
          "issues/" + String(id) + "/history?" + query.toString(),
          signal,
        ),
        id,
        query,
      );
    },
    async projectCounts(signal) {
      return projectCounts(await readOperator("project-counts", signal));
    },
    async listProjects(signal) {
      const response = await fetcher("/api/projects", {
        ...READ_OPTIONS,
        cache: "no-store",
        redirect: "error",
        credentials: "same-origin",
        mode: "same-origin",
        signal,
      });
      if (response.status !== 200 || response.redirected)
        throw new Error("Project catalogue is unavailable.");
      return projectCatalogue(await response.json());
    },
    async createProject(form, token, operationId, signal) {
      try {
        const response = await fetcher("/api/projects", {
          method: "POST",
          cache: "no-store",
          redirect: "error",
          credentials: "same-origin",
          mode: "same-origin",
          signal,
          headers: {
            Accept: "application/json",
            "Content-Type": "application/json",
            Authorization: `Bearer ${token}`,
            "Idempotency-Key": operationId,
          },
          body: JSON.stringify({ slug: form.slug, name: form.name }),
        });
        if (response.redirected) return { kind: "uncertain" };
        if (response.status === 200 || response.status === 201) {
          const receipt = projectReceipt(await response.json(), form);
          return receipt === null
            ? { kind: "uncertain" }
            : { kind: "created", receipt };
        }
        if (response.status === 400) return { kind: "invalid" };
        if (response.status === 409) return { kind: "conflict" };
        if ([401, 403, 404, 405].includes(response.status))
          return { kind: "denied" };
        return { kind: "uncertain" };
      } catch {
        return { kind: "uncertain" };
      }
    },
    async listIssues(filters) {
      const query = filters.toString();
      return requestJson<IssueListResponse>(
        fetcher,
        `/api/issues${query.length === 0 ? "" : `?${query}`}`,
        READ_OPTIONS,
      );
    },
    async getSystemStatus() {
      return requestJson<SystemStatus>(
        fetcher,
        "/api/system/status",
        READ_OPTIONS,
      );
    },
    async getFacets(filters) {
      const query = filters.toString();
      return requestJson<Facets>(
        fetcher,
        `/api/facets${query.length === 0 ? "" : `?${query}`}`,
        READ_OPTIONS,
      );
    },
    async getIssue(id, signal) {
      return readIssueEvidence<IssueDetail>(
        fetcher,
        `/api/issues/${String(id)}`,
        signal,
      );
    },
    async listIssueEvents(id, cursor, signal) {
      const query =
        cursor === undefined
          ? ""
          : `?${new URLSearchParams({ cursor }).toString()}`;
      return readIssueEvidence<EventListResponse>(
        fetcher,
        `/api/issues/${String(id)}/events${query}`,
        signal,
      );
    },
    async getEvent(rowId, signal) {
      return readIssueEvidence<EventDetail>(
        fetcher,
        `/api/events/${String(rowId)}`,
        signal,
      );
    },
    async getIssueEvent(id, eventId, signal) {
      const query = new URLSearchParams({ eventId });
      const path = `/api/issues/${String(id)}/events/by-id?${query.toString()}`;
      try {
        return await readIssueEvidence<EventDetail>(fetcher, path, signal);
      } catch (error) {
        if (error instanceof ApiRequestError && error.status === 404)
          return null;
        throw error;
      }
    },
    async resolveIssue(id) {
      return requestJson<IssueDetail>(
        fetcher,
        `/api/issues/${String(id)}/resolve`,
        JSON_MUTATION_OPTIONS,
      );
    },
    async reopenIssue(id) {
      return requestJson<IssueDetail>(
        fetcher,
        `/api/issues/${String(id)}/reopen`,
        JSON_MUTATION_OPTIONS,
      );
    },
    async deleteIssue(id) {
      await request(fetcher, `/api/issues/${String(id)}`, {
        method: "DELETE",
        headers: {
          Accept: "application/json",
          "Content-Type": "application/json",
        },
        body: "{}",
      });
    },
    async mutateIssue(action, id) {
      return confirmIssueMutation(fetcher, action, id);
    },
    async retryDelivery(id) {
      return requestJson<WebhookRedrive>(
        fetcher,
        `/api/webhook-deliveries/${String(id)}/retry`,
        JSON_MUTATION_OPTIONS,
      );
    },
    eventDownload(rowId) {
      return { href: `/api/events/${String(rowId)}/download` };
    },
    issueDownload(id) {
      return { href: `/api/issues/${String(id)}/download` };
    },
  };
}

async function confirmIssueMutation(
  fetcher: Fetcher,
  action: IssueMutation,
  id: number,
): Promise<IssueMutationResult> {
  const issue = `/api/issues/${String(id)}`;
  try {
    const response = await fetcher(
      action === "resolve" ? `${issue}/resolve` : issue,
      {
        ...JSON_MUTATION_OPTIONS,
        redirect: "error",
        method: action === "resolve" ? "POST" : "DELETE",
      },
    );
    if (
      response.redirected ||
      response.type === "opaqueredirect" ||
      response.status === 0
    )
      return "unknown";
    if (response.status === 404) {
      const body: unknown = await response.json();
      return isRecord(body) &&
        isRecord(body.error) &&
        body.error.code === "not_found" &&
        body.error.message === "Issue not found"
        ? "missing"
        : "unknown";
    }
    if (!response.ok)
      return response.status >= 500 ||
        (response.status >= 300 && response.status < 400)
        ? "unknown"
        : "rejected";
    if (action === "delete")
      return response.status === 204 ? "confirmed" : "unknown";
    if (response.status !== 200) return "unknown";
    const body: unknown = await response.json();
    return isRecord(body) &&
      body.id === id &&
      body.status === "resolved" &&
      typeof body.generation === "number" &&
      Number.isSafeInteger(body.generation) &&
      body.generation >= 1 &&
      typeof body.resolvedAt === "string" &&
      Number.isFinite(Date.parse(body.resolvedAt))
      ? "confirmed"
      : "unknown";
  } catch {
    // A response can be lost after the server has already applied the write.
    return "unknown";
  }
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null;
}

export class ApiRequestError extends Error {
  constructor(
    public readonly status: number,
    message: string,
  ) {
    super(message);
  }
}

async function readIssueEvidence<Result>(
  fetcher: Fetcher,
  path: string,
  signal: AbortSignal | undefined,
): Promise<Result> {
  const recoverNetworkRead: Fetcher = async (input, options) => {
    signal?.throwIfAborted();
    try {
      return await fetcher(input, options);
    } catch (error) {
      signal?.throwIfAborted();
      // Browser fetch rejects with TypeError when a connection changes. Retry
      // this idempotent read once, before HTTP handling or body parsing.
      if (!(error instanceof TypeError)) throw error;
    }
    await new Promise<void>((ready) => setTimeout(ready, 100));
    signal?.throwIfAborted();
    return fetcher(input, options);
  };

  return requestJson<Result>(recoverNetworkRead, path, {
    ...READ_OPTIONS,
    method: "GET",
    signal: signal ?? null,
  });
}

async function requestJson<Result>(
  fetcher: Fetcher,
  path: string,
  options: RequestInit,
): Promise<Result> {
  const response = await request(fetcher, path, options);
  return (await response.json()) as Result;
}

async function request(
  fetcher: Fetcher,
  path: string,
  options: RequestInit,
): Promise<Response> {
  const response = await fetcher(path, options);
  if (response.ok) return response;
  let message = `Request failed with status ${String(response.status)}`;
  try {
    const body = (await response.json()) as {
      readonly error?: { readonly message?: unknown };
    };
    if (typeof body.error?.message === "string") {
      message = body.error.message;
    }
  } catch {
    // Keep the bounded status message when an intermediary returns non-JSON.
  }
  throw new ApiRequestError(response.status, message);
}
