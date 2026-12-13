export interface ReturnPoint {
  readonly asOf: string;
  readonly depth: number;
  readonly id: number;
  readonly index: number;
  readonly offset: number;
}
function valid(value: unknown): value is ReturnPoint {
  if (!value || typeof value !== "object") return false;
  const p = value as ReturnPoint;
  return (
    typeof p.asOf === "string" &&
    Number.isFinite(Date.parse(p.asOf)) &&
    new Date(p.asOf).toISOString() === p.asOf &&
    Number.isSafeInteger(p.depth) &&
    p.depth > 0 &&
    Number.isSafeInteger(p.id) &&
    p.id > 0 &&
    Number.isSafeInteger(p.index) &&
    p.index >= 0 &&
    p.index < p.depth &&
    Number.isFinite(p.offset)
  );
}
export function saveReturnPoint(value: ReturnPoint): void {
  if (!valid(value)) return;
  const { asOf, depth, id, index, offset } = value;
  window.history.replaceState(
    { queue: { asOf, depth, id, index, offset } },
    "",
  );
}
export function readReturnPoint(): ReturnPoint | null {
  const point: unknown = window.history.state?.queue;
  return valid(point) ? point : null;
}
export function returnToIssueList(fallback: () => void) {
  if (window.history.state?.fromQueue === true && history.length > 1)
    history.back();
  else fallback();
}
