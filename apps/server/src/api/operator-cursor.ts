import { createHash } from "node:crypto";
import type { OperatorQuery } from "./operator-query.js";
import { badRequest, canonicalTimestamp } from "./query.js";

type Tuple = readonly (number | string)[];
type CursorContext = OperatorQuery & {
  readonly direction?: "older" | "newer" | null;
  readonly anchor?: string | null;
  readonly mode?: "matching" | "all";
};
function binding(q: CursorContext): string {
  const context = [
    q.mode === undefined ? "issues" : "history",
    q.scope,
    q.issueId,
    q.filters,
    q.window,
    q.asOf,
    q.sort,
    q.limit,
    q.anchor,
    q.mode,
    q.direction,
    ...(q.attention || q.activity ? [q.attention, q.activity] : []),
  ];
  return createHash("sha256")
    .update(JSON.stringify(context))
    .digest("base64url");
}
function positive(value: unknown): value is number {
  return typeof value === "number" && Number.isSafeInteger(value) && value > 0;
}
export function encodeOperatorCursor(q: CursorContext, tuple: Tuple): string {
  const history = q.mode !== undefined;
  const ranked =
    !history && (q.sort.startsWith("events-") || q.sort === "severity-desc");
  if (!Array.isArray(tuple) || tuple.length !== (ranked ? 3 : 2))
    throw badRequest("Invalid cursor keys");
  if (
    ranked &&
    (!positive(tuple[0]) || (q.sort === "severity-desc" && tuple[0] > 3))
  )
    throw badRequest("Invalid cursor rank");
  canonicalTimestamp(tuple.at(-2), "cursor time");
  const id = tuple.at(-1);
  if (history ? !q.direction || typeof id !== "string" || !id : !positive(id))
    throw badRequest("Invalid cursor ID");
  const result = Buffer.from(JSON.stringify([1, binding(q), tuple])).toString(
    "base64url",
  );
  if (result.length > 2048) throw badRequest("Cursor is too long");
  return result;
}
export function decodeOperatorCursor(q: CursorContext, value: string): Tuple {
  try {
    if (!value || value.length > 2048) throw new Error();
    const parsed: unknown = JSON.parse(
      Buffer.from(value, "base64url").toString("utf8"),
    );
    if (
      Array.isArray(parsed) &&
      Array.isArray(parsed[2]) &&
      encodeOperatorCursor(q, parsed[2]) === value
    )
      return parsed[2];
  } catch {
    /* Treat decoding, type and context failures alike. */
  }
  throw badRequest("Invalid cursor. Restart from the first page.");
}
