import { Button, Chip, IconButton } from "../design-system/index.js";
import { useEffect, useLayoutEffect, useRef, useState } from "react";
import type { Facets, FacetValue, Project } from "../api/client.js";
import { ISSUE_SORT_OPTIONS, issueSort } from "../issue-sort.js";
import {
  dateProblem,
  facetText,
  fields,
  parseSearch,
  statusOptions,
  statusProblem,
  windows,
  type Field,
} from "../issue-query.js";
import { Icon } from "./icons.js";

interface FilterBarProps {
  readonly facets: Facets;
  readonly projects: readonly Project[];
  readonly filters: URLSearchParams;
  readonly onApply: (filters: URLSearchParams) => void;
  readonly onClear: () => void;
  readonly onEditing: (editing: boolean) => void;
  readonly onSwitch: (slug: string, id: string) => void;
  readonly bounds?: { from: string | null; to: string | null } | undefined;
}
const labels = {
  release: "Release",
  service: "Service",
  level: "Level",
  environment: "Environment",
};
const dateKeys = ["window", "from", "to"];
function timeLabel(params: URLSearchParams) {
  const key = params.get("window");
  if (!key && (params.has("from") || params.has("to"))) return "UTC interval";
  return (
    windows.find(([value]) => value === (key ?? "all"))?.[1] ?? "Invalid period"
  );
}
function removeTime(params: URLSearchParams) {
  for (const key of dateKeys) params.delete(key);
}
function optionName(item: FacetValue) {
  if (item.value === null) return item.label ?? "Unknown";
  return item.label ?? item.value;
}
function chips(params: URLSearchParams, facets: Facets) {
  const result: { key: string; value: string; label: string }[] = [];
  for (const key of fields)
    for (const value of new Set(params.getAll(key))) {
      const item = facets[key].find((f) => f.queryValue === value);
      const label = item
        ? optionName(item)
        : key === "service" || key === "release"
          ? facetText(value)
          : value;
      result.push({ key, value, label });
    }
  if (params.has("issueId"))
    result.push({
      key: "issueId",
      value: params.get("issueId")!,
      label: "#" + params.get("issueId")!,
    });
  if (dateKeys.some((k) => params.has(k)))
    result.push({ key: "window", value: "", label: timeLabel(params) });
  return result;
}
function suggestions(query: string, facets: Facets) {
  const match =
    /(?:^|\s)(service|level|release|environment|is):([^"\s]*)$/u.exec(query);
  if (!match) return [];
  const field = match[1] as Field | "is";
  const options =
    field === "is"
      ? ["open", "resolved", "all"].map((label) => ({ label, token: label }))
      : facets[field].map((item) => ({
          label: optionName(item),
          token: item.value === null ? "unknown" : JSON.stringify(item.value),
        }));
  return options
    .filter((o) => o.label.toLowerCase().startsWith(match[2]!.toLowerCase()))
    .slice(0, 8)
    .map((o) => ({
      label: field + ":" + o.label,
      text: query.slice(0, match.index).trimEnd() + " " + field + ":" + o.token,
    }));
}
export function FilterBar({
  facets,
  projects,
  filters,
  onApply,
  onClear,
  onEditing,
  onSwitch,
  bounds,
}: FilterBarProps) {
  const [draft, setDraft] = useState<URLSearchParams | null>(null);
  const [expanded, setExpanded] = useState(false);
  const [focused, setFocused] = useState(false);
  const [composing, setComposing] = useState(false);
  const trigger = useRef<HTMLButtonElement>(null);
  const input = useRef<HTMLInputElement>(null);
  const current = filters.get("query") ?? "";
  const [query, setQuery] = useState(current);
  const pending = query !== current;
  const result =
    pending || query.length > 1024
      ? parseSearch(query, filters)
      : { ok: true as const, params: filters };
  const invalidStatus = statusProblem(filters);
  const error = result.ok
    ? (invalidStatus ?? dateProblem(filters))
    : result.message;
  const timer = useRef<number | undefined>(undefined);
  const suggestionsList = focused ? suggestions(query, facets) : [];
  const qualified = /^([\w.-]+)#([1-9]\d*)$/u.exec(query.trim());
  const target = qualified && projects.find((p) => p.slug === qualified[1]);
  const active = chips(filters, facets);
  const status = invalidStatus ? null : (filters.get("status") ?? "unresolved");
  useLayoutEffect(() => {
    setQuery(current);
    setExpanded(false);
  }, [current, filters]);
  useLayoutEffect(() => {
    onEditing(pending || composing || error !== null || draft !== null);
  }, [pending, composing, error, draft, onEditing]);
  function apply(next: URLSearchParams) {
    window.clearTimeout(timer.current);
    setQuery(next.get("query") ?? "");
    setExpanded(false);
    if (next.toString() !== filters.toString()) onApply(next);
  }
  function commit() {
    if (!result.ok || composing) {
      input.current?.focus();
      return null;
    }
    if (pending) apply(result.params);
    return new URLSearchParams(result.params);
  }
  useEffect(() => {
    if (composing || draft || !pending) return;
    const parsed = parseSearch(query, filters);
    if (!parsed.ok) return;
    timer.current = window.setTimeout(() => {
      setQuery(parsed.params.get("query") ?? "");
      if (parsed.params.toString() !== filters.toString())
        onApply(parsed.params);
    }, 350);
    return () => window.clearTimeout(timer.current);
  }, [composing, draft, filters, onApply, pending, query]);
  function update(change: (next: URLSearchParams) => void) {
    if (!result.ok || composing) {
      input.current?.focus();
      return;
    }
    const next = new URLSearchParams(result.params);
    change(next);
    apply(next);
  }
  function openPanel() {
    const next = commit();
    if (next) setDraft(next);
  }
  function closePanel() {
    setDraft(null);
    trigger.current?.focus({ preventScroll: true });
  }
  function clearAll() {
    window.clearTimeout(timer.current);
    setQuery("");
    setExpanded(false);
    onClear();
  }
  return (
    <div className="issue-controls">
      <div className="control-toolbar">
        <div
          className="issue-search"
          onBlur={(e) => {
            if (!e.currentTarget.contains(e.relatedTarget)) setFocused(false);
          }}
        >
          <Icon name="search" size={18} />
          <input
            aria-label="Search issues"
            ref={input}
            aria-invalid={!!error}
            type="search"
            placeholder="Search issues or type service:"
            autoComplete="off"
            value={query}
            onFocus={() => setFocused(true)}
            onChange={(e) => {
              setQuery(e.target.value);
              setFocused(true);
            }}
            onCompositionStart={() => setComposing(true)}
            onCompositionEnd={() => setComposing(false)}
            onKeyDown={(e) => {
              if (composing || e.nativeEvent.isComposing) return;
              if (e.key === "Enter") {
                e.preventDefault();
                commit();
                setFocused(false);
              }
              if (e.key === "Escape") {
                e.preventDefault();
                e.stopPropagation();
                window.clearTimeout(timer.current);
                setQuery(current);
                setFocused(false);
              }
            }}
          />
          {suggestionsList.length || target ? (
            <div className="query-suggestions" aria-label="Suggestions">
              {target && qualified ? (
                <button
                  type="button"
                  onClick={() => {
                    window.clearTimeout(timer.current);
                    setFocused(false);
                    onSwitch(target.slug, qualified[2]!);
                  }}
                >
                  Find {target.slug}#{qualified[2]} in {target.name}
                </button>
              ) : null}
              {suggestionsList.map(({ label, text }) => (
                <button
                  key={text}
                  type="button"
                  onClick={() => {
                    const parsed = parseSearch(text, filters);
                    if (parsed.ok) apply(parsed.params);
                    else setQuery(text);
                    input.current?.focus();
                    setFocused(false);
                  }}
                >
                  {label}
                </button>
              ))}
            </div>
          ) : null}
        </div>
        <div className="status-tabs" role="group" aria-label="Issue status">
          {statusOptions.map(([value, label]) => (
            <button
              key={value}
              type="button"
              className={status === value ? "is-active" : undefined}
              aria-label={label}
              aria-pressed={status === value}
              onClick={() => update((next) => next.set("status", value))}
            >
              {status === value ? <Icon name="check" size={16} /> : null}
              {value === "archived" ? (
                <>
                  <span className="short-status">Hidden</span>
                  <span className="full-status">{label}</span>
                </>
              ) : (
                label
              )}
            </button>
          ))}
        </div>
        <div className="toolbar-actions">
          <Button
            variant="outlined"
            type="button"
            className="range-trigger"
            title={
              bounds
                ? (bounds.from ?? "No start") + " – " + (bounds.to ?? "No end")
                : "Time range"
            }
            onClick={openPanel}
          >
            {timeLabel(filters)}
          </Button>
          <Button
            variant="outlined"
            type="button"
            className="filter-trigger"
            ref={trigger}
            aria-haspopup="dialog"
            aria-expanded={draft !== null}
            onClick={openPanel}
          >
            <Icon name="filter" size={17} />
            Filters{" "}
            {active.length ? (
              <span className="filter-count">{active.length}</span>
            ) : null}
          </Button>
          <label className="sort-control">
            <select
              aria-label="Sort issues"
              value={issueSort(filters.get("sort"))}
              onChange={(e) =>
                update((next) => {
                  if (e.target.value === "last-desc") next.delete("sort");
                  else next.set("sort", e.target.value);
                })
              }
            >
              {ISSUE_SORT_OPTIONS.map((o) => (
                <option key={o.value} value={o.value}>
                  {o.label}
                </option>
              ))}
            </select>
          </label>
        </div>
      </div>
      {error ? (
        <p role="alert" className="query-error">
          {error}
        </p>
      ) : null}
      {active.length ||
      query ||
      filters.has("sort") ||
      status !== "unresolved" ? (
        <div className="active-filter-row" aria-label="Active filters">
          <div className="active-filter-chips">
            {active
              .slice(0, expanded ? active.length : 3)
              .map(({ key, value, label }) => (
                <Chip
                  key={key + "-" + value}
                  type="button"
                  title={key + " · " + label}
                  aria-label={"Remove " + key + " " + label}
                  onClick={() =>
                    update((next) => {
                      if (key === "window") removeTime(next);
                      else next.delete(key, value);
                    })
                  }
                >
                  <span>{label}</span>
                  <Icon name="close" size={14} />
                </Chip>
              ))}
            {active.length > 3 ? (
              <button
                type="button"
                aria-expanded={expanded}
                onClick={() => setExpanded(!expanded)}
              >
                {expanded ? "Show less" : "+" + String(active.length - 3)}
              </button>
            ) : null}
          </div>
          <button
            type="button"
            className="clear-filter-link"
            onClick={clearAll}
          >
            Clear all
          </button>
        </div>
      ) : null}
      {draft ? (
        <FilterPanel
          draft={draft}
          setDraft={setDraft}
          bounds={bounds}
          facets={facets}
          close={closePanel}
          submit={() => {
            closePanel();
            apply(draft);
          }}
        />
      ) : null}
    </div>
  );
}

interface PanelProps {
  readonly draft: URLSearchParams;
  readonly setDraft: (p: URLSearchParams) => void;
  readonly facets: Facets;
  readonly close: () => void;
  readonly submit: () => void;
  readonly bounds: FilterBarProps["bounds"];
}
function FilterPanel({
  draft,
  setDraft,
  facets,
  close,
  submit,
  bounds,
}: PanelProps) {
  const ref = useRef<HTMLDialogElement>(null);
  useLayoutEffect(() => {
    const panel = ref.current!;
    if (typeof panel.showModal === "function") panel.showModal();
    else panel.open = true;
    panel.querySelector("button")?.focus();
    const reveal = () => {
      if (panel.contains(document.activeElement))
        document.activeElement?.scrollIntoView?.({ block: "nearest" });
    };
    window.addEventListener("resize", reveal);
    return () => {
      window.removeEventListener("resize", reveal);
      panel.close?.();
    };
  }, []);
  function edit(change: (q: URLSearchParams) => void) {
    const next = new URLSearchParams(draft);
    change(next);
    setDraft(next);
  }
  const legacy = !draft.has("window") && draft.has("from") !== draft.has("to");
  const range = legacy
    ? "legacy"
    : (draft.get("window") ?? (draft.has("from") ? "custom" : "all"));
  const problem = dateProblem(draft);
  return (
    <dialog
      ref={ref}
      aria-labelledby="filter-title"
      className="filter-panel"
      onCancel={(e) => {
        e.preventDefault();
        close();
      }}
      onKeyDown={(e) => {
        if (e.key === "Escape" && !e.nativeEvent.isComposing) {
          e.preventDefault();
          close();
        }
      }}
      onClick={(e) => {
        if (e.target === e.currentTarget) close();
      }}
    >
      <header className="filter-panel-header">
        <h2 id="filter-title">Filters</h2>
        <IconButton type="button" aria-label="Close filters" onClick={close}>
          <Icon name="close" />
        </IconButton>
      </header>
      <div className="filter-scroll">
        <fieldset className="time-range-group">
          <legend>Time range</legend>
          <select
            aria-label="Time range"
            value={range}
            onChange={(e) =>
              edit((next) => {
                const value = e.target.value;
                if (value !== "custom") removeTime(next);
                if (value !== "all") next.set("window", value);
              })
            }
          >
            {legacy ? (
              <option value="legacy">Existing UTC interval</option>
            ) : null}
            {windows.map(([value, label]) => (
              <option key={value} value={value}>
                {label}
              </option>
            ))}
          </select>
          {range === "custom" || legacy ? (
            <div className="custom-time-range">
              {(["from", "to"] as const).map((key) => (
                <label key={key}>
                  {key === "from" ? "From (UTC)" : "To (UTC)"}
                  <input
                    type="datetime-local"
                    step="0.001"
                    value={draft.get(key)?.replace(/Z$/u, "") ?? ""}
                    onChange={(e) =>
                      edit((next) => {
                        const value = e.target.value;
                        if (value)
                          next.set(key, new Date(value + "Z").toISOString());
                        else next.delete(key);
                        if (next.has("from") && next.has("to"))
                          next.set("window", "custom");
                      })
                    }
                  />
                </label>
              ))}
            </div>
          ) : null}
          {bounds ? (
            <p>
              Applied UTC period · {bounds.from ?? "No start"} –{" "}
              {bounds.to ?? "No end"}
            </p>
          ) : null}
          <p>
            Counts include only matching events still available under the
            retention policy.
          </p>
          {problem ? (
            <p role="alert" className="query-error">
              {problem}
            </p>
          ) : null}
        </fieldset>
        <div className="filter-groups">
          {fields.map((key) => {
            const selected = draft.getAll(key);
            const options = facets[key];
            return (
              <fieldset key={key} className="filter-group">
                <legend>{labels[key]}</legend>
                {!options.length ? (
                  <p>No values under the other filters</p>
                ) : null}
                {options.map((o) => {
                  const value = selected.includes(o.queryValue)
                    ? o.queryValue
                    : o.value !== null &&
                        selected.includes(o.value) &&
                        !o.value.startsWith("~v1:")
                      ? o.value
                      : o.queryValue;
                  const checked = selected.includes(value);
                  return (
                    <label key={o.queryValue}>
                      <input
                        type="checkbox"
                        checked={checked}
                        disabled={!checked && selected.length >= 20}
                        onChange={() =>
                          edit((next) => {
                            if (checked) next.delete(key, value);
                            else next.append(key, value);
                          })
                        }
                      />
                      <span>{optionName(o)}</span>
                      <span className="option-count">{o.count}</span>
                    </label>
                  );
                })}
              </fieldset>
            );
          })}
        </div>
      </div>
      <footer className="filter-panel-footer">
        <Button
          variant="text"

          type="button"
          onClick={() =>
            edit((next) => {
              removeTime(next);
              for (const field of fields) next.delete(field);
            })
          }
        >
          Clear
        </Button>
        <Button
          variant="filled"

          type="button"
          disabled={problem !== null}
          onClick={submit}
        >
          Show issues
        </Button>
      </footer>
    </dialog>
  );
}
