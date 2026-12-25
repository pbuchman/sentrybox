import { execFileSync } from "node:child_process";
import { readFileSync, readdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import process from "node:process";
import console from "node:console";
import { pathToFileURL } from "node:url";
import { parseArgs } from "node:util";
import colors from "color-name";
import stylelint from "stylelint";
import ts from "typescript";

const register = "scripts/design/legacy.txt";
const tokens = "apps/web/src/design-system/tokens.css";
const rule = "sentrybox/design-tokens";
const named = new RegExp(
  "(?<![\\w-])(" + Object.keys(colors).join("|") + ")(?![\\w-])",
  "i",
);
const paint =
  /#[\da-f]{3,8}\b|\b(?:rgba?|hsla?|hwb|(?:ok)?l(?:ab|ch)|color|device-cmyk)\(/i;
const length =
  /(?:^|[^\w-])(?:\d*\.\d+|\d+)(?:[a-z]+\b|%)|\b(?:x{0,3}-?(?:large|small)|medium|smaller|larger)\b/i;

function literal(prop, value) {
  // Ignore quoted text and resource fragments such as url(#abc).
  const raw = value
    .replace(/--[\w-]+/g, "token")
    .replace(/url\([^)]*\)|"[^"]*"|'[^']*'/gi, "");
  if (paint.test(raw) || named.test(raw)) return true;
  if (/^border(?:-\w+-\w+)?-radius$/i.test(prop)) {
    // Zero disables rounding. 50% is a circle, independent of shape scale.
    return length.test(raw.replace(/(?<![\w.-])(?:50%|0px)(?!\w)/gi, ""));
  }
  if (/^font(?:-size)?$|^--.*(?:font-size|radius)(?:-|$)/i.test(prop)) {
    // The line height in a font shorthand is independent of its size.
    return length.test(
      prop === "font" ? raw.replace(/\/\s*[\d.]+\w*%?/, "") : raw,
    );
  }
  return false;
}

function reportKey(decl) {
  const parts = [decl.prop + ": " + decl.value];
  for (let p = decl.parent; p && p.type !== "root"; p = p.parent)
    parts.unshift(p.selector ?? "@" + p.name + " " + p.params);
  return parts.join(" | ").replace(/\s+/g, " ").trim();
}

// Follow local var() references from type and shape consumers back to their
// declarations. A variable can be used for layout too, so charge only its
// literal definitions, once each, including overrides in media queries.
function violations(declarations) {
  const aliases = new Map();
  const hits = new Set();
  for (const decl of declarations) {
    if (decl.prop.startsWith("--")) {
      if (!aliases.has(decl.prop)) aliases.set(decl.prop, []);
      aliases.get(decl.prop).push(decl);
    }
    if (/^--(?:sys|ref)-/.test(decl.prop) || literal(decl.prop, decl.value))
      hits.add(decl);
  }
  const seen = new Set();
  function follow(property, value) {
    // A font shorthand may name a separate token for line height.
    if (property === "font") value = value.split("/")[0];
    for (const [, name] of value.matchAll(/\bvar\(\s*(--[\w-]+)/gi)) {
      const key = property + ":" + name;
      if (seen.has(key)) continue;
      seen.add(key);
      for (const alias of aliases.get(name) ?? []) {
        if (literal(property, alias.value)) hits.add(alias);
        follow(property, alias.value);
      }
    }
  }
  for (const { prop, value } of declarations)
    if (/^(?:font(?:-size)?|border(?:-\w+-\w+)?-radius)$/i.test(prop))
      follow(prop, value);
  return hits;
}

const plugin = stylelint.createPlugin(rule, () => (root, result) => {
  const declarations = [];
  root.walkDecls((decl) => {
    declarations.push(decl);
  });
  for (const decl of violations(declarations))
    stylelint.utils.report({
      node: decl,
      result,
      message: reportKey(decl),
      ruleName: rule,
    });
});

async function cssFindings(file, code) {
  const { results } = await stylelint.lint({
    code,
    ignoreDisables: true,
    config: { plugins: [plugin], rules: { [rule]: true } },
  });
  return results.flatMap(({ warnings }) =>
    warnings.map(({ line, text, rule: name }) => {
      if (name !== rule) throw new Error(file + ":" + line + " " + text);
      return file + " | " + text.replace(" (" + rule + ")", "");
    }),
  );
}

// Include React style literals, extracted objects and SVG presentation attributes.
// Dynamic geometry such as the height of an activity bar is unrestricted.
function reactFindings(file, code) {
  const source = ts.createSourceFile(file, code, ts.ScriptTarget.Latest);
  const declarations = [];
  function visit(node) {
    if (
      (ts.isPropertyAssignment(node) || ts.isJsxAttribute(node)) &&
      node.initializer
    ) {
      const key = node.name.text ?? "";
      const prop = key.startsWith("--")
        ? key
        : key.replace(/[A-Z]/g, (s) => "-" + s.toLowerCase());
      if (
        /^(?:--|(?:background|border|outline|text-shadow|text-decoration|box-shadow|font|fill|stroke|color|accent|caret|filter)(?:-|$))/.test(
          prop,
        )
      ) {
        const inspect = (v) => {
          if (
            ts.isStringLiteralLike(v) ||
            ts.isTemplateExpression(v) ||
            ts.isNumericLiteral(v)
          ) {
            const value = ts.isTemplateExpression(v)
              ? v.getText(source).slice(1, -1)
              : v.text;
            const px =
              ts.isNumericLiteral(v) &&
              Number(value) &&
              /(?:radius|font-size)$/.test(prop);
            declarations.push({ prop, value: px ? value + "px" : value });
          } else ts.forEachChild(v, inspect);
        };
        inspect(node.initializer);
      }
    }
    ts.forEachChild(node, visit);
  }
  visit(source);
  return [...violations(declarations)].map(
    ({ prop, value }) =>
      file + " | JSX | " + prop + ": " + value.replace(/\s+/g, " "),
  );
}

export async function inspectFile(file, text) {
  if (file === tokens) return [];
  if (file.endsWith(".css")) return cssFindings(file, text);
  if (file === "apps/server/src/auth/login.ts") {
    const body = text.match(/const styles = `([\s\S]*?)`;/);
    if (!body) throw new Error("Cannot locate login styles");
    return cssFindings(file, body[1]);
  }
  if (file.endsWith(".html"))
    return cssFindings(
      file,
      [...text.matchAll(/<style[^>]*>([\s\S]*?)<\/style>/gi)]
        .map(([, css]) => css)
        .join("\n"),
    );
  return reactFindings(file, text);
}

export async function scan(root) {
  const dir = "apps/web/src";
  const files = readdirSync(join(root, dir), { recursive: true })
    .filter(
      (name) =>
        /\.(css|tsx?|jsx?)$/.test(name) && !/\.(?:test|spec)\./.test(name),
    )
    .map((name) => join(dir, name));
  files.push("apps/web/index.html", "apps/server/src/auth/login.ts");
  const hits = [];
  for (const file of files)
    hits.push(
      ...(await inspectFile(file, readFileSync(join(root, file), "utf8"))),
    );
  return hits.sort();
}

// Keep a multiset. Removing one occurrence cannot pay for a new declaration.
export function excess(actual, budget) {
  const remaining = new Map();
  for (const entry of budget)
    remaining.set(entry, (remaining.get(entry) ?? 0) + 1);
  return actual.filter((entry) => {
    const count = remaining.get(entry) ?? 0;
    if (!count) return true;
    remaining.set(entry, count - 1);
    return false;
  });
}

function entries(text) {
  return text.split("\n").filter(Boolean);
}

async function main() {
  const { values } = parseArgs({ options: { prune: { type: "boolean" } } });
  const current = await scan(".");
  const legacy = entries(readFileSync(register, "utf8"));
  const added = excess(current, legacy);
  const removed = excess(legacy, current);
  const base = process.env.DESIGN_BASE;
  if (base) {
    if (!/^[\da-f]{40}$/i.test(base)) throw new Error("Invalid DESIGN_BASE");
    const git = (...args) => execFileSync("git", args, { encoding: "utf8" });
    if (git("ls-tree", "--name-only", base, "--", register).trim())
      added.push(
        ...excess(legacy, entries(git("show", base + ":" + register))),
      );
  }
  if (added.length) {
    console.error(
      "Replace new literals with design tokens:\n" + added.join("\n"),
    );
    process.exitCode = 1;
  } else if (removed.length && !values.prune) {
    console.error(
      "Retire " +
        removed.length +
        " fixed entries with node scripts/design/check.mjs --prune",
    );
    process.exitCode = 1;
  } else {
    if (values.prune && removed.length)
      writeFileSync(register, current.map((x) => x + "\n").join(""));
    console.log(
      "Design tokens checked. Remaining legacy declarations: " + current.length,
    );
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href)
  await main();
