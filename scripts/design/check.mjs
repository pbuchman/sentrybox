import { readFileSync, readdirSync } from "node:fs";
import { join } from "node:path";
import process from "node:process";
import console from "node:console";
import { pathToFileURL } from "node:url";
import { parseArgs } from "node:util";
import colors from "color-name";
import stylelint from "stylelint";
import ts from "typescript";

const tokens = "apps/web/src/design-system/tokens.css";
const rule = "sentrybox/design-tokens";
const named = new RegExp(
  "(?<![\\w-])(" + Object.keys(colors).join("|") + ")(?![\\w-])",
  "i",
);
const paint =
  /#[\da-f]{3,8}\b|\b(?:rgba?|hsla?|hwb|(?:ok)?l(?:ab|ch)|color|device-cmyk)\(/i;
const shape = /^border(?:-\w+-\w+)?-radius$/i;
const type =
  /^(?:font(?:-family|-size|-style|-weight)?|line-height|letter-spacing)$/i;
const space =
  /^(?:(?:padding|margin)(?:-(?:top|right|bottom|left|(?:block|inline)(?:-start|-end)?))?|(?:grid-)?(?:row-|column-)?gap)$/i;
const shadow = /^(?:box|text)-shadow$/i;
const motion =
  /^(?:transition|animation)(?:-duration|-timing-function|-delay|-iteration-count)?$/i;
function controlled(prop) {
  return (
    shape.test(prop) ||
    type.test(prop) ||
    space.test(prop) ||
    shadow.test(prop) ||
    motion.test(prop)
  );
}

function literal(prop, value) {
  // Leave raw fallbacks visible when substituting token names. Quoted text
  // is harmless except in font-family and font shorthands.
  const raw = value.replace(/--[\w-]+/g, "token");
  const unquoted = raw.replace(/url\([^)]*\)|"[^"]*"|'[^']*'/gi, "");
  if (paint.test(unquoted) || named.test(unquoted)) return true;
  if (!controlled(prop)) return false;
  const clean = raw
    .replace(/\benv\(safe-area-inset-(?:top|bottom|left|right)\)/gi, "")
    .replace(/\bvar\(\s*token\s*[,)]/gi, "")
    .replace(
      /\b(?:initial|unset|inherit|revert(?:-layer)?|normal|none|auto|currentColor|transparent)\b/gi,
      "",
    )
    .replace(/(?<![\w.])0(?:\.0+)?(?:px|rem|em|ms|s|%)?(?![\w.])/gi, "");
  if (motion.test(prop)) {
    // The animation name, direction and target property are structural.
    return (
      /(?:\d|\.\d+)(?:ms|s)\b|\b(?:ease(?:-in-out|-in|-out)?|linear|cubic-bezier|steps?|step-start|step-end)\b/i.test(
        clean,
      ) ||
      (prop === "animation-iteration-count" &&
        !/^(?:\s|1\b|infinite|,|\))*$/i.test(clean))
    );
  }
  let rest = clean.replace(/\b(?:calc|min|max|clamp|light-dark)\(/gi, "");
  if (shape.test(prop)) rest = rest.replace(/(?<![\w.])50%/g, "");
  if (shadow.test(prop)) rest = rest.replace(/\binset\b/gi, "");
  // Allow an inverted or scaled token in calc(). Nonzero standalone
  // lengths, font weights, line heights and family names remain forbidden.
  return /[^\s,()*/+-]/.test(
    rest.replace(/(?:\*|\/)\s*-?\d+(?:\.\d+)?(?![\w.%])/g, (term) =>
      term.startsWith("/") && type.test(prop) ? term : "",
    ),
  );
}

// Resolve aliases across the entire client, including CSS variables written
// in JSX and consumed by a stylesheet. Check every possible definition.
function violations(declarations) {
  const protectedTokens = new Set(
    declarations
      .filter((d) => d.file === tokens && d.prop.startsWith("--"))
      .map((d) => d.prop),
  );
  const aliases = new Map();
  const hits = new Set();
  for (const decl of declarations) {
    if (decl.file === tokens && decl.prop.startsWith("--")) continue;
    if (decl.prop.startsWith("--")) {
      if (!aliases.has(decl.prop)) aliases.set(decl.prop, []);
      aliases.get(decl.prop).push(decl);
    }
    if (
      protectedTokens.has(decl.prop) ||
      /^--(?:sys|ref)-/.test(decl.prop) ||
      literal(decl.prop, decl.value)
    )
      hits.add(decl);
  }
  const seen = new Set();
  function follow(property, value) {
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
    if (controlled(prop)) follow(prop, value);
  return [...hits];
}

function context(decl) {
  const parts = [];
  for (let p = decl.parent; p && p.type !== "root"; p = p.parent)
    parts.unshift(p.selector ?? "@" + p.name + " " + p.params);
  return parts.join(" | ").replace(/\s+/g, " ").trim();
}

async function cssDeclarations(file, code) {
  const declarations = [];
  const plugin = stylelint.createPlugin(rule, () => (root) => {
    root.walkDecls((decl) => {
      if (decl.parent.type === "atrule" && decl.parent.name === "font-face")
        return;
      const { line, column } = decl.source.start;
      declarations.push({
        file,
        line,
        column,
        prop: decl.prop,
        value: decl.value.trim(),
        context: context(decl),
      });
    });
  });
  const { results } = await stylelint.lint({
    code,
    ignoreDisables: true,
    config: { plugins: [plugin], rules: { [rule]: true } },
  });
  for (const { warnings } of results)
    for (const { line, text } of warnings)
      throw new Error(file + ":" + line + " " + text);
  return declarations;
}

// Static JSX styles and SVG presentation attributes. Dimensions such as a
// chart bar's height and a floating panel's screen position are geometry.
function reactDeclarations(file, code) {
  const source = ts.createSourceFile(file, code, ts.ScriptTarget.Latest, true);
  // Resolve aliases lexically, without reading imports or loading the app.
  const options = {
    noLib: true,
    noResolve: true,
    allowJs: true,
    types: [],
    jsx: ts.JsxEmit.Preserve,
  };
  const host = ts.createCompilerHost(options);
  host.getSourceFile = (name) => (name === file ? source : undefined);
  const checker = ts.createProgram([file], options, host).getTypeChecker();
  const declarations = [];
  function visit(node) {
    if (
      ts.isPropertyAssignment(node) ||
      ts.isJsxAttribute(node) ||
      ts.isShorthandPropertyAssignment(node)
    ) {
      const key = node.name.text ?? "";
      const prop = key.startsWith("--")
        ? key
        : key.replace(/[A-Z]/g, (s) => "-" + s.toLowerCase());
      if (
        controlled(prop) ||
        /^(?:--|(?:background|border|outline|text-decoration|fill|stroke|color|accent|caret|filter)(?:-|$))/.test(
          prop,
        )
      ) {
        const seen = new Set();
        function inspect(v) {
          if (!v || seen.has(v)) return;
          seen.add(v);
          if (ts.isIdentifier(v) || ts.isPropertyAccessExpression(v)) {
            const symbol = ts.isShorthandPropertyAssignment(v.parent)
              ? checker.getShorthandAssignmentValueSymbol(v.parent)
              : checker.getSymbolAtLocation(v);
            return inspect(symbol?.valueDeclaration?.initializer);
          }
          if (ts.isConditionalExpression(v)) {
            inspect(v.whenTrue);
            inspect(v.whenFalse);
            return;
          }
          if (
            ts.isStringLiteralLike(v) ||
            ts.isTemplateExpression(v) ||
            ts.isNumericLiteral(v)
          ) {
            const position = source.getLineAndCharacterOfPosition(
              node.getStart(source),
            );
            const raw = ts.isTemplateExpression(v)
              ? v.getText(source).slice(1, -1)
              : v.text;
            const px =
              ts.isNumericLiteral(v) &&
              Number(raw) &&
              (shape.test(prop) ||
                space.test(prop) ||
                /^(font-size|letter-spacing)$/.test(prop));
            declarations.push({
              file,
              line: position.line + 1,
              column: position.character + 1,
              prop,
              value: px ? raw + "px" : raw,
              context: "JSX",
            });
          } else ts.forEachChild(v, inspect);
        }
        inspect(
          ts.isShorthandPropertyAssignment(node) ? node.name : node.initializer,
        );
      }
    }
    ts.forEachChild(node, visit);
  }
  visit(source);
  return declarations;
}

async function declarations(file, text) {
  if (file.endsWith(".css")) return cssDeclarations(file, text);
  if (file === "apps/server/src/auth/login.ts" || file.endsWith(".html")) {
    const login = file.endsWith(".ts");
    const pattern = login
      ? /const styles = \x60([\s\S]*?)\x60;/g
      : /<style[^>]*>([\s\S]*?)<\/style>/gi;
    const blocks = [...text.matchAll(pattern)];
    if (login && !blocks.length) throw new Error("Cannot locate login styles");
    const all = [];
    // Only the four provider-owned fills in the Google sign-in mark are
    // exempt. The application brand and all other SVGs use shared roles.
    const provider =
      login && text.match(/const googleMark = `<svg\b[\s\S]*?<\/svg>`;/);
    for (const attr of text.matchAll(/\b(fill|stroke)=["']([^"']+)["']/gi)) {
      const [, prop, value] = attr;
      if (
        provider &&
        attr.index >= provider.index &&
        attr.index < provider.index + provider[0].length &&
        prop === "fill" &&
        /^#(?:EA4335|4285F4|FBBC05|34A853)$/i.test(value)
      )
        continue;
      const lines = text.slice(0, attr.index).split("\n");
      all.push({
        file,
        line: lines.length,
        column: lines.at(-1).length + 1,
        prop,
        value,
        context: "SVG",
      });
    }
    for (const block of blocks) {
      // Preserve source coordinates when parsing an embedded style block.
      const offset = block.index + block[0].indexOf(block[1]);
      const padding = text.slice(0, offset).replace(/[^\n]/g, " ");
      all.push(...(await cssDeclarations(file, padding + block[1])));
    }
    return all;
  }
  return reactDeclarations(file, text);
}

function format(rows, details) {
  if (details) return rows;
  return rows.map(
    ({ file, context, prop, value }) =>
      file + " | " + context + " | " + prop + ": " + value.replace(/\s+/g, " "),
  );
}

export async function inspectFile(file, text, { details = false } = {}) {
  return format(violations(await declarations(file, text)), details);
}

export async function scan(root, { details = false } = {}) {
  const dir = "apps/web/src";
  const files = readdirSync(join(root, dir), { recursive: true })
    .filter(
      (name) =>
        /\.(css|tsx?|jsx?)$/.test(name) && !/\.(?:test|spec)\./.test(name),
    )
    .map((name) => join(dir, name));
  files.push("apps/web/index.html", "apps/server/src/auth/login.ts");
  const all = [];
  for (const file of files.sort())
    all.push(
      ...(await declarations(file, readFileSync(join(root, file), "utf8"))),
    );
  const rows = violations(all).sort(
    (a, b) =>
      a.file.localeCompare(b.file) || a.line - b.line || a.column - b.column,
  );
  return format(rows, details);
}

async function main() {
  const { values } = parseArgs({ options: { json: { type: "boolean" } } });
  const rows = await scan(".", { details: true });
  if (values.json) console.log(JSON.stringify(rows, null, 2));
  else if (rows.length) {
    console.error("Replace literals with design tokens:");
    for (const { file, line, column, prop, value, context } of rows)
      console.error(
        file +
          ":" +
          line +
          ":" +
          column +
          " " +
          context +
          " | " +
          prop +
          ": " +
          value.replace(/\s+/g, " "),
      );
  } else console.log("Design tokens checked. No literal overrides.");
  if (rows.length) process.exitCode = 1;
}
if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href)
  await main();
