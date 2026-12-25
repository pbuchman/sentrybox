import assert from "node:assert/strict";
import { test } from "node:test";
import { inspectFile, excess } from "./check.mjs";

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
      font: 600 var(--size)/16px sans-serif;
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

test("new declarations cannot reuse removed exceptions or increase their count", async () => {
  const baseline = await css(".a {color: red} .b {color: red}");
  const current = await css(
    ".a {color:red;color:red} @media screen{.b {color:red}}",
  );
  assert.deepEqual(excess(current, baseline), [
    baseline[0],
    "screen.css | @media screen | .b | color: red",
  ]);
  assert.deepEqual(excess(baseline, current), [baseline[1]]);
});

test("follows chained type and shape aliases, skips geometry, and prevents token overrides", async () => {
  const hits = await css(`
    .x { --custom-label:19px; font-size:var(--custom-label); --r:9px; border-radius:var(--r) }
    .y { font: 500 var(--label)/var(--line) sans-serif; --label: var(--inner); --line:20px; }
    .z { --inner: var(--label, 11px); --offset:40px; margin:var(--offset); }
    @media print { .y { --inner:10pt } }
    .a { --sys-size-label-small:var(--label); --ref-teal-40:inherit; }
    .b { --size:var(--sys-size-title-large); font-size:var(--size); --circle:50%; border-radius:var(--circle); }
  `);
  assert.deepEqual(hits.map((hit) => hit.split(" | ").at(-1)).sort(), [
    "--custom-label: 19px",
    "--inner: 10pt",
    "--inner: var(--label, 11px)",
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
