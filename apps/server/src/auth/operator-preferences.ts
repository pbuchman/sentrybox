export interface AccountPrefs {
  readonly theme: "system" | "light" | "dark";
  readonly expanded: boolean;
  readonly lastScope: string | null;
}

// Match scopeParams exactly. Parsing and re-encoding arbitrary URL input
// would also accept queries, escaped keys and repeated or reordered fields.
const project = /^project=[a-zA-Z0-9._-]{1,128}$/u;
function validScope(value: unknown): boolean {
  if (value === null || value === "scope=all") return true;
  if (typeof value !== "string") return false;
  if (project.test(value)) return true;
  const [scope, ...projects] = value.split("&");
  return (
    scope === "scope=set" &&
    projects.length >= 2 &&
    projects.length <= 20 &&
    new Set(projects).size === projects.length &&
    projects.every((entry) => project.test(entry))
  );
}

export function isPreferencePatch(
  value: unknown,
): value is Partial<AccountPrefs> {
  if (!value || typeof value !== "object" || Array.isArray(value)) return false;
  const entries = Object.entries(value);
  return (
    entries.length > 0 &&
    entries.every(([field, choice]) => {
      switch (field) {
        case "theme":
          return choice === "system" || choice === "dark" || choice === "light";
        case "expanded":
          return typeof choice === "boolean";
        case "lastScope":
          return validScope(choice);
        default:
          return false;
      }
    })
  );
}
