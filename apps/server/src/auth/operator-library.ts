import type Database from "better-sqlite3";
import type { FastifyInstance, FastifyRequest } from "fastify";
import type { Human, Sessions } from "./sessions.js";
import { PrivateApiError } from "../api/query.js";

interface SavedView {
  readonly name: string;
  readonly params: string;
  readonly includeText: boolean;
}
export interface Library {
  readonly revision: number;
  readonly views: readonly SavedView[];
  readonly favourites: readonly string[];
}
export interface OperatorLibrary {
  get(human: Human): Library;
  save(human: Human, next: Library): { saved: boolean; current: Library };
}
const empty: Library = { revision: 0, views: [], favourites: [] };
const slug = /^[a-zA-Z0-9._-]{1,128}$/u;
const forbidden = /[\p{Cc}\p{Bidi_Control}]/u;
const fields = new Set([
  "status",
  "attention",
  "activity",
  "dashboardOpen",
  "asOf",
  "window",
  "from",
  "to",
  "sort",
  "issueId",
  "level",
  "release",
  "service",
  "environment",
]);

function isRecord(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === "object" && !Array.isArray(value);
}
function isView(value: unknown): value is SavedView {
  if (
    !isRecord(value) ||
    Object.keys(value).length !== 3 ||
    typeof value.name !== "string" ||
    value.name.length < 1 ||
    value.name.length > 80 ||
    value.name !== value.name.trim() ||
    forbidden.test(value.name) ||
    typeof value.params !== "string" ||
    value.params.length > 4096 ||
    typeof value.includeText !== "boolean"
  )
    return false;
  const params = new URLSearchParams(value.params),
    scope = params.get("scope"),
    projects = params.getAll("project");
  if (
    !projects.every((project) => slug.test(project)) ||
    new Set(projects).size !== projects.length ||
    params.getAll("scope").length > 1
  )
    return false;
  if (
    scope === null
      ? projects.length !== 1
      : scope === "all"
        ? projects.length !== 0
        : scope !== "set" || projects.length < 2 || projects.length > 20
  )
    return false;
  const attention = params.get("attention"),
    activity = params.get("activity"),
    open = params.get("dashboardOpen"),
    asOf = params.get("asOf");
  const markers = ["attention", "activity", "dashboardOpen"].flatMap((key) =>
    params.getAll(key),
  );
  if (markers.length || asOf !== null) {
    if (
      markers.length !== 1 ||
      (attention !== null &&
        attention !== "created" &&
        attention !== "regressed") ||
      (activity !== null && activity !== "received") ||
      (open !== null && open !== "1") ||
      !asOf ||
      params.getAll("asOf").length !== 1 ||
      !Number.isFinite(Date.parse(asOf)) ||
      new Date(asOf).toISOString() !== asOf ||
      params.get("window") !== (open ? "all" : "24h") ||
      params.get("status") !== (activity ? "all" : "unresolved") ||
      params.has("from") ||
      params.has("to")
    )
      return false;
  }
  for (const [key, field] of params) {
    if (forbidden.test(field) || field.length > 1024) return false;
    if (key === "project" || key === "scope") continue;
    if (key === "query" ? !value.includeText : !fields.has(key)) return false;
    // Facet filters may have more than one selected value.
    if (
      ["query", "status", "window", "from", "to", "sort", "issueId"].includes(
        key,
      ) &&
      params.getAll(key).length !== 1
    )
      return false;
  }
  return true;
}
function isLibrary(value: unknown): value is Library {
  if (
    !isRecord(value) ||
    Object.keys(value).length !== 3 ||
    typeof value.revision !== "number" ||
    !Number.isSafeInteger(value.revision) ||
    value.revision < 0 ||
    value.revision >= Number.MAX_SAFE_INTEGER ||
    !Array.isArray(value.views) ||
    !Array.isArray(value.favourites)
  )
    return false;
  return (
    value.views.length <= 256 &&
    value.views.every(isView) &&
    new Set(value.views.map((view) => view.name)).size === value.views.length &&
    value.favourites.length <= 1024 &&
    value.favourites.every(
      (item: unknown) => typeof item === "string" && slug.test(item),
    ) &&
    new Set(value.favourites).size === value.favourites.length
  );
}

export function createOperatorLibrary(db: Database.Database): OperatorLibrary {
  db.exec(`CREATE TABLE IF NOT EXISTS operator_library (
    issuer TEXT NOT NULL, sub TEXT NOT NULL, revision INTEGER NOT NULL,
    views TEXT NOT NULL, favourites TEXT NOT NULL,
    PRIMARY KEY (issuer,sub)
  ) STRICT, WITHOUT ROWID`);
  const get = db.prepare<
    [string, string],
    { revision: number; views: string; favourites: string }
  >(
    "SELECT revision, views, favourites FROM operator_library WHERE issuer=? AND sub=?",
  );
  const write = db.prepare<
    [string, string, number, string, string]
  >(`INSERT INTO operator_library (issuer,sub,revision,views,favourites) VALUES (?,?,?,?,?)
    ON CONFLICT(issuer,sub) DO UPDATE SET revision=excluded.revision, views=excluded.views, favourites=excluded.favourites`);
  function read({ issuer, sub }: Human): Library {
    const row = get.get(issuer, sub);
    if (!row) return empty;
    const next: unknown = {
      revision: row.revision,
      views: JSON.parse(row.views) as unknown,
      favourites: JSON.parse(row.favourites) as unknown,
    };
    if (!isLibrary(next)) throw new Error("Invalid saved operator library");
    return next;
  }
  const save = db.transaction((human: Human, next: Library) => {
    const current = read(human);
    if (current.revision !== next.revision) return { saved: false, current };
    const value = { ...next, revision: current.revision + 1 };
    write.run(
      human.issuer,
      human.sub,
      value.revision,
      JSON.stringify(value.views),
      JSON.stringify(value.favourites),
    );
    return { saved: true, current: value };
  });
  return { get: read, save: (human, next) => save.immediate(human, next) };
}

export function registerOperatorLibrary(
  app: FastifyInstance,
  sessions: Sessions,
) {
  function owner(request: FastifyRequest) {
    if (request.identity?.kind !== "human")
      throw new PrivateApiError(403, "forbidden", "Access denied");
    return request.identity;
  }
  app.get("/auth/library", async (request) => {
    return sessions.library.get(owner(request));
  });
  app.put("/auth/library", { bodyLimit: 65_536 }, async (request, reply) => {
    const human = owner(request);
    if (!isLibrary(request.body))
      throw new PrivateApiError(
        400,
        "invalid_library",
        "Invalid view or favourite",
      );
    const result = sessions.library.save(human, request.body);
    return reply.code(result.saved ? 200 : 409).send(result.current);
  });
}
