import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import { inspectView, inventory, inspectStyles } from "./structure.mjs";

const screen = "screens/alerts.tsx";
const source =
  'import { SettingsScreen as Page, SettingsSection, SettingsSwitch } from "../design-system/templates.js";\nimport { Action, IconButton, NativeButton as Raw } from "../design-system/controls.js";\n';
const panel = (body) =>
  source +
  'export function Alerts(){return <Page title="Alerts"><SettingsSection title="Delivery">' +
  body +
  "</SettingsSection></Page>}";
const valid = panel(
  '<SettingsSwitch title="Errors" checked={false} onChange={save} />',
);

test("allow an imported template and explicit semantic components", () => {
  assert.deepEqual(inspectView(screen, valid, "SettingsScreen"), []);
  assert.deepEqual(
    inspectView(
      "components/alerts.tsx",
      "const row = <p>Alert</p>;",
      "Part",
      true,
    ),
    [],
  );
});

test("reject undocumented, duplicate, stale and incorrect screen compositions", () => {
  const header =
    "| [Alerts](../../apps/web/src/screens/alerts.tsx) | SettingsScreen | workspace | Changes are immediate. |";
  const parse = (text) => inventory(text, new Set(["workspace"]));
  assert.equal(parse(header).entries.get(screen), "SettingsScreen");
  for (const entry of [
    header + "\n" + header,
    header.replace("workspace", "unknown"),
    header.replace("SettingsScreen", "Missing"),
    header.replace("Changes are immediate.", ""),
  ])
    assert.ok(parse(entry).errors.length > 0);
  assert.match(
    inspectView(screen, valid, "CollectionScreen").join(),
    /Expected the registered CollectionScreen/,
  );
  assert.match(inspectView(screen, valid, "Part").join(), /named template/);
  assert.match(
    inspectView("components/alerts.tsx", valid, "SettingsScreen", true).join(),
    /Put new screens/,
  );
  assert.match(
    inspectView(
      screen,
      valid.replace("Page title", "Page title={null} subtitle"),
      "SettingsScreen",
    ).join(),
    /visible screen title/,
  );
  assert.match(
    inspectView(
      screen,
      "export function Alerts(){return <SettingsScreen title='Alerts'>Body</SettingsScreen>}",
      "SettingsScreen",
    ).join(),
    /Expected the registered/,
  );
  for (const body of [
    '<Page title="Nested">Body</Page>',
    '<Page title="Nested" />',
  ]) {
    assert.match(
      inspectView(screen, panel(body), "SettingsScreen").join(),
      /nested screen/,
    );
  }
  for (const title of ['""', '{"  "}', "{undefined}", "{false}", "{null}"]) {
    const empty = valid.replace('title="Alerts"', "title=" + title);
    assert.match(
      inspectView(screen, empty, "SettingsScreen").join(),
      /visible screen title/,
    );
  }
});

test("reject custom controls, appearance overrides and unreviewed layer escapes", () => {
  for (const body of [
    "<Raw>Save</Raw>",
    "<button>Save</button>",
    "<input />",
    "<select />",
    "<dialog />",
    '<div role="button">Action</div>',
    '<div role={"button"}>Action</div>',
    '<span role="switch">Setting</span>',
    '<div role="checkbox">Setting</div>',
    '<a role="radio">Option</a>',
    '<p className="local">Name</p>',
    '<div style={{color:"red"}} />',
    "<svg />",
    "<h1>Title</h1>",
    '<Action intent="save" variant="text">Save</Action>',
    '<Action data-variant="danger" intent="save">Save</Action>',
    "<Action {...props} />",
    "<IconButton />",
    "<Action>Save</Action>",
    '{window.confirm("Remove?")}',
    '{confirm("Remove?")}',
    '{React.createElement("button")}',
  ])
    assert.ok(
      inspectView(screen, panel(body), "SettingsScreen").length > 0,
      body,
    );
  for (const file of [
    "./alerts.css",
    "../styles/app.css",
    "../design-system/examples.js",
  ]) {
    assert.ok(
      inspectView(screen, 'import "' + file + '";\n' + valid, "SettingsScreen")
        .length > 0,
      file,
    );
  }
  assert.ok(
    inspectView("components/activity.tsx", "<p/>", "Part").some((err) =>
      err.includes("Retire unused"),
    ),
  );
  assert.ok(
    inspectView(
      "routes/check.tsx",
      panel('<Action className="small" intent="save">Save</Action>'),
      "SettingsScreen",
    ).some((err) => err.includes("className")),
  );
});

test("a feature cannot add a stylesheet, a dangling role or a new action palette", () => {
  const values = new Map([["--type-body", "font"]]);
  assert.deepEqual(
    inspectStyles("styles/app.css", "p{font:var(--type-body)}", values),
    [],
  );
  assert.ok(inspectStyles("screens/panel.css", "", values).length);
  assert.ok(
    inspectStyles("styles/app.css", "p{color:var(--sys-color-another)}", values)
      .length,
  );
  assert.ok(
    inspectStyles(
      "mobile/updates.css",
      "button{--action-label:currentColor}",
      values,
    ).length,
  );
});

test("the documented settings example and executable catalog use the same semantic row", () => {
  const guide = readFileSync("docs/design-system/templates.md", "utf8");
  const example = guide.split("```tsx")[1].split("```")[0];
  const catalog = readFileSync(
    "apps/web/src/design-system/template-examples.tsx",
    "utf8",
  );
  const expected =
    /<SettingsRow title="Environment">\s*<EnvironmentBadge name="Production"\s*\/>\s*<\/SettingsRow>/;
  for (const code of [example, catalog]) assert.match(code, expected);
  assert.deepEqual(inspectView(screen, example, "SettingsScreen"), []);
  for (const raw of [
    "Production",
    "<span>Production</span>",
    '<EnvironmentBadge name="Production"/> Production',
  ]) {
    const wrong = example.replace(
      expected,
      '<SettingsRow title="Environment">' + raw + "</SettingsRow>",
    );
    assert.match(
      inspectView(screen, wrong, "SettingsScreen").join(),
      /EnvironmentBadge/,
    );
  }
});
