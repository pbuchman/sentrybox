import { scopeSlugs, type Scope } from "../project-scope.js";
export interface DeviceScope {
  active: Scope | null;
  lastSingle: string | null;
  lastSet: readonly string[];
}
export const initialDeviceScope = (): DeviceScope => ({
  active: { kind: "all" },
  lastSingle: null,
  lastSet: [],
});
const slug = /^[a-zA-Z0-9._-]{1,128}$/u;
const validSlug = (value: unknown): value is string =>
  typeof value === "string" && slug.test(value);
export function selection(slugs: readonly string[]): Scope | null {
  if (
    !slugs.length ||
    slugs.length > 20 ||
    new Set(slugs).size !== slugs.length ||
    !slugs.every(validSlug)
  )
    return null;
  return slugs.length === 1
    ? { kind: "single", slug: slugs[0]! }
    : { kind: "set", slugs: [...slugs] };
}
function validScope(value: unknown): Scope | null {
  const scope = value as Partial<Scope> | null;
  if (!scope) return null;
  if (scope.kind === "all") return { kind: "all" };
  if (scope.kind === "single" && validSlug(scope.slug))
    return { kind: "single", slug: scope.slug };
  if (
    scope.kind === "set" &&
    Array.isArray(scope.slugs) &&
    scope.slugs.length >= 2
  )
    return selection(scope.slugs);
  return null;
}
export function rememberScope(
  previous: DeviceScope,
  scope: Scope,
): DeviceScope {
  const active = validScope(scope);
  if (!active) return previous;
  return {
    active,
    lastSingle: active.kind === "single" ? active.slug : previous.lastSingle,
    lastSet: active.kind === "set" ? active.slugs : previous.lastSet,
  };
}
export function restoreDeviceScope(raw: string | null): DeviceScope {
  if (raw === null) return initialDeviceScope();
  try {
    const value = JSON.parse(raw) as Partial<DeviceScope> | null;
    if (!value) return { ...initialDeviceScope(), active: null };
    const lastSet =
      Array.isArray(value.lastSet) && selection(value.lastSet)?.kind === "set"
        ? value.lastSet
        : [];
    return {
      active: validScope(value.active),
      lastSingle: validSlug(value.lastSingle) ? value.lastSingle : null,
      lastSet,
    };
  } catch {
    return { ...initialDeviceScope(), active: null };
  }
}
const key = (accountKey: string) => "sentrybox.android-scope.v1." + accountKey;
export function readScope(accountKey: string) {
  try {
    return restoreDeviceScope(localStorage.getItem(key(accountKey)));
  } catch {
    return initialDeviceScope();
  }
}
export function writeScope(accountKey: string, value: DeviceScope): boolean {
  try {
    localStorage.setItem(key(accountKey), JSON.stringify(value));
    return true;
  } catch {
    return false;
  }
}
export function missingProjects(
  scope: Scope,
  items: readonly { slug: string }[],
) {
  return scopeSlugs(scope).filter(
    (slug) => !items.some((project) => project.slug === slug),
  );
}
