import type {
  EventSummary,
  IssueListItem,
  NormalizedFrame,
  OperatorApi,
} from "../../src/api/client.js";
import { DotmailError, type DotDetail } from "../../src/api/dotmail.js";
import { fixtureValidator } from "../../src/api/fixture-operator.js";
import type { Library } from "../../src/api/library.js";

export const v21Scenarios = [
  "V21",
  "V21-loading",
  "V21-list",
  "V21-assigned",
  "V21-history",
  "V21-notifications",
  "V21-updates",
];
export const v21Now = Date.parse("2026-12-25T23:52:05.087Z");
export const v21Projects = [
  "Librus Calendar PROD",
  "Dudu Home Routebook Backend PROD",
  "IntexuraOS Backend PROD",
  "IntexuraOS Web PROD",
  "SentryBox Android DEV",
  "SentryBox Web DEV",
];

export function v21Library(id: string): Library {
  return {
    revision: 1,
    favourites: ["A"],
    views:
      id === "V21-list"
        ? []
        : [
            {
              name: "Open issues across projects",
              params:
                "scope=all&status=unresolved&window=all&dashboardOpen=1&asOf=" +
                new Date(v21Now).toISOString(),
              includeText: false,
            },
            {
              name: "Prod critical (24h)",
              params:
                "scope=set&project=A&project=B&project=C&project=D&status=unresolved&environment=prod&window=24h",
              includeText: false,
            },
          ],
  };
}

// A renderer-only example of supplied source. The current ingestion path
// keeps file and line numbers but does not ingest snippets.
export function v21Frames(withSource: boolean): NormalizedFrame[] {
  return [
    ...Array.from({ length: 7 }, (_, index) => ({
      function: "dispatch" + index,
      filename: "src/queue/dispatch.ts",
      lineno: 12 + index,
      in_app: true,
    })),
    {
      function: "handleTask",
      filename: "src/workers/worker.ts",
      lineno: 51,
      colno: 6,
      in_app: true,
    },
    {
      function: "createIssue",
      filename: "src/issues/issueService.ts",
      lineno: 86,
      colno: 12,
      in_app: true,
    },
    {
      function: "generateTitle",
      filename: "src/modules/linear/generateTitleService.ts",
      lineno: 142,
      colno: 18,
      in_app: true,
      ...(withSource && {
        pre_context: ["if (!title) {"],
        context_line: "  throw new Error(message)",
        post_context: ["}"],
      }),
    },
  ];
}

type Assignment = Extract<DotDetail, { id: string }>;

// The mobile QA catalogue is independent of the web demo. Repeat the
// confirmation checks on its own rows without ever using a live provider.
export function v21Actions(
  id: string,
  data: {
    issues: IssueListItem[];
    events(id: number): EventSummary[];
  },
): {
  assigned: ReadonlyMap<number, Assignment>;
  dotmail: NonNullable<OperatorApi["dotmail"]>;
  mutateIssue: OperatorApi["mutateIssue"];
} {
  const assigned = new Map<number, Assignment>();
  for (const n of id === "V21-assigned" ? [318, 319] : [318])
    assigned.set(n, {
      status: "assigned",
      id: "00000000-0000-4000-8000-000000000" + n,
      instructions: null,
    });
  const now = new Date(v21Now).toISOString();
  const dotmail: NonNullable<OperatorApi["dotmail"]> = {
    canConnect: false,
    async status(signal) {
      signal.throwIfAborted();
      return {
        sender: "qa@example.invalid",
        recipient: "qa@dotmail.com",
        bindingVersion: 1,
        enabled: true,
        connected: true,
        lastSentAt: now,
      };
    },
    async update() {
      throw new Error("Offline QA");
    },
    async connect() {
      throw new Error("Offline QA");
    },
    async assignDot(n, validator, input) {
      const row = data.issues.find((i) => i.id === n);
      const events = data.events(n);
      if (
        !row ||
        validator !== (await fixtureValidator(row, events)) ||
        !data.issues.includes(row)
      )
        throw new DotmailError(412, "stale");
      if (
        row.status !== "unresolved" ||
        input.bindingVersion !== 1 ||
        assigned.has(n) ||
        !events.some(
          (e) =>
            e.id === input.eventId &&
            e.environment === input.environment &&
            e.projectId === input.projectId,
        )
      )
        throw new DotmailError(409, "conflict");
      assigned.set(n, {
        status: "assigned",
        id: input.id,
        instructions: input.instructions,
      });
      return { id: input.id, sentAt: now, outcome: "accepted" };
    },
  };
  const mutateIssue: OperatorApi["mutateIssue"] = async (
    action,
    n,
    validator,
  ) => {
    const index = data.issues.findIndex((i) => i.id === n);
    const row = data.issues[index];
    if (!row) return "missing";
    if (action === "delete") return "rejected";
    if (
      validator !== (await fixtureValidator(row, data.events(n))) ||
      data.issues[index] !== row
    )
      return "stale";
    data.issues[index] = {
      ...row,
      status: action === "resolve" ? "resolved" : "unresolved",
      resolvedAt: action === "resolve" ? now : null,
      updatedAt: now,
    };
    return "confirmed";
  };
  return { assigned, dotmail, mutateIssue };
}
