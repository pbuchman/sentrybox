import type { Project } from "./api/client.js";
import type { ProjectEntry } from "./api/project-contract.js";

export type Scope =
  | { readonly kind: "single"; readonly slug: string }
  | { readonly kind: "set"; readonly slugs: readonly string[] }
  | { readonly kind: "all" };
export interface ScopeState {
  readonly scope: Scope | null;
  readonly items: readonly ProjectEntry[] | null;
  readonly owner: ProjectEntry | null;
  readonly reason: string | null;
  readonly unavailable?: boolean;
}
export function scopeParams(scope: Scope) {
  const params = new URLSearchParams();
  if (scope.kind !== "single") params.set("scope", scope.kind);
  for (const slug of scopeSlugs(scope)) params.append("project", slug);
  return params;
}
export function scopeSlugs(scope: Scope): readonly string[] {
  return scope.kind === "single"
    ? [scope.slug]
    : scope.kind === "set"
      ? scope.slugs
      : [];
}
export function scopeLabel(state: ScopeState): string {
  const scope = state.scope;
  if (!scope) return "Choose a project";
  if (scope.kind === "all") return "All projects";
  if (scope.kind === "set") return scope.slugs.join(", ");
  return state.items?.find((p) => p.slug === scope.slug)?.name ?? scope.slug;
}
export function storedScope(raw: string | null): Scope | null {
  if (!raw) return null;
  const params = new URLSearchParams(raw),
    slugs = params.getAll("project");
  if (params.get("scope") === "all") return { kind: "all" };
  if (params.get("scope") === "set") return { kind: "set", slugs };
  return slugs[0] ? { kind: "single", slug: slugs[0] } : null;
}
export function resolveScope(
  params: URLSearchParams,
  items: readonly ProjectEntry[] | null,
  last: Scope | null,
): ScopeState {
  const result = (
    scope: Scope | null,
    reason: string | null,
    owner: ProjectEntry | null = null,
  ): ScopeState => ({ scope, items, reason, owner });
  if (!items)
    return result(null, "Projects are unavailable. Retry to verify access.");
  const slugs = params.getAll("project"),
    kind = params.get("scope");
  const match = (slug: string) => items.find((p) => p.slug === slug);
  const invalid = () =>
    result(null, "Invalid project selection. Choose projects to continue.");
  if (params.getAll("scope").length > 1) return invalid();
  if (kind === "all")
    return slugs.length
      ? invalid()
      : result({ kind: "all" }, "All projects · Read only");
  if (kind === "set") {
    if (
      slugs.length < 2 ||
      slugs.length > 20 ||
      new Set(slugs).size !== slugs.length
    )
      return invalid();
    const missing = slugs.find((slug) => !match(slug));
    return missing === undefined
      ? result({ kind: "set", slugs }, "Multiple projects · Read only")
      : result(
          null,
          "Project unavailable: " + missing + ". Choose projects to continue.",
        );
  }
  if (kind !== null) return invalid();
  if (slugs.length > 1) {
    const project = slugs.map(match).find(Boolean);
    return project
      ? result(
          { kind: "single", slug: project.slug },
          "Ambiguous project link · Read only. Reselect one project to make changes.",
        )
      : invalid();
  }
  if (!slugs.length) {
    if (params.has("issue") || params.has("event"))
      return result(null, "No project selected · Read only");
    if (!items.some((p) => p.enabled))
      return result(
        null,
        items.length ? "All projects are disabled · Read only" : null,
      );
    if (
      !params.size &&
      last &&
      scopeSlugs(last).every((slug) => match(slug)?.enabled)
    ) {
      const restored = resolveScope(scopeParams(last), items, null);
      if (restored.scope) return restored;
    }
    return result({ kind: "all" }, "All projects · Read only");
  }
  const project = match(slugs[0]!);
  if (!project)
    return result(
      null,
      "Project unavailable: " +
        (slugs[0] || "(empty)") +
        ". Choose a project to continue.",
    );
  const scope: Scope = { kind: "single", slug: project.slug };
  return project.enabled
    ? result(scope, null, project)
    : result(scope, project.name + " is disabled · Read only");
}
export function withAvailability(
  state: ScopeState,
  unavailable: boolean,
): ScopeState {
  return unavailable
    ? {
        ...state,
        owner: null,
        unavailable: true,
        reason:
          "Project catalogue is stale · Read only. Retry to verify access.",
      }
    : state;
}
export function scopeIncludes(state: ScopeState, project: Project) {
  return Boolean(
    state.scope &&
    (state.scope.kind === "all" ||
      scopeSlugs(state.scope).includes(project.slug)) &&
    state.items?.some((p) => p.id === project.id && p.slug === project.slug),
  );
}
export function canAct(
  state: ScopeState,
  owner: Project,
  settled: boolean,
  readOnly: boolean,
): boolean {
  return (
    settled &&
    !readOnly &&
    state.reason === null &&
    state.scope?.kind === "single" &&
    state.owner?.enabled === true &&
    state.owner.id === owner.id &&
    state.owner.slug === owner.slug &&
    scopeIncludes(state, owner)
  );
}

// A single selected row can be assigned from a verified aggregate view.
// Bulk and lifecycle mutations still require canAct and a single owner.
export function canAssignDot(
  state: ScopeState,
  owner: Project,
  settled: boolean,
  readOnly: boolean,
): boolean {
  if (state.scope?.kind === "single")
    return canAct(state, owner, settled, readOnly);
  return (
    settled &&
    !readOnly &&
    !state.unavailable &&
    scopeIncludes(state, owner) &&
    !!state.items?.some(
      (p) => p.id === owner.id && p.slug === owner.slug && p.enabled,
    )
  );
}
