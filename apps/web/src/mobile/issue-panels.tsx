import { Button, Chip } from "../design-system/index.js";
import { useId, useRef, useState } from "react";
import type { Facets } from "../api/client.js";
import {
  dashboardFilter,
  dateProblem,
  facetText,
  leaveDashboard,
  preserveDashboardWindow,
  windows,
  type Field,
} from "../issue-query.js";
import { Glyph } from "./glyph.js";
import { Sheet } from "./sheet.js";

export const statuses = {
  unresolved: "Open",
  resolved: "Resolved",
  all: "All",
  archived: "Hidden",
};

export function facetLabel(field: Field, value: string) {
  return field === "service" || field === "release" ? facetText(value) : value;
}

type FilterProps = {
  params: URLSearchParams;
  close(): void;
  apply(next: URLSearchParams): void;
};

export function TimeRange({ params, close, apply }: FilterProps) {
  const metric = dashboardFilter(params);
  const current =
    params.get("window") ??
    (params.has("to") || params.has("from") ? "custom" : "all");
  const [custom, setCustom] = useState(current === "custom");
  const [error, setError] = useState("");
  const id = useId();
  function select(period: string, values?: FormData) {
    if (period === current && !values) {
      close();
      return;
    }
    const next = metric ? leaveDashboard(params) : new URLSearchParams(params);
    if (metric === "received") next.set("status", "all");
    next.delete("asOf");
    next.set("window", period);
    for (const key of ["from", "to"]) {
      if (values) next.set(key, String(values.get(key) ?? "").trim());
      else next.delete(key);
    }
    const problem = dateProblem(next);
    if (problem) {
      setError(problem);
      return;
    }
    apply(next);
  }
  function option([value, label]: readonly [string, string]) {
    const active = current === value;
    return (
      <button
        type="button"
        className="sb-quiet sb-period-option"
        key={value}
        aria-pressed={active}
        onClick={() => (value === "custom" ? setCustom(true) : select(value))}
      >
        {value === "all" ? "All time" : label}
        {active && <Glyph name="check" size={18} />}
      </button>
    );
  }
  const short = ["24h", "7d", "30d", "all"];
  return (
    <Sheet
      title="Time range"
      onClose={close}
      className="sb-period-sheet"
      footer={
        custom ? (
          <Button type="submit" form={id}>
            Apply range
          </Button>
        ) : undefined
      }
    >
      {metric && (
        <p>
          {metric === "open"
            ? "Changing the range excludes hidden issues."
            : "Changing the range leaves the dashboard snapshot."}
        </p>
      )}
      {short.map((key) => option(windows.find(([value]) => key === value)!))}
      <details open={!short.includes(current)}>
        <summary>More ranges</summary>
        {windows.filter(([key]) => !short.includes(key)).map(option)}
      </details>
      {custom && (
        <form
          id={id}
          onSubmit={(event) => {
            event.preventDefault();
            select("custom", new FormData(event.currentTarget));
          }}
        >
          {["from", "to"].map((key) => (
            <label key={key} className="sb-query-input">
              {key === "from" ? "From UTC" : "To UTC"}
              <input
                name={key}
                defaultValue={params.get(key) ?? ""}
                placeholder="2026-12-22T12:00:00.000Z"
              />
            </label>
          ))}
          {error && <p role="alert">{error}</p>}
        </form>
      )}
    </Sheet>
  );
}

function Choices({
  title,
  selected,
  options,
  choose,
}: {
  title: string;
  selected: string[];
  options: readonly (readonly [string, string])[];
  choose(value: string): void;
}) {
  return (
    <div role="group" aria-label={title} className="sb-choices">
      <strong>{title}</strong>
      {options.map(([value, label]) => {
        const active = selected.includes(value);
        return (
          <Chip
            key={value}
            type="button"
            selected={active}
            onClick={() => choose(value)}
          >
            <span>
              {active && <Glyph name="check" size={15} />}
              {label}
            </span>
          </Chip>
        );
      })}
    </div>
  );
}

export function IssueFilters({
  params,
  close,
  apply,
  facets,
  asOf,
}: FilterProps & {
  facets: Facets | null;
  asOf?: string | undefined;
}) {
  const [draft, setDraft] = useState(() => new URLSearchParams(params));
  const formId = useId();
  const status = draft.get("status") ?? "unresolved";
  const metric = dashboardFilter(draft);
  function update(field: string, value: string) {
    const changedStatus = field === "status" && value !== status;
    const next =
      changedStatus && metric
        ? leaveDashboard(draft)
        : new URLSearchParams(draft);
    if (value) next.set(field, value);
    else next.delete(field);
    setDraft(next);
  }
  function reset() {
    const next = new URLSearchParams();
    for (const [field, value] of params)
      if (field === "scope" || field === "project" || field === "sort")
        next.append(field, value);
    next.set("status", "unresolved");
    setDraft(next);
  }
  function facet(field: Field, title: string) {
    const values = draft.getAll(field);
    const options = new Map([["", "All"]]);
    for (const item of facets?.[field] ?? [])
      options.set(item.queryValue, item.label ?? "Unknown");
    for (const value of values)
      if (!options.has(value)) options.set(value, facetLabel(field, value));
    const choices = (
      <Choices
        title={title}
        selected={values.length ? values : [""]}
        options={[...options]}
        choose={(value) => update(field, value)}
      />
    );
    if (field === "environment" || field === "level") return choices;
    return (
      <details>
        <summary>
          {title}
          <span>
            {values.length
              ? values.map((v) => facetLabel(field, v)).join(", ")
              : "All " + title.toLowerCase() + "s"}
          </span>
          <Glyph name="down" size={16} />
        </summary>
        {choices}
      </details>
    );
  }
  return (
    <Sheet
      title="Filters"
      onClose={close}
      className="sb-query-sheet"
      footer={
        <>
          <Button type="button" variant="text" onClick={reset}>
            Reset
          </Button>
          <Button type="submit" form={formId}>
            Apply filters
          </Button>
        </>
      }
    >
      <form
        id={formId}
        onSubmit={(event) => {
          event.preventDefault();
          const next = new URLSearchParams(draft);
          if (!metric) next.delete("asOf");
          else preserveDashboardWindow(next);
          if (!next.has("status")) next.set("status", "unresolved");
          apply(next);
        }}
      >
        <Choices
          title="Status"
          selected={[status]}
          options={Object.entries(statuses)}
          choose={(value) => update("status", value)}
        />
        {facet("environment", "Environment")}
        {facet("level", "Level")}
        {facet("service", "Service")}
        {facet("release", "Release")}
        <label className="sb-query-input">
          Search
          <input
            type="search"
            value={draft.get("query") ?? ""}
            maxLength={1024}
            onChange={(event) => update("query", event.target.value)}
          />
        </label>
        {metric && metric !== "open" && (
          <p>Changing status leaves the dashboard snapshot.</p>
        )}
        {status === "unresolved" &&
          (metric === "open" ||
            (!metric &&
              !draft.has("from") &&
              !draft.has("to") &&
              (draft.get("window") ?? "all") === "all" &&
              asOf)) && (
            <label className="sb-hidden-choice">
              Include hidden issues
              <input
                type="checkbox"
                role="switch"
                checked={metric === "open"}
                onChange={(event) => {
                  if (!event.target.checked) {
                    setDraft(leaveDashboard(draft));
                    return;
                  }
                  if (!asOf) return;
                  // Reuse the dashboard's all-time open selection, including its
                  // snapshot time. Archive keys themselves never leave the device.
                  const next = new URLSearchParams(draft);
                  next.set("dashboardOpen", "1");
                  next.set("asOf", asOf);
                  setDraft(preserveDashboardWindow(next));
                }}
              />
            </label>
          )}
      </form>
    </Sheet>
  );
}

export function SaveView({
  initialName,
  summary,
  hasSearch,
  online,
  close,
  save,
}: {
  initialName: string;
  summary: string;
  hasSearch: boolean;
  online: boolean;
  close(): void;
  save(name: string, includeText: boolean): string | null;
}) {
  const [name, rename] = useState(initialName);
  const [includeText, setIncludeText] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const input = useRef<HTMLInputElement>(null);
  const id = useId();
  return (
    <Sheet
      title="Save current view"
      className="sb-save-sheet"
      onClose={close}
      footer={
        <Button form={id} type="submit" disabled={!online || !name.trim()}>
          Save view
        </Button>
      }
    >
      <form
        id={id}
        onSubmit={(event) => {
          event.preventDefault();
          setError(save(name.trim(), includeText));
        }}
      >
        <label htmlFor={id + "-name"}>View name</label>
        <div className="sb-view-input">
          <input
            autoFocus
            data-initial-focus
            ref={input}
            id={id + "-name"}
            autoComplete="off"
            maxLength={80}
            value={name}
            onChange={(event) => {
              setError(null);
              rename(event.target.value);
            }}
          />
          {name && (
            <button
              type="button"
              className="sb-quiet"
              aria-label="Clear view name"
              onClick={() => {
                setError(null);
                rename("");
                input.current?.focus();
              }}
            >
              <Glyph name="close" size={15} />
            </button>
          )}
        </div>
        <p>{summary}</p>
        {hasSearch && (
          <label className="sb-include-text">
            <input
              type="checkbox"
              checked={includeText}
              onChange={(event) => setIncludeText(event.target.checked)}
            />{" "}
            Include search text
          </label>
        )}
        {error && <p role="alert">{error}</p>}
      </form>
    </Sheet>
  );
}
