// Dev catalog only. Keep the scenarios out of the public entry point.
import { useState } from "react";
import { MaterialSymbol } from "./symbols.js";
import { Action } from "./controls.js";
import {
  TextField,
  Checkbox,
  Radio,
  Switch,
  SegmentedButton,
  Menu,
  Dialog,
  BottomSheet,
  TooltipButton,
  Snackbar,
  Navigation,
  ProgressIndicator,
  EmptyState,
  ErrorState,
} from "./patterns.js";

const destinations = [
  ["Dashboard", "dashboard"],
  ["Issues", "error"],
  ["Views", "bookmark"],
  ["Settings", "settings"],
] as const;

const filters = [
  { value: "open", label: "Open" },
  { value: "resolved", label: "Resolved" },
  { value: "all", label: "All" },
];

export function PatternsExample() {
  const [filter, select] = useState("open");
  const [panel, show] = useState<"dialog" | "sheet" | null>(null);
  const [feedback, setFeedback] = useState("View saved.");
  const [layout, setLayout] = useState<"top" | "bar" | "rail" | "drawer">(
    "bar",
  );
  const [tab, setTab] = useState("Issues");
  return (
    <>
      <section className="ds-example-group" id="fields">
        <h2>Inputs and selection</h2>
        <TextField
          label="Project"
          defaultValue="Checkout"
          hint="Search by name or slug."
        />
        <TextField
          label="End time"
          defaultValue="25:00"
          error="Enter a time between 00:00 and 23:59."
        />
        <TextField label="Server time zone" value="UTC" disabled />
        <Checkbox label="Include hidden issues" />
        <Switch label="Notify on regressions" defaultChecked />
        <Switch label="Notify on repeated events" disabled />
        <fieldset className="ds-radio-set">
          <legend>Sort by</legend>
          <Radio name="sort" value="recent" defaultChecked label="Last seen" />
          <Radio name="sort" value="frequency" label="Frequency" />
        </fieldset>
        <SegmentedButton
          label="Status"
          options={filters}
          value={filter}
          onChange={select}
        />
      </section>
      <section className="ds-example-group">
        <h2>Menus and dialogs</h2>
        <div className="ds-example-row">
          <Action intent="open" onClick={() => show("dialog")}>
            Inspect event
          </Action>
          <Action intent="open" onClick={() => show("sheet")}>
            Filters
          </Action>
          <Menu label="View options">
            <Action intent="open" onClick={() => setFeedback("View opened.")}>
              Open view
            </Action>
            <Action intent="save" onClick={() => setFeedback("View saved.")}>
              Save view
            </Action>
          </Menu>
          <TooltipButton
            intent="refresh"
            tip="Refreshes this view only."
            onClick={() => setFeedback("View refreshed.")}
          >
            Refresh
          </TooltipButton>
        </div>
        {panel === "dialog" && (
          <Dialog title="Event details" onClose={() => show(null)}>
            Checkout · #319 · Production
          </Dialog>
        )}
        {panel === "sheet" && (
          <BottomSheet title="Filters" onClose={() => show(null)}>
            <SegmentedButton
              label="Issue status"
              options={filters}
              value={filter}
              onChange={select}
            />
          </BottomSheet>
        )}
        <Snackbar>{feedback}</Snackbar>
      </section>
      <section className="ds-example-group">
        <h2>Navigation</h2>
        <div className="ds-example-row">
          {(["top", "bar", "rail", "drawer"] as const).map((item) => (
            <Radio
              key={item}
              name="layout"
              value={item}
              checked={layout === item}
              label={item}
              onChange={() => setLayout(item)}
            />
          ))}
        </div>
        <Navigation label="Workspace preview" layout={layout}>
          {destinations.map(([name, icon]) => (
            <a
              key={name}
              href="#destination"
              aria-current={tab === name ? "page" : undefined}
              onClick={(event) => {
                event.preventDefault();
                setTab(name);
              }}
            >
              <MaterialSymbol size={24} name={icon} />
              {name}
            </a>
          ))}
        </Navigation>
        <p className="ds-surface" id="destination">
          {tab} preview
        </p>
      </section>
      <section className="ds-example-group">
        <h2>Issue summary and diagnostics</h2>
        <article className="ds-card">
          <h3>Payment declined</h3>
          <hr className="ds-divider" />
          <ul className="ds-list">
            <li>Environment · Production</li>
            <li>Service · Checkout</li>
          </ul>
        </article>
        <pre
          className="ds-code"
          tabIndex={0}
          aria-label="Application frame"
          role="region"
        >
          <code>submitOrder (checkout.ts:183)</code>
        </pre>
      </section>
      <section className="ds-example-group">
        <h2>Loading, empty and failed reads</h2>
        <ProgressIndicator label="Loading issues" />
        <span className="ds-skeleton" aria-hidden="true" />
        <ProgressIndicator label="Loading history" value={60} />
        <EmptyState>No issues match these filters.</EmptyState>
        <ErrorState>
          Unable to load issues. Check your connection and try again.
        </ErrorState>
      </section>
    </>
  );
}
