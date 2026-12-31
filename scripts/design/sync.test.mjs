import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import { readTokens, loginSource, androidResources } from "./sync.mjs";

test("reject token forks, unresolved references, cycles and mislabelled overrides", () => {
  for (const css of [
    ":root {--a:1px;--a:2px}",
    ":root {--a:var(--b);--b:var(--a)}",
    ":root {--a:var(--b)}",
    "button {--a:2px}",
    "@media print {:root {--a:1px}}",
    "@media (prefers-reduced-motion: reduce) {:root{--b:0ms}}",
  ])
    assert.throws(() => readTokens(css));
});

test("embed only required sign-in roles and their dependencies", () => {
  const { values } = readTokens(":root{--a:10px;--b:var(--a);--c:2px}");
  const login = loginSource(values, "body{padding:var(--b)}");
  assert.match(login, /--a: 10px/);
  assert.match(login, /--b: var\(--a\)/);
  assert.doesNotMatch(login, /--c/);
  assert.throws(() => loginSource(values, "var(--missing)"));
  assert.throws(() => loginSource(new Map([["--a", "</style>"]]), "var(--a)"));
});

test("lower sign-in theme pairs for browsers without light-dark()", () => {
  const { values } = readTokens(
    ":root { --ink:#000; --paper:#fff; --text:light-dark(var(--ink),var(--paper)); --fill:light-dark(#ddd,#222); --unused:light-dark(red,blue) }",
  );
  const css = loginSource(
    values,
    "a{color:var(--text);background:var(--fill)}",
  );
  assert.doesNotMatch(css, /light-dark\(|--unused/);
  const [light, dark] = css.split("@media (prefers-color-scheme: dark)");
  assert.match(light, /--text: var\(--ink\);/);
  assert.match(light, /--fill: #ddd;/);
  assert.match(light, /--paper: #fff;/);
  assert.match(dark, /--text: var\(--paper\);/);
  assert.match(dark, /--fill: #222;/);
  assert.doesNotMatch(dark, /--ink:|--paper:/);
  for (const value of [
    "light-dark(red)",
    "light-dark(red, light-dark(blue, green))",
  ]) {
    assert.throws(
      () => loginSource(new Map([["--text", value]]), "var(--text)"),
      /theme pair/,
    );
  }
});

const { values, reduced } = readTokens(
  readFileSync("apps/web/src/design-system/tokens.css", "utf8"),
);

test("every motion duration resolves to zero under reduced motion", () => {
  const durations = [...values.keys()].filter((name) =>
    name.startsWith("--sys-motion-"),
  );
  assert.ok(durations.includes("--sys-motion-panel"));
  assert.ok(durations.includes("--sys-motion-selection"));
  for (const name of durations) assert.equal(reduced.get(name), "0ms", name);
});
test("native recovery uses paired surfaces, dp shapes and sp text without WebView", () => {
  const tokens = new Map(values);
  tokens.set("--sys-color-on-surface", "light-dark(#123456, #abcdef)");
  tokens.set("--sys-color-canvas", "light-dark(#eee, #111)");
  tokens.set("--sys-color-panel", "light-dark(#fff, #123456)");
  tokens.set("--sys-color-primary-container", "light-dark(#def, #234)");
  tokens.set("--sys-color-on-primary-container", "light-dark(#012, #abc)");
  tokens.set("--sys-space-4", "28px");
  tokens.set("--sys-space-1", "6px");
  tokens.set("--sys-shape-sm", "10px");
  tokens.set("--sys-shape-xl", "32px");
  tokens.set("--sys-size-title-large", "1.5rem");
  tokens.set("--sys-size-body-medium", "1.25rem");
  const base = androidResources(tokens, false);
  const night = androidResources(tokens, true);
  assert.match(base, /sb_on_surface">#123456</);
  assert.match(night, /sb_on_surface">#abcdef</);
  assert.match(base, /sb_canvas">#eeeeee</);
  assert.match(night, /sb_canvas">#111111</);
  assert.match(base, /sb_panel">#ffffff</);
  assert.match(night, /sb_panel">#123456</);
  assert.match(base, /sb_primary_container">#ddeeff</);
  assert.match(night, /sb_on_primary_container">#aabbcc</);
  assert.match(base, /sb_screen_padding">28dp</);
  assert.match(base, /sb_title_description">6dp</);
  assert.match(base, /sb_shape_sm">10dp</);
  assert.match(base, /sb_shape_xl">32dp</);
  assert.match(base, /sb_title_size">24sp</);
  assert.match(base, /sb_body_size">20sp</);
  assert.match(base, /sb_body_line_height">20sp</);
  assert.doesNotMatch(night, /dimen/);
  tokens.set("--type-body", "bold 20px sans-serif");
  assert.throws(() => androidResources(tokens, false), /dimensions/);
  tokens.set("--sys-color-canvas", "var(--sys-space-4)");
  assert.throws(() => androidResources(tokens, true), /color pair/);
});

function luminance(name, mode) {
  let raw = values.get("--sys-color-" + name);
  if (raw.startsWith("light-dark(")) {
    raw = raw.slice(11, -1).split(",")[mode].trim();
  }
  if (raw.startsWith("var(")) raw = values.get(raw.slice(4, -1));
  assert.match(raw, /^#(?:[\da-f]{3}|[\da-f]{6})$/i);
  if (raw.length === 4) raw = raw.replace(/[\da-f]/gi, "$&$&");
  const [r, g, b] = raw
    .slice(1)
    .match(/../g)
    .map((hex) => {
      const channel = parseInt(hex, 16) / 255;
      return channel <= 0.04045
        ? channel / 12.92
        : ((channel + 0.055) / 1.055) ** 2.4;
    });
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
}

test("meet contrast floors for paired text roles, surface labels and control outlines in both schemes", () => {
  const pairs = [
    ["inverse-on-surface", "inverse-surface"],
    ["inverse-primary", "inverse-surface"],
  ];
  for (const role of [
    "primary",
    "secondary",
    "error",
    "success",
    "info",
    "warning",
    "dev",
  ]) {
    if (values.has("--sys-color-on-" + role)) pairs.push(["on-" + role, role]);
    pairs.push(["on-" + role + "-container", role + "-container"]);
  }
  for (const background of [
    "canvas",
    "panel",
    "surface",
    "surface-container-lowest",
    "surface-container-low",
    "surface-container",
    "surface-container-high",
    "surface-container-highest",
  ]) {
    for (const text of [
      "on-surface",
      "on-surface-variant",
      "primary",
      "error",
      "warning",
      "success",
      "outline",
    ])
      pairs.push([text, background]);
  }
  const failures = [];
  for (const [text, background] of pairs)
    for (const mode of [0, 1]) {
      const a = luminance(text, mode),
        b = luminance(background, mode);
      const ratio = (Math.max(a, b) + 0.05) / (Math.min(a, b) + 0.05);
      if (ratio < (text === "outline" ? 3 : 4.5))
        failures.push(
          text +
            " on " +
            background +
            " (" +
            (mode ? "dark" : "light") +
            ") measured " +
            ratio,
        );
    }
  assert.deepEqual(failures, []);
});
