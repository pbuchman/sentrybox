export function canonicalNow(now: () => Date): string {
  const value = now();
  if (!Number.isFinite(value.getTime()))
    throw new TypeError("private API clock must be valid");
  return value.toISOString();
}
