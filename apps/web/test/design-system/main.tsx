import { useState } from "react";
import { createRoot } from "react-dom/client";
import "../../src/design-system/tokens.css";
import "../../src/styles/tokens.css";
import "../../src/design-system/components.css";
import {
  Button,
  Chip,
  IconButton,
  EnvironmentBadge,
  SeverityBadge,
  IssueStatus,
  DotStatus,
} from "../../src/design-system/controls.js";
import { MaterialSymbol } from "../../src/design-system/symbols.js";
import { SegmentedButton, Switch } from "../../src/design-system/patterns.js";
import { PatternsExample } from "../../src/design-system/examples.js";
import "./catalog.css";

function Actions() {
  const [action, report] = useState("Choose an action to preview its state.");
  const [favorite, star] = useState(false);
  const [selected, select] = useState(["Production"]);
  return (
    <section className="ds-example-group">
      <h2>Buttons and chips</h2>
      <div className="ds-example-row">
        {(["filled", "tonal", "outlined", "text", "danger"] as const).map(
          (variant) => {
            const label = variant.charAt(0).toUpperCase() + variant.slice(1);
            return (
              <Button
                key={variant}
                variant={variant}
                onClick={() => report(label + " button pressed.")}
              >
                {label}
              </Button>
            );
          },
        )}
        <IconButton
          aria-label="Favorite project"
          aria-pressed={favorite}
          onClick={() => star(!favorite)}
        >
          <MaterialSymbol size={24} name={favorite ? "star_filled" : "star"} />
        </IconButton>
        <Button disabled>Disabled</Button>
        <Button disabled aria-busy="true">
          Saving…
        </Button>
      </div>
      <output>{action}</output>
      <div className="ds-example-row">
        {["Production", "Staging", "Development"].map((name) => {
          const active = selected.includes(name);
          return (
            <Chip
              key={name}
              selected={active}
              onClick={() =>
                select(
                  active
                    ? selected.filter((value) => value !== name)
                    : [...selected, name],
                )
              }
            >
              {active && <MaterialSymbol size={18} name="check" />}
              {name}
            </Chip>
          );
        })}
        <Chip disabled>Archived</Chip>
      </div>
    </section>
  );
}

function Badges() {
  return (
    <section className="ds-example-group">
      <h2>Issue labels</h2>
      <dl>
        <dt>Environment</dt>
        <dd>
          {["Production", "Staging", "Development", "Unknown"].map((name) => (
            <EnvironmentBadge name={name} key={name} />
          ))}
        </dd>
        <dt>Severity</dt>
        <dd>
          {["Warning", "Error", "Fatal"].map((level) => (
            <SeverityBadge key={level} level={level} />
          ))}
        </dd>
        <dt>Issue state</dt>
        <dd>
          {["New", "Open", "Resolved", "Regressed", "Hidden"].map((label) => (
            <IssueStatus key={label} label={label} />
          ))}
        </dd>
        <dt>Assignment</dt>
        <dd>
          {["Dot · Assigned", "Dot · Unavailable"].map((label) => (
            <DotStatus key={label} label={label} />
          ))}
        </dd>
      </dl>
    </section>
  );
}

function Catalog() {
  const [theme, changeTheme] = useState("system");
  const [touch, setTouch] = useState(matchMedia("(pointer: coarse)").matches);
  return (
    <>
      <header className="catalog-heading">
        <h1>
          <MaterialSymbol size={32} name="deployed_code" /> SentryBox components
        </h1>
        <div className="ds-example-row">
          <SegmentedButton
            label="Color scheme"
            options={[
              { label: "System", value: "system" },
              { label: "Light", value: "light" },
              { label: "Dark", value: "dark" },
            ]}
            value={theme}
            onChange={(value) => {
              changeTheme(value);
              document.documentElement.dataset.theme = value;
            }}
          />
          <Switch
            label="Touch targets"
            checked={touch}
            onChange={(event) => setTouch(event.target.checked)}
          />
        </div>
      </header>
      <main className={touch ? "ds-touch" : ""}>
        <Actions />
        <Badges />
        <PatternsExample />
      </main>
    </>
  );
}

if (import.meta.env.DEV)
  createRoot(document.getElementById("root")!).render(<Catalog />);
