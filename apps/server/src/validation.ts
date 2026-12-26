export function positiveInteger(value: number, field: string): number {
  if (!Number.isSafeInteger(value) || value <= 0) {
    throw new TypeError(`${field} must be a positive safe integer`);
  }
  return value;
}

export function nonEmpty(value: string | null, field: string): string {
  if (value === null || value.length === 0) {
    throw new TypeError(`${field} must not be empty`);
  }
  return value;
}
