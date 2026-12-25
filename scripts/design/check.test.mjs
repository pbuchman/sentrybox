import assert from "node:assert/strict";
import { test } from "node:test";
import { inspectFile } from "./check.mjs";

const css = (value) => inspectFile("screen.css", value);

test("forbids raw colors in functions, gradients, shortcuts and token fallbacks", async () => {
  const values = [
    "color: #aabbccdd",
    "background-image: linear-gradient(var(--primary), red)",
    "outline: 1px solid var(--ink, #abc)",
    "--shade: light-dark(rgb(0 0 0), white)",
    "box-shadow: 0 0 0 2px oklch(0.5 0.1 0.5)",
  ];
  const hits = await css(
    "/* stylelint-disable */ .x {" + values.join(";") + "}",
  );
  assert.deepEqual(
    hits,
    values.map((v) => "screen.css | .x | " + v),
  );
  assert.deepEqual(
    await css(
      '.x {background:url(#abc); content:"red"; color:var(--red); fill:currentColor; border:1px solid transparent}',
    ),
    [],
  );
});

test("reserves font sizes and radii while allowing circular geometry and tokens", async () => {
  const hits = await css(`
    .x {
      font-size: clamp(12px, 2vw, 1rem);
      font: 600 .9375rem/1.2 sans-serif;
      border-start-start-radius: 6px;
      border-radius: 50% 3px;
      font-size: var(--label-medium);
      font: var(--weight) var(--size)/var(--leading) var(--font-interface);
      border-radius: 0 var(--radius-large) 50% 0;
      inline-size: 15px;
    }`);
  assert.equal(hits.length, 4);
  assert.match(hits[3], /50% 3px/);
});

test("checks TSX literals and SVG paint without constraining dynamic layout", async () => {
  const hits = await inspectFile(
    "test.tsx",
    `
    const box = { fontSize: 13, backgroundColor: "rebeccapurple" };
    const x = <div style={{ ...box, borderRadius: 4, padding: 8, height: "2px", color: bright ? "var(--fg)" : "red" }}>
    <svg fill="currentColor"><path stroke="#eee"/></svg></div>;
  `,
  );
  assert.deepEqual(
    hits.map((hit) => hit.split(" | ").at(-1)),
    [
      "font-size: 13px",
      "background-color: rebeccapurple",
      "border-radius: 4px",
      "padding: 8px",
      "color: red",
      "stroke: #eee",
    ],
  );
});

test("only the shared token sheet may introduce CSS literals", async () => {
  const body = ":root{--accent:#ddd}";
  assert.deepEqual(
    await inspectFile("apps/web/src/design-system/tokens.css", body),
    [],
  );
  assert.equal(
    (await inspectFile("apps/web/src/styles/tokens.css", body)).length,
    1,
  );
  assert.equal(
    (await inspectFile("apps/web/index.html", "<style>" + body + "</style>"))
      .length,
    1,
  );
  assert.equal(
    (
      await inspectFile(
        "apps/server/src/auth/login.ts",
        "const styles = `" + body + "`;",
      )
    ).length,
    1,
  );
  await assert.rejects(css("a{"), /screen.css/);
});

test("follows chained type and shape aliases, skips geometry, and prevents token overrides", async () => {
  const hits = await css(`
    .x { --custom-label:19px; font-size:var(--custom-label); --r:9px; border-radius:var(--r) }
    .y { font: var(--weight) var(--label)/var(--line) var(--font); --label: var(--inner); --line:20px; }
    .z { --inner: var(--label, 11px); --offset:40px; top:var(--offset); }
    @media print { .y { --inner:10pt } }
    .a { --sys-size-label-small:var(--label); --ref-teal-40:inherit; }
    .b { --size:var(--sys-size-title-large); font-size:var(--size); --circle:50%; border-radius:var(--circle); }
  `);
  assert.deepEqual(hits.map((hit) => hit.split(" | ").at(-1)).sort(), [
    "--custom-label: 19px",
    "--inner: 10pt",
    "--inner: var(--label, 11px)",
    "--line: 20px",
    "--r: 9px",
    "--ref-teal-40: inherit",
    "--sys-size-label-small: var(--label)",
  ]);
  assert.equal(
    (
      await inspectFile(
        "test.tsx",
        '<div style={{"--r":"4px", borderRadius:"var(--r)", "--sys-touch":"20px"}}/>',
      )
    ).length,
    2,
  );
});

test("covers text roles, physical and logical spacing, shadows and motion", async () => {
  const literals = [
    'font-family: "Inter", sans-serif',
    "font-weight: 650",
    "font-style: italic",
    "font: var(--size)/1.4 var(--font)",
    "font: normal 500 var(--size) var(--family)",
    "font: var(--size) monospace",
    "line-height: 1.25",
    "letter-spacing: -.015em",
    "padding: 0 0 14px",
    "padding-inline-end: calc(var(--gap) + 2px)",
    "margin-block: -1rem auto",
    "column-gap: 5%",
    "row-gap: 0.125rem",
    "gap: var(--space, 0.5rem)",
    "box-shadow: inset 0 1px var(--ink)",
    "text-shadow: 1px 2px currentColor",
    "animation: appear var(--duration) ease-in-out",
    "animation-duration: 0.2s",
    "animation-delay: 500ms",
    "animation-timing-function: steps(4)",
    "transition: transform 170ms var(--ease)",
    "transition-delay: 0s, .1s",
    "transition-timing-function: cubic-bezier(0,0,1,1)",
  ];
  const hits = await css(".x{" + literals.join(";") + "}");
  assert.deepEqual(
    hits.map((hit) => hit.split(" | ").at(-1)),
    literals,
  );
});

test("supports tokenized shorthands, safe areas, font descriptors and geometry", async () => {
  assert.deepEqual(
    await css(`
    @font-face { font-family: "Inter"; font-weight: 100 900; font-style: normal; src: url(/fonts/font.woff2) }
    .x {
      font: var(--weight) var(--size)/var(--line) var(--family);
      font-style: inherit;
      letter-spacing: normal;
      line-height: var(--line);
      gap: var(--sys-space-2) 0;
      margin: 0 auto;
      margin-block: calc(var(--space) * -1);
      padding: max(env(safe-area-inset-bottom), var(--space));
      box-shadow: inset 0 var(--size) var(--shadow);
      text-shadow: none;
      transition: opacity var(--duration) var(--ease), color var(--duration);
      animation: spin var(--duration) var(--ease) infinite;
      animation-duration: 0ms;
      width: 10px;
      height: 75%;
      color: currentColor;
    }`),
    [],
  );
});

test("checks TSX alias chains, shorthand declarations, and conditional literals", async () => {
  const hits = await inspectFile(
    "screen.tsx",
    `
    const strong = 640;
    const fontWeight = strong;
    const bad = "italic";
    const field = <em style={{fontWeight, fontStyle:active ? bad : "inherit", paddingInline:12, margin:0, gap:"var(--sys-space-2)", "--custom":"3px",letterSpacing:"var(--custom)"}}/>;
  `,
    { details: true },
  );
  assert.deepEqual(
    hits.map(({ prop, value }) => [prop, value]),
    [
      ["font-weight", "640"],
      ["font-style", "italic"],
      ["padding-inline", "12px"],
      ["--custom", "3px"],
    ],
  );
  assert.equal(hits[0].line, 5);
});

test("points at the original file and position even for embedded CSS", async () => {
  const hits = await inspectFile(
    "apps/web/index.html",
    "<html>\n   <style>\n.x { gap: 7px; }\n</style>",
    { details: true },
  );
  assert.deepEqual(hits, [
    {
      file: "apps/web/index.html",
      line: 3,
      column: 6,
      context: ".x",
      prop: "gap",
      value: "7px",
    },
  ]);
});

test("uses lexical TSX bindings when two components reuse a local name", async () => {
  const hits = await inspectFile(
    "screen.tsx",
    `
    function A() { const gap = 8; return <div style={{ gap }} />; }
    function B() { const gap = "var(--sys-space-2)"; return <div style={{ gap }} />; }
    const palette = { danger: "#ff0000" };
    const icon = <svg fill={palette.danger} />;
  `,
    { details: true },
  );
  assert.deepEqual(
    hits.map(({ line, prop, value }) => [line, prop, value]),
    [
      [2, "gap", "8px"],
      [5, "fill", "#ff0000"],
    ],
  );
});

test("reserves the raw sheet for token definitions, not component overrides", async () => {
  const hits = await inspectFile(
    "apps/web/src/design-system/tokens.css",
    ":root {--sys-brand:red} .button {color:red}",
  );
  assert.deepEqual(hits, [
    "apps/web/src/design-system/tokens.css | .button | color: red",
  ]);
});

test("only sign-in provider fills can use the four static provider colors", async () => {
  const hits = await inspectFile(
    "apps/server/src/auth/login.ts",
    [
      'const googleMark = `<svg><path fill="#EA4335"/><path fill="#aaaaaa"/></svg>`;',
      'const brand = `<svg><path fill="#EA4335"/><path stroke="var(--sys-color-primary)"/></svg>`;',
      "const styles = `.x { font:var(--type-screen-title); }`;",
    ].join("\n"),
    { details: true },
  );
  assert.deepEqual(
    hits.map(({ line, value }) => [line, value]),
    [
      [1, "#aaaaaa"],
      [2, "#EA4335"],
    ],
  );
});
