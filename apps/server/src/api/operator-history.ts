import type { ErrorHubDatabase } from "../storage/database.js";
import { issueValidator } from "./issue-validator.js";
import {
  encodeOperatorCursor,
  decodeOperatorCursor,
} from "./operator-cursor.js";
import {
  checkedQuery,
  parseOperatorQuery,
  type OperatorQuery,
} from "./operator-query.js";
import { badRequest, notFound } from "./query.js";
import {
  eventSummaryColumns,
  mapEventSummary,
  operatorPredicate,
  type EventSummary,
  type EventSummaryRow,
} from "./read-model.js";

type Direction = "newer" | "older";
type Mode = "matching" | "all";
export interface HistoryQuery extends OperatorQuery {
  readonly issueId: number;
  readonly anchor: string | null;
  readonly mode: Mode;
  readonly direction: Direction | null;
}
export interface HistoryPage {
  readonly v: 1;
  readonly items: readonly EventSummary[];
  readonly olderCursor: string | null;
  readonly newerCursor: string | null;
  readonly olderId: string | null;
  readonly newerId: string | null;
  readonly firstId: string | null;
  readonly latestId: string | null;
  readonly selectedId: string | null;
  readonly membership: "matching" | "outside" | "missing" | "empty";
  readonly matchingCount: number;
  readonly retainedCount: number;
  readonly mode: Mode;
  readonly asOf: string;
  readonly validator: string;
}

export function parseHistoryQuery(
  raw: unknown,
  now: Date,
  issueId: number,
): HistoryQuery {
  const {
    mode = "matching",
    anchor = null,
    direction = null,
    ...rest
  } = checkedQuery(raw, ["anchor", "mode", "direction"]);
  const q = parseOperatorQuery(rest, now);
  if (q.scope !== "single" || (q.issueId !== null && q.issueId !== issueId))
    throw badRequest("Expected one owning project and issue");
  if (mode !== "matching" && mode !== "all")
    throw badRequest("Invalid history mode");
  if (
    anchor !== null &&
    (typeof anchor !== "string" || !anchor.trim() || anchor.length > 1024)
  )
    throw badRequest("Invalid event anchor");
  if (
    (direction !== null && direction !== "older" && direction !== "newer") ||
    Boolean(q.cursor) !== (direction !== null)
  )
    throw badRequest("Use a direction with a history cursor");
  return {
    ...q,
    filters: { ...q.filters, status: [] },
    issueId,
    anchor,
    mode,
    direction,
  };
}

const relation = `FROM events e JOIN issues i ON i.id=e.issue_id JOIN projects p ON p.id=i.project_id`;
function history(
  db: ErrorHubDatabase,
  id: number,
  q: HistoryQuery,
): HistoryPage {
  if (
    q.issueId !== id ||
    !db
      .prepare(
        "SELECT i.id FROM issues i JOIN projects p ON p.id=i.project_id WHERE i.id=? AND p.slug=?",
      )
      .get(id, q.filters.project[0])
  )
    throw notFound("Issue not found");
  const validator = issueValidator(db, id);
  if (!validator) throw notFound("Issue not found");
  const match = operatorPredicate({ ...q.filters, project: [] }, null);
  const counts = db
    .prepare(
      `SELECT COUNT(*) retainedCount,COUNT(CASE WHEN ${match.sql} THEN 1 END) matchingCount ${relation} WHERE e.issue_id=?`,
    )
    .get(...match.parameters, id) as {
    matchingCount: number;
    retainedCount: number;
  };
  const anchor =
    q.anchor === null
      ? undefined
      : (db
          .prepare(
            `SELECT ${eventSummaryColumns},(${match.sql}) AS matches ${relation} WHERE e.issue_id=? AND e.event_id=?`,
          )
          .get(...match.parameters, id, q.anchor) as
          (EventSummaryRow & { matches: number }) | undefined);
  const missing = q.anchor !== null && !anchor;
  const outside = anchor !== undefined && !anchor.matches;
  const mode = missing || outside ? "all" : q.mode;
  const context = { ...q, mode };
  const cursor = q.cursor ? decodeOperatorCursor(q, q.cursor) : null;
  const conditions = mode === "matching" ? " AND " + match.sql : "";
  const params = mode === "matching" ? match.parameters : [];
  // Each seek starts at a complete ordering key. Work does not grow with
  // distance from the most recent event and payloads are never selected.
  function seek(
    direction: Direction,
    limit: number,
    boundary?: readonly (string | number)[],
  ) {
    const asc = direction === "newer";
    const order = asc ? "ASC" : "DESC";
    const bound = boundary
      ? `AND (e.occurred_at,e.event_id) ${asc ? ">" : "<"} (?,?)`
      : "";
    return db
      .prepare(
        `SELECT ${eventSummaryColumns} ${relation} WHERE e.issue_id=? ${conditions} ${bound}
     ORDER BY e.occurred_at ${order},e.event_id ${order} LIMIT ?`,
      )
      .all(id, ...params, ...(boundary ?? []), limit) as EventSummaryRow[];
  }
  const key = (row: EventSummaryRow) =>
    [row.occurred_at, row.event_id] as const;
  const latest = seek("older", 1)[0];
  const first = seek("newer", 1)[0];
  const selected = missing ? undefined : (anchor ?? latest);
  const membership = missing
    ? "missing"
    : !selected
      ? "empty"
      : outside ||
          (!anchor &&
            mode === "all" &&
            !db
              .prepare(`SELECT 1 ${relation} WHERE e.id=? AND ${match.sql}`)
              .get(selected.id, ...match.parameters))
        ? "outside"
        : "matching";
  const common = {
    v: 1 as const,
    mode,
    asOf: q.asOf,
    validator,
    ...counts,
    firstId: first?.event_id ?? null,
    latestId: latest?.event_id ?? null,
  };
  if (!selected)
    return {
      ...common,
      membership,
      selectedId: null,
      olderId: null,
      newerId: null,
      items: [],
      olderCursor: null,
      newerCursor: null,
    };
  const older = seek("older", cursor ? 1 : q.limit, key(selected));
  const newer = seek("newer", cursor ? 1 : q.limit, key(selected));
  let rows: EventSummaryRow[];
  if (cursor && q.direction) {
    rows = seek(q.direction, q.limit, cursor);
    if (q.direction === "newer") rows.reverse();
  } else {
    const above = Math.min(
      newer.length,
      Math.max(Math.floor(q.limit / 2), q.limit - 1 - older.length),
    );
    rows = [
      ...newer.slice(0, above).reverse(),
      selected,
      ...older.slice(0, q.limit - 1 - above),
    ];
  }
  const top = rows[0],
    bottom = rows.at(-1);
  return {
    ...common,
    membership,
    selectedId: selected.event_id,
    olderId: older[0]?.event_id ?? null,
    newerId: newer[0]?.event_id ?? null,
    items: rows.map(mapEventSummary),
    olderCursor:
      bottom && bottom.id !== first?.id
        ? encodeOperatorCursor({ ...context, direction: "older" }, key(bottom))
        : null,
    newerCursor:
      top && top.id !== latest?.id
        ? encodeOperatorCursor({ ...context, direction: "newer" }, key(top))
        : null,
  };
}

export function readOperatorHistory(
  db: ErrorHubDatabase,
  issueId: number,
  q: HistoryQuery,
): HistoryPage {
  return db.transaction(() => history(db, issueId, q))();
}
