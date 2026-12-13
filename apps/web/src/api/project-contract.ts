import type { Project } from "./client.js";

export interface ProjectEntry extends Project {
  readonly enabled: boolean;
}

export interface ProjectCatalogue {
  readonly items: readonly ProjectEntry[];
  readonly canCreate: boolean;
}

export interface ProjectForm {
  readonly slug: string;
  readonly name: string;
}

export interface ProjectReceipt {
  readonly project: ProjectEntry;
  readonly ingest: {
    readonly environment: "staging";
    readonly url: string;
    readonly dsn: string;
  };
}

export type ProjectCreation =
  | { readonly kind: "created"; readonly receipt: ProjectReceipt }
  | { readonly kind: "invalid" | "denied" | "conflict" | "uncertain" };

function record(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function only(
  value: Record<string, unknown>,
  fields: readonly string[],
): boolean {
  return (
    Object.keys(value).length === fields.length &&
    fields.every((field) => Object.hasOwn(value, field))
  );
}

function isProject(value: unknown): value is ProjectEntry {
  return (
    record(value) &&
    only(value, ["id", "slug", "name", "enabled"]) &&
    typeof value.id === "string" &&
    /^[1-9][0-9]*$/u.test(value.id) &&
    Number.isSafeInteger(Number(value.id)) &&
    typeof value.slug === "string" &&
    value.slug.length > 0 &&
    typeof value.name === "string" &&
    value.name.length > 0 &&
    typeof value.enabled === "boolean"
  );
}

export function projectCatalogue(value: unknown): ProjectCatalogue {
  if (
    !record(value) ||
    !only(value, ["items", "canCreate"]) ||
    typeof value.canCreate !== "boolean" ||
    !Array.isArray(value.items) ||
    !value.items.every(isProject)
  ) {
    throw new Error("Project catalogue is unavailable.");
  }
  const { items, canCreate } = value as unknown as ProjectCatalogue;
  if (
    new Set(items.map(({ id }) => id)).size !== items.length ||
    new Set(items.map(({ slug }) => slug)).size !== items.length
  ) {
    throw new Error("Project catalogue is unavailable.");
  }
  return { items, canCreate };
}

export function projectReceipt(
  value: unknown,
  form: ProjectForm,
): ProjectReceipt | null {
  if (
    !record(value) ||
    !only(value, ["project", "ingest"]) ||
    !isProject(value.project) ||
    !value.project.enabled ||
    value.project.slug !== form.slug ||
    value.project.name !== form.name ||
    !record(value.ingest) ||
    !only(value.ingest, ["environment", "url", "dsn"]) ||
    value.ingest.environment !== "staging" ||
    typeof value.ingest.url !== "string" ||
    typeof value.ingest.dsn !== "string"
  )
    return null;
  const { project, ingest } = value;
  try {
    const url = new URL(ingest.url as string);
    const dsn = new URL(ingest.dsn as string);
    const id = project.id;
    if (
      url.protocol !== "https:" ||
      !/^[a-f0-9]{32}$/u.test(dsn.username) ||
      ingest.url !== `${url.origin}/api/${id}/envelope/` ||
      ingest.dsn !== `https://${dsn.username}@${url.host}/${id}`
    )
      return null;
  } catch {
    return null;
  }
  return {
    project,
    ingest: {
      environment: "staging",
      url: ingest.url as string,
      dsn: ingest.dsn as string,
    },
  };
}

export function projectName(raw: string): string {
  return raw.trim().normalize("NFC");
}

export function projectFormErrors(
  slug: string,
  rawName: string,
): Partial<Record<"slug" | "name", string>> {
  const name = projectName(rawName);
  const errors: Partial<Record<"slug" | "name", string>> = {};
  if (!name.length) errors.name = "Enter a project name.";
  else if (/[\p{Cc}\p{Cs}]/u.test(name))
    errors.name = "Remove control characters or invalid Unicode from the name.";
  else if ([...name].length > 100)
    errors.name = "Shorten the project name to 100 characters.";
  if (!/^[a-z][a-z0-9-]{0,62}$/u.test(slug))
    errors.slug =
      "Use 1–63 lowercase letters, digits or hyphens. Start with a letter.";
  return errors;
}

export function canonicalProjectForm(
  slug: string,
  rawName: string,
): ProjectForm | null {
  if (Object.keys(projectFormErrors(slug, rawName)).length) return null;
  return { slug, name: projectName(rawName) };
}
