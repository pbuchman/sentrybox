import { execFileSync } from "node:child_process";
import { readFileSync, readdirSync } from "node:fs";
import { join, relative, resolve, dirname } from "node:path";
import { pathToFileURL } from "node:url";
import process from "node:process";
import console from "node:console";
import postcss from "postcss";
import ts from "typescript";
import { readTokens } from "./sync.mjs";

const layouts = new Set(
  "DashboardScreen CollectionScreen DetailScreen SettingsScreen FormScreen DiagnosticScreen AuthenticationScreen SelectionSheet ActionSheet ConfirmationDialog".split(
    " ",
  ),
);
const pages = new Set([...layouts].filter((n) => n.endsWith("Screen")));
const controls = new Set([
  ...layouts,
  "DashboardMetric",
  ..."Action Chip IconButton IssueStatus EnvironmentBadge SeverityBadge ProjectSuffix DotStatus SettingsSection SettingsRow SettingsNavigation SettingsSwitch FormSection FormActions TextField Radio Switch Checkbox SegmentedButton Dialog BottomSheet Menu TooltipButton ProgressIndicator EmptyState ErrorState Snackbar Navigation".split(
    " ",
  ),
]);
const roles = new Set(["Shell", "Part", "Overlay", ...layouts]);
const styles = new Set([
  "components/dotmail.css",
  ...["app", "tokens", "account-settings", "integration-guide"].map(
    (name) => "styles/" + name + ".css",
  ),
  ...[
    "dashboard",
    "detail",
    "issues",
    "mobile",
    "project-picker",
    "settings",
    "sheet",
    "stack-trace",
    "triage",
    "updates",
    "views",
  ].map((name) => "mobile/" + name + ".css"),
]);

// These controls implement existing composite interactions. Retire the entry
// with its last use. The screen inventory explains the behavior to preserve.
const specialized = {
  "components/account-menu": { NativeButton: 6, dialog: 1 },
  "components/account-settings": { dialog: 2 },
  "components/activity": { style: 1 },
  "components/app-shell": { NativeButton: 4, select: 1, style: 1 },
  "components/create-project-dialog": { dialog: 1, form: 1 },
  "components/dot-assignment": { dialog: 1, form: 1, textarea: 1 },
  "components/dotmail-settings": { form: 1 },
  "components/event-history": { dialog: 1 },
  "components/filter-bar": { input: 2, NativeButton: 3, select: 2, dialog: 1 },
  "components/issue-row": { input: 1 },
  "components/issue-selection-toolbar": { input: 1 },
  "components/project-picker": { NativeButton: 1, dialog: 1 },
  "components/queue-empty": { NativeButton: 1 },
  "components/retry-delivery-dialog": { dialog: 1 },
  "components/saved-views": { dialog: 1 },
  "components/shortcut-help": { NativeButton: 1, dialog: 1 },
  "mobile/dashboard": { style: 1, NativeButton: 8 },
  "mobile/detail": { NativeButton: 1 },
  "mobile/issue-actions": { NativeButton: 2 },
  "mobile/issue-card": { NativeButton: 1 },
  "mobile/issue-list-card": { NativeButton: 2 },
  "mobile/issue-panels": { NativeButton: 1, form: 3, input: 1 },
  "mobile/issues": { NativeButton: 5 },
  "mobile/project-name": { NativeButton: 1 },
  "mobile/project-picker": { NativeButton: 3, input: 3 },
  "mobile/sheet": { dialog: 1 },
  "mobile/shell": { NativeButton: 1 },
  "mobile/stack-trace": { NativeButton: 3 },
  "mobile/views": { NativeButton: 1 },
  "routes/issue-detail": { NativeButton: 3 },
  "routes/issue-list": { select: 1 },
};

export function inventory(text, journeys) {
  const entries = new Map(),
    errors = [];
  for (const row of text.split("\n").filter((line) => line.startsWith("| ["))) {
    const [, owner, layout, journey, description] = row
      .split("|")
      .map((field) => field.trim().replaceAll("\u0060", ""));
    const file = owner.match(
      /\]\(\.\.\/\.\.\/apps\/web\/src\/([^()]+\.tsx)\)$/,
    )?.[1];
    if (!file || !roles.has(layout) || !journeys.has(journey) || !description) {
      errors.push(
        "Invalid owner, composition, journey or behavior in screens.md: " +
          owner,
      );
      continue;
    }
    if (entries.has(file))
      errors.push("Duplicate owner in screens.md: " + file);
    entries.set(file, layout);
  }
  return { entries, errors };
}

export function inspectView(file, text, layout, added = false) {
  const ast = ts.createSourceFile(file, text, ts.ScriptTarget.Latest, true);
  const errors = [],
    imports = new Map(),
    templates = new Set(),
    counts = {};
  const screen = file.startsWith("screens/");
  const standard = screen || added;
  const limits = specialized[file.replace(/\.tsx$/, "")] ?? {};
  function fail(node, reason) {
    errors.push(
      file +
        ":" +
        (ast.getLineAndCharacterOfPosition(node.getStart(ast)).line + 1) +
        " " +
        reason,
    );
  }
  function count(key, node) {
    counts[key] = (counts[key] ?? 0) + 1;
    if (counts[key] > (limits[key] ?? 0))
      fail(
        node,
        key +
          " requires a shared component. See docs/design-system/components.md",
      );
  }
  if (screen && !layouts.has(layout))
    fail(ast, "New screens require a named template");
  if (added && !screen && layout !== "Part")
    fail(ast, "Put new screens in apps/web/src/screens/");
  for (const node of ast.statements) {
    if (!ts.isImportDeclaration(node)) continue;
    const source = node.moduleSpecifier.text;
    const target = relative(".", resolve(dirname(file), source));
    if (
      /\.css$/.test(target) &&
      (standard ||
        (!styles.has(target) && !target.startsWith("design-system/")))
    )
      fail(node, "Move styles into the design system");
    if (
      /(?:^|\/)(?:test|fixtures?|(?:template-)?examples)(?:\/|\.|$)/.test(
        target,
      )
    )
      fail(node, "Do not import demo code");
    const bindings = node.importClause?.namedBindings;
    if (!bindings || !target.startsWith("design-system/")) continue;
    if (!ts.isNamedImports(bindings)) {
      fail(node, "Import named components");
      continue;
    }
    for (const spec of bindings.elements)
      imports.set(spec.name.text, {
        name: (spec.propertyName ?? spec.name).text,
        source: target,
      });
  }
  function value(prop) {
    const node = prop?.initializer;
    return node && ts.isJsxExpression(node) ? node.expression : node;
  }
  function insideScreen(node) {
    for (let parent = node.parent; parent; parent = parent.parent) {
      if (!ts.isJsxElement(parent) || parent.openingElement === node) continue;
      const owner = imports.get(parent.openingElement.tagName.getText(ast));
      if (owner && pages.has(owner.name)) return true;
    }
    return false;
  }
  function visit(n) {
    if (ts.isCallExpression(n)) {
      const method = n.expression.getText(ast);
      if (
        method === "window.confirm" ||
        method === "window.alert" ||
        method === "window.prompt" ||
        (standard &&
          ["prompt", "alert", "confirm"].includes(method) &&
          n.arguments[0] &&
          ts.isStringLiteralLike(n.arguments[0]))
      )
        fail(n, "Use a shared dialog");
      if (
        /(?:^|\.)createElement$/.test(method) &&
        n.arguments[0] &&
        ts.isStringLiteral(n.arguments[0]) &&
        ["button", "input", "textarea", "select", "style", "dialog"].includes(
          n.arguments[0].text,
        )
      )
        fail(n, "Do not construct controls outside JSX");
    }
    if (ts.isJsxSelfClosingElement(n) || ts.isJsxOpeningElement(n)) {
      const tag = n.tagName.getText(ast);
      const ref = imports.get(tag);
      const name = ref?.name ?? tag;
      const props = new Map(
        n.attributes.properties
          .filter(ts.isJsxAttribute)
          .map((a) => [a.name.getText(ast), a]),
      );
      if (ref && name === "SettingsRow") {
        const raw = value(props.get("title"));
        const label =
          raw && ts.isStringLiteralLike(raw)
            ? raw.text.trim().toLowerCase()
            : "";
        const badge = new Map([
          ["environment", "EnvironmentBadge"],
          ["severity", "SeverityBadge"],
          ["issue status", "IssueStatus"],
          ["dot assignment", "DotStatus"],
        ]).get(label);
        if (badge) {
          const children = ts.isJsxOpeningElement(n)
            ? n.parent.children.filter((c) => !ts.isJsxText(c) || c.text.trim())
            : [];
          const only = children[0];
          const element =
            only && ts.isJsxElement(only) ? only.openingElement : only;
          if (
            children.length !== 1 ||
            !element ||
            !(
              ts.isJsxSelfClosingElement(element) ||
              ts.isJsxOpeningElement(element)
            ) ||
            imports.get(element.tagName.getText(ast))?.name !== badge
          )
            fail(
              n,
              "A " +
                label +
                " row requires one " +
                badge +
                " child. See docs/design-system/templates.md",
            );
        }
      }
      if (ref?.source === "design-system/templates.js" && layouts.has(name))
        templates.add(name);
      if (
        [
          "button",
          "Button",
          "style",
          "NativeButton",
          "input",
          "textarea",
          "select",
          "dialog",
          "form",
        ].includes(name)
      )
        count(name, n);
      if (props.has("style")) count("style", n);
      const role = value(props.get("role"));
      if (
        props.has("dangerouslySetInnerHTML") ||
        (role &&
          ts.isStringLiteralLike(role) &&
          (role.text === "button" ||
            (standard && ["switch", "radio", "checkbox"].includes(role.text))))
      )
        fail(n, "Use semantic controls");
      if (standard || (controls.has(name) && ref)) {
        for (const key of [
          "style",
          "className",
          "variant",
          "data-variant",
          "data-intent",
          "data-tone",
        ])
          if (props.has(key)) fail(n, "Do not override " + key);
        if (standard && n.attributes.properties.some(ts.isJsxSpreadAttribute))
          fail(n, "Use explicit screen props");
      }
      if (standard) {
        if (
          ref &&
          (name === "Dialog" || name === "BottomSheet") &&
          layout !== "Part"
        )
          fail(n, "Use a named overlay template");
        if (name === "main" || name === "h1" || name === "svg")
          fail(n, "Use the shell, template title or MaterialSymbol");
        if (name === "Action" && !props.has("intent"))
          fail(n, "Action requires intent");
        if (name === "IconButton" && !props.has("aria-label"))
          fail(n, "Name the icon action");
        if (pages.has(name)) {
          if (insideScreen(n))
            fail(n, "Use a section instead of a nested screen");
          const title = value(props.get("title"));
          if (
            !title ||
            ["null", "false", "true", "undefined"].includes(
              title.getText(ast),
            ) ||
            (ts.isStringLiteralLike(title) && !title.text.trim())
          )
            fail(n, "Provide a visible screen title");
        }
      }
    }
    ts.forEachChild(n, visit);
  }
  visit(ast);
  if (layout && layouts.has(layout) && !templates.has(layout))
    fail(
      ast,
      "Expected the registered " + layout + " from design-system/templates.js",
    );
  for (const name of templates)
    if (pages.has(name) && name !== layout)
      fail(ast, "Register " + name + " in screens.md");
  for (const [key, total] of Object.entries(limits))
    if ((counts[key] ?? 0) < total)
      fail(ast, "Retire unused " + key + " allowance in structure.mjs");
  return errors;
}

export function inspectStyles(file, css, values) {
  const errors = [];
  if (!file.startsWith("design-system/") && !styles.has(file))
    errors.push("Unregistered feature stylesheet " + file);
  postcss.parse(css).walkDecls((decl) => {
    for (const [, role] of decl.value.matchAll(
      /var\(\s*(--(?:sys|type|ref|space)-[\w-]+)/g,
    )) {
      if (!values.has(role))
        errors.push(
          file + ":" + decl.source.start.line + " unknown role " + role,
        );
    }
    if (
      decl.prop.startsWith("--action-") &&
      file !== "design-system/components.css"
    )
      errors.push(file + " cannot restyle an action");
  });
  return errors;
}

export function checkStructure(root) {
  const read = (file) => readFileSync(join(root, file), "utf8");
  const suite = read("scripts/ui/journeys.mjs");
  const journeys = new Set([
    "issues",
    ...[...suite.matchAll(/\["(?:android|web|login|catalog)",\s*(\w+)\]/g)].map(
      ([, name]) => name,
    ),
  ]);
  const { entries, errors } = inventory(
    read("docs/design-system/screens.md"),
    journeys,
  );
  const src = "apps/web/src";
  const base = process.env.UI_BASE_SHA;
  if (base && !/^[0-9a-f]{40}$/.test(base))
    throw new Error("Invalid UI_BASE_SHA");
  const previous = base
    ? new Set(
        execFileSync(
          "git",
          ["ls-tree", "-r", "--name-only", "-z", base, "--", src],
          { cwd: root, encoding: "utf8" },
        ).split("\0"),
      )
    : undefined;
  const { values } = readTokens(read(src + "/design-system/tokens.css"));
  const files = new Set(
    readdirSync(join(root, src), { recursive: true }).filter(
      (file) => !/\.(?:test|spec)\./.test(file),
    ),
  );
  for (const file of entries.keys())
    if (!files.has(file)) errors.push("Missing screen owner " + file);
  for (const file of files) {
    if (file.endsWith(".css"))
      errors.push(...inspectStyles(file, read(src + "/" + file), values));
    if (file.startsWith("design-system/") || !/\.[jt]sx$/.test(file)) continue;
    if (!entries.has(file))
      errors.push("Register " + file + " in docs/design-system/screens.md");
    errors.push(
      ...inspectView(
        file,
        read(src + "/" + file),
        entries.get(file),
        previous && !previous.has(src + "/" + file),
      ),
    );
  }
  return { count: entries.size, errors };
}
if (
  process.argv[1] &&
  import.meta.url === pathToFileURL(process.argv[1]).href
) {
  const { count, errors } = checkStructure(".");
  if (errors.length) {
    console.error(errors.join("\n"));
    process.exitCode = 1;
  } else
    console.log(
      "Verified " + count + " UI source files against the screen inventory.",
    );
}
