import assert from "node:assert/strict";
import { mkdtemp, mkdir, readFile, rm, writeFile } from "node:fs/promises";
import { createRequire } from "node:module";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import test from "node:test";

import {
  findDocumentationFiles,
  validateDocumentation,
} from "./verify-documentation.mjs";

async function withRepository(files, check) {
  const root = await mkdtemp(join(tmpdir(), "sentrybox-documentation-"));
  try {
    await Promise.all(
      Object.entries(files).map(async ([path, content]) => {
        const destination = join(root, path);
        await mkdir(dirname(destination), { recursive: true });
        await writeFile(destination, content, "utf8");
      }),
    );
    await check(root);
  } finally {
    await rm(root, { force: true, recursive: true });
  }
}

test("accepts a valid relative Markdown link", async () => {
  await withRepository(
    {
      "docs/guide.md": "See [setup](./setup.md).\n",
      "docs/setup.md": "# Setup\n",
    },
    async (root) => {
      assert.deepEqual(await validateDocumentation(root, ["docs/guide.md"]), []);
    },
  );
});

test("reports a missing local Markdown link with its source file", async () => {
  await withRepository(
    { "docs/guide.md": "See [setup](./missing.md).\n" },
    async (root) => {
      assert.deepEqual(await validateDocumentation(root, ["docs/guide.md"]), [
        "docs/guide.md: missing local link target: ./missing.md",
      ]);
    },
  );
});

for (const [description, content, label] of [
  ["full", "See [setup][missing-full].\n", "missing-full"],
  ["collapsed", "See [missing collapsed][].\n", "missing collapsed"],
  ["shortcut", "See [missing shortcut].\n", "missing shortcut"],
]) {
  test(`reports an undefined ${description} reference-style Markdown link`, async () => {
    await withRepository({ "docs/guide.md": content }, async (root) => {
      assert.deepEqual(await validateDocumentation(root, ["docs/guide.md"]), [
        `docs/guide.md: undefined Markdown reference: ${label}`,
      ]);
    });
  });
}

test("reports missing inline and reference-style local Markdown images", async () => {
  await withRepository(
    {
      "docs/guide.md": [
        "![inline diagram](./missing-inline.png)",
        "![reference diagram][architecture]",
        "",
        "[architecture]: ./missing-reference.png",
      ].join("\n"),
    },
    async (root) => {
      assert.deepEqual(await validateDocumentation(root, ["docs/guide.md"]), [
        "docs/guide.md: missing local link target: ./missing-inline.png",
        "docs/guide.md: missing local link target: ./missing-reference.png",
      ]);
    },
  );
});

for (const [description, content] of [
  ["full", "See [setup][install].\n\n[install]: ./missing.md\n"],
  ["collapsed", "See [setup][].\n\n[setup]: ./missing.md\n"],
  ["shortcut", "See [setup].\n\n[setup]: ./missing.md\n"],
]) {
  test(`reports a missing ${description} reference-style Markdown link`, async () => {
    await withRepository({ "docs/guide.md": content }, async (root) => {
      assert.deepEqual(await validateDocumentation(root, ["docs/guide.md"]), [
        "docs/guide.md: missing local link target: ./missing.md",
      ]);
    });
  });
}

test("accepts syntactically valid fenced bash and sh blocks", async () => {
  await withRepository(
    {
      "docs/commands.md": [
        "```bash",
        "printf '%s\\n' hello",
        "```",
        "",
        "```sh",
        "if true; then echo ready; fi",
        "```",
        "",
        "  ```bash",
        "  printf '%s\\n' indented",
        "  ```",
        "",
        "~~~sh",
        "printf '%s\\n' tilde",
        "~~~",
        "",
        "````bash",
        "printf '%s\\n' longer",
        "````",
      ].join("\n"),
    },
    async (root) => {
      assert.deepEqual(
        await validateDocumentation(root, ["docs/commands.md"]),
        [],
      );
    },
  );
});

test("reports invalid fenced bash syntax with its source file", async () => {
  await withRepository(
    {
      "docs/commands.md": ["```bash", "if true; then", "```"].join("\n"),
    },
    async (root) => {
      assert.deepEqual(
        await validateDocumentation(root, ["docs/commands.md"]),
        ["docs/commands.md: invalid bash syntax"],
      );
    },
  );
});

for (const [description, source] of [
  [
    "an indented",
    ["  ```bash", "  if true; then", "  ```"].join("\n"),
  ],
  ["a tilde", ["~~~sh", "if true; then", "~~~"].join("\n")],
  ["a longer", ["````bash", "if true; then", "````"].join("\n")],
]) {
  test(`reports invalid syntax in ${description} shell fence`, async () => {
    await withRepository(
      { "docs/commands.md": source },
      async (root) => {
        assert.deepEqual(
          await validateDocumentation(root, ["docs/commands.md"]),
          ["docs/commands.md: invalid bash syntax"],
        );
      },
    );
  });
}

test("reports an unclosed fenced bash block with its source file", async () => {
  await withRepository(
    {
      "docs/commands.md": ["```bash", "if true; then"].join("\n"),
    },
    async (root) => {
      assert.deepEqual(
        await validateDocumentation(root, ["docs/commands.md"]),
        ["docs/commands.md: unclosed bash fence"],
      );
    },
  );
});

test("reports an unclosed shell fence whose body has valid bash syntax", async () => {
  await withRepository(
    {
      "docs/commands.md": ["```sh", "printf '%s\\n' ready"].join("\n"),
    },
    async (root) => {
      assert.deepEqual(
        await validateDocumentation(root, ["docs/commands.md"]),
        ["docs/commands.md: unclosed bash fence"],
      );
    },
  );
});

test("ignores external links and accepts an existing same-file fragment", async () => {
  await withRepository(
    {
      "docs/links.md": [
        "# Existing section",
        "",
        "[website](https://example.com/missing)",
        "[section](#existing-section)",
      ].join("\n"),
    },
    async (root) => {
      assert.deepEqual(await validateDocumentation(root, ["docs/links.md"]), []);
    },
  );
});

test("reports missing same-file and cross-file fragments", async () => {
  await withRepository(
    {
      "docs/guide.md": [
        "# Guide",
        "",
        "[local](#missing-section)",
        "[setup](./setup.md#missing-step)",
      ].join("\n"),
      "docs/setup.md": "# Existing step\n",
    },
    async (root) => {
      assert.deepEqual(await validateDocumentation(root, ["docs/guide.md"]), [
        "docs/guide.md: missing local link fragment: #missing-section",
        "docs/guide.md: missing local link fragment: ./setup.md#missing-step",
      ]);
    },
  );
});

test("accepts cross-file fragments with common GitHub heading slugs", async () => {
  await withRepository(
    {
      "docs/guide.md":
        "See [SDK support](./reference.md#sdk--dsn-whats-supported).\n",
      "docs/reference.md": "## SDK & DSN: What's supported?\n",
    },
    async (root) => {
      assert.deepEqual(await validateDocumentation(root, ["docs/guide.md"]), []);
    },
  );
});

test("accepts duplicate GitHub-style heading slug suffixes", async () => {
  await withRepository(
    {
      "docs/guide.md": [
        "# Repeated heading",
        "",
        "## Repeated heading",
        "",
        "[first](#repeated-heading)",
        "[second](#repeated-heading-1)",
      ].join("\n"),
    },
    async (root) => {
      assert.deepEqual(await validateDocumentation(root, ["docs/guide.md"]), []);
    },
  );
});

test("ignores Markdown link syntax in code and HTML comments", async () => {
  await withRepository(
    {
      "docs/guide.md": [
        "`[inline](./missing-inline.md)`",
        "",
        "```text",
        "[fenced](./missing-fenced.md)",
        "```",
        "",
        "<!-- [commented](./missing-comment.md) -->",
        "<!--",
        "[multiline comment](./missing-multiline-comment.md)",
        "-->",
      ].join("\n"),
    },
    async (root) => {
      assert.deepEqual(await validateDocumentation(root, ["docs/guide.md"]), []);
    },
  );
});

test("scans README and all docs, including outbound links from archive", async () => {
  await withRepository(
    {
      "README.md": "# SentryBox\n",
      "docs/current.md": "# Current\n",
      "docs/archive/obsolete.md": [
        "[broken](./missing.md)",
        "[broken anchor](../current.md#missing-section)",
        "",
        "a full Sentry replacement",
        "",
        "```bash",
        "if true; then",
        "```",
      ].join("\n"),
    },
    async (root) => {
      assert.deepEqual(await findDocumentationFiles(root), [
        "README.md",
        "docs/archive/obsolete.md",
        "docs/current.md",
      ]);
      assert.deepEqual(
        await validateDocumentation(root, await findDocumentationFiles(root)),
        [
          "docs/archive/obsolete.md: missing local link target: ./missing.md",
          "docs/archive/obsolete.md: missing local link fragment: ../current.md#missing-section",
        ],
      );
    },
  );
});

for (const [category, claim] of [
  ["drop-in/full Sentry replacement", "a drop-in Sentry replacement"],
  ["fully Sentry-compatible", "fully Sentry-compatible"],
  ["built-in/native MCP", "built-in MCP support"],
  ["same grouping as Sentry", "the same grouping as Sentry"],
  ["guaranteed 30-day history", "guaranteed 30-day history"],
  ["hard 5 GiB total limit", "a 5 GiB total limit"],
]) {
  test(`rejects the ${category} claim`, async () => {
    await withRepository(
      { "docs/claims.md": `${claim}\n` },
      async (root) => {
        assert.deepEqual(
          await validateDocumentation(root, ["docs/claims.md"]),
          [`docs/claims.md: forbidden claim: ${category}`],
        );
      },
    );
  });
}

for (const [category, correctiveLanguage] of [
  [
    "drop-in/full Sentry replacement",
    "SentryBox is not a drop-in Sentry replacement.",
  ],
  ["fully Sentry-compatible", "SentryBox is not fully Sentry-compatible."],
  ["built-in/native MCP", "SentryBox does not include built-in MCP."],
  [
    "same grouping as Sentry",
    "SentryBox does not use the same grouping as Sentry.",
  ],
  [
    "guaranteed 30-day history",
    "SentryBox does not guarantee 30-day history.",
  ],
  ["hard 5 GiB total limit", "SentryBox does not impose a 5 GiB total limit."],
]) {
  test(`permits corrective language about ${category}`, async () => {
    await withRepository(
      { "docs/claims.md": `${correctiveLanguage}\n` },
      async (root) => {
        assert.deepEqual(
          await validateDocumentation(root, ["docs/claims.md"]),
          [],
        );
      },
    );
  });
}

test("rejects an affirmative not only fully Sentry-compatible claim", async () => {
  await withRepository(
    {
      "docs/claims.md":
        "SentryBox is not only fully Sentry-compatible, but also faster.\n",
    },
    async (root) => {
      assert.deepEqual(
        await validateDocumentation(root, ["docs/claims.md"]),
        ["docs/claims.md: forbidden claim: fully Sentry-compatible"],
      );
    },
  );
});

for (const [description, claim, category] of [
  [
    "not just",
    "SentryBox is not just a full Sentry replacement, but a hosted platform too.",
    "drop-in/full Sentry replacement",
  ],
  [
    "not merely",
    "SentryBox is not merely fully Sentry-compatible; it extends Sentry.",
    "fully Sentry-compatible",
  ],
]) {
  test(`rejects an affirmative ${description} Sentry claim`, async () => {
    await withRepository(
      { "docs/claims.md": `${claim}\n` },
      async (root) => {
        assert.deepEqual(
          await validateDocumentation(root, ["docs/claims.md"]),
          [`docs/claims.md: forbidden claim: ${category}`],
        );
      },
    );
  });
}

test("rejects a claim after an unrelated earlier negation", async () => {
  await withRepository(
    {
      "docs/claims.md":
        "It is not trivial to deploy, but fully Sentry-compatible.\n",
    },
    async (root) => {
      assert.deepEqual(
        await validateDocumentation(root, ["docs/claims.md"]),
        ["docs/claims.md: forbidden claim: fully Sentry-compatible"],
      );
    },
  );
});

test("rejects a claim after a broad disputed-status negation", async () => {
  await withRepository(
    {
      "docs/claims.md":
        "It is not disputed that SentryBox is fully Sentry-compatible.\n",
    },
    async (root) => {
      assert.deepEqual(
        await validateDocumentation(root, ["docs/claims.md"]),
        ["docs/claims.md: forbidden claim: fully Sentry-compatible"],
      );
    },
  );
});

test("permits a clause-scoped maintainer-intent replacement disclaimer", async () => {
  await withRepository(
    {
      "docs/claims.md":
        "SentryBox is not intended by its maintainers to be a full Sentry replacement.\n",
    },
    async (root) => {
      assert.deepEqual(
        await validateDocumentation(root, ["docs/claims.md"]),
        [],
      );
    },
  );
});

const repositoryRoot = resolve(import.meta.dirname, "../..");

test("the README identifies the matching occurrence, application frames and query", async () => {
  const text = (await readFile(resolve(repositoryRoot, "README.md"), "utf8")).replace(/\s+/gu, " ");
  for (const value of [
    "intexuraos#41", "whatsapp-service", "intexuraos#45", "checkout-worker",
    "fixture-41-0", "11:56 UTC", "production", "2026.07.30-a",
    "processRequest", "src/workflows/process-request.ts:42:17",
    "handleWebhook", "src/routes/webhook.ts:119:9",
    "Matching logs", "Copy query", '{environment="production",service="whatsapp-service"} |= "req-41-0"',
    "**Release**", "Show issues", "48 of 143", "fixture-41-1", "11:31 UTC", "worker-service", "2026.07.29-b",
    "pnpm dev:web:fixtures",
  ]) {
    assert.ok(text.includes(value), `Missing walkthrough evidence: ${value}`);
  }
  assert.doesNotMatch(text, /View LogQL query/iu);
});

test("the README shows the product mark and labels each capture at its actual viewport", async () => {
  const readme = await readFile(resolve(repositoryRoot, "README.md"), "utf8");
  const images = new Map(
    [...readme.matchAll(/!\[([^\]\n]+)\]\(docs\/images\/([^()]+)\)/gu)]
      .map(([, alt, file]) => [file, alt]),
  );
  const mark = "sentrybox-mark.svg";
  assert.match(images.get(mark) ?? "", /cube/iu);
  const svg = await readFile(resolve(repositoryRoot, "docs/images", mark), "utf8");
  const html = await readFile(resolve(repositoryRoot, "apps/web/index.html"), "utf8");
  const [, favicon] = html.match(/href="data:image\/svg\+xml,([^"]+)"/u);
  const normalize = (xml) => xml.replaceAll("'", '"').replace(/>\s+</gu, "><").trim();
  assert.equal(
    normalize(svg),
    normalize(decodeURIComponent(favicon)).replace("viewBox=", 'width="32" height="32" viewBox='),
  );

  for (const [file, width, height, description] of [
    ["fixture-issues.png", 1440, 900, /#41.*whatsapp-service.*#45.*checkout-worker/iu],
    ["fixture-occurrence.png", 1440, 900, /fixture-41-0.*processRequest.*handleWebhook/u],
    ["fixture-dark.png", 1440, 900, /release.*48 of 143/iu],
    ["fixture-mobile.png", 390, 844, /fixture-41-1.*worker-service/u],
  ]) {
    assert.match(images.get(file) ?? "", description, file);
    const png = await readFile(resolve(repositoryRoot, "docs/images", file));
    assert.equal(png.toString("hex", 0, 8), "89504e470d0a1a0a", file);
    assert.equal(png.toString("ascii", 12, 16), "IHDR", file);
    assert.equal(png.readUInt32BE(16), width, file);
    assert.equal(png.readUInt32BE(20), height, file);
    const caption = readme.split(`(docs/images/${file})`)[1].trimStart().split("\n")[0];
    assert.ok(caption.includes(`${width} × ${height}`), file);
  }
});

// Run with SENTRYBOX_VERIFY_DEMO=1 and pnpm dev:web:fixtures in a second terminal.
// The standard documentation check also runs in CI before browsers are installed.
if (process.env.SENTRYBOX_VERIFY_DEMO === "1") {
  test("repeats the README investigation in the browser fixture", async (t) => {
    const requireWeb = createRequire(resolve(repositoryRoot, "apps/web/package.json"));
    const { chromium, expect } = requireWeb("@playwright/test");
    const browser = await chromium.launch();
    t.after(() => browser.close());

    const origin = "http://127.0.0.1:4173";
    const page = await browser.newPage({
      viewport: { width: 1440, height: 900 },
      serviceWorkers: "block",
    });
    const unexpected = [];
    await page.route("**/*", (route) => {
      const request = route.request();
      const url = new URL(request.url());
      if (url.origin !== origin || url.pathname.startsWith("/api/") || request.method() !== "GET") {
        unexpected.push(url.pathname);
        return route.abort();
      }
      return route.continue();
    });
    const button = (name) => page.getByRole("button", { name, exact: true });
    const issue = (id, service) =>
      page.getByRole("link", {
        name: `intexuraos#${id} · ${service} · TypeError: Cannot read properties of undefined`,
        exact: true,
      });
    const selected = page.getByRole("group", { name: "Selected occurrence metadata" });
    await page.goto(origin);
    await expect(page.getByText(/Demo · Synthetic data/u)).toBeVisible();
    await page.getByRole("main").getByRole("button", { name: "IntexuraOS" }).click();
    await expect(issue(45, "checkout-worker")).toBeVisible();
    await expect(page.getByRole("cell", { name: "21 retained events", exact: true })).toBeVisible();
    await expect(page.getByRole("cell", { name: "143 retained events", exact: true })).toBeVisible();
    await issue(41, "whatsapp-service").click();
    await expect(selected).toBeVisible();
    await expect(selected).toContainText(/fixture-41-0.*11:56:00 UTC.*whatsapp-service.*production.*2026\.07\.30-a/su);

    const frames = page.getByRole("list", { name: "Application stack frames" }).getByRole("listitem");
    await expect(frames).toHaveCount(2);
    await expect(frames.nth(0)).toBeInViewport();
    await expect(frames.nth(1)).toBeInViewport();
    await expect(frames.nth(0)).toContainText(/processRequest.*src\/workflows\/\s*process-request\.ts:42:17/su);
    await expect(frames.nth(1)).toContainText(/handleWebhook.*src\/routes\/\s*webhook\.ts:119:9/su);
    const logs = page.getByRole("region", { name: "Matching logs" });
    await expect(logs.getByRole("button", { name: "Copy query" })).toBeVisible();
    await expect(logs.locator("code")).toBeVisible();
    await expect(logs.locator("code")).toHaveText('{environment="production",service="whatsapp-service"} |= "req-41-0"');

    await button("Issues").click();
    await button("Filters").click();
    await page.getByRole("group", { name: "Release" }).getByRole("checkbox", { name: /^2026\.07\.29-b /u }).check();
    await button("Show issues").click();
    await issue(41, "worker-service").click();
    await expect(page.getByText("48 of 143 retained events match")).toBeVisible();
    await expect(selected).toContainText(/fixture-41-1.*11:31:00 UTC.*worker-service.*production.*2026\.07\.29-b/su);
    await button("All events").click();
    await button("Latest").click();
    await expect(selected).toContainText("fixture-41-0");
    await expect(page.getByText("Outside the current filters")).toBeVisible();
    await button("Return to matches").click();
    await expect(selected).toContainText("fixture-41-1");
    await page.setViewportSize({ width: 390, height: 844 });
    await button("Jump to stack").click();
    await expect(selected).toBeInViewport();
    await expect(frames.nth(1)).toBeInViewport({ ratio: 1 });
    assert.deepEqual(unexpected, []);
  });
}

test("the matrix distinguishes the default HTTPS trial, the controlled emitter, and fixture evidence", async () => {
  const compatibility = await readFile(resolve(repositoryRoot, "docs/reference/sentry-compatibility.md"), "utf8");
  const supported = compatibility.split("\n").find((line) => line.startsWith("| SDK and DSN") && line.includes("**Supported**"));
  assert.ok(supported);
  assert.match(supported, /default HTTPS transport/u);
  assert.match(supported, /default browser transport/u);
  assert.match(supported, /denied-origin/u);
  assert.match(compatibility, /custom transport/u);
  assert.match(compatibility, /captured browser Envelope/u);
  const readme = await readFile(resolve(repositoryRoot, "README.md"), "utf8");
  assert.match(readme, /default transports of\s+`@sentry\/node@8\.55\.0`/u);
  assert.match(readme, /`@sentry\/react@8\.55\.0` in\s+Chromium/u);
  assert.match(readme, /\(docs\/examples\/standalone\/README\.md\)/u);
});

test("defines the exception grouping fallback for unusable exception identity", async () => {
  const specification = await readFile(
    resolve(repositoryRoot, "docs/specification.md"),
    "utf8",
  );

  assert.match(
    specification,
    /exception strategy applies only\s+when the selected exception has a usable string `type` or `value`/iu,
  );
  assert.match(
    specification,
    /stacktrace-only[^.]*generic[^.]*logger[^.]*service[^.]*title[^.]*message/isu,
  );
  assert.match(
    specification,
    /unanchored absolute root remains part of the fingerprint[^.]*different roots remain distinct/isu,
  );
});

test("documents the unindexed optional text query", async () => {
  const specification = await readFile(
    resolve(repositoryRoot, "docs/specification.md"),
    "utf8",
  );

  assert.match(
    specification,
    /optional text query uses `LIKE` matching[^.]*not described as an indexed lookup/isu,
  );
});

test("documents the hardened one-time bootstrap token source", async () => {
  const runbook = await readFile(
    resolve(
      repositoryRoot,
      "docs/examples/intexuraos-home-dev/runbooks/network-exposure.md",
    ),
    "utf8",
  );

  assert.match(
    runbook,
    /`\/var\/lib\/sentrybox-deploy\/bootstrap-github-token`/u,
  );
  assert.doesNotMatch(
    runbook,
    /\/home\/pbuchman\/services\/sentrybox\/deploy\/github-bootstrap-token/u,
  );
  assert.match(runbook, /atomically[^.]*root-owned[^.]*mode-`0600`/isu);
  assert.match(runbook, /parent directory chain[^.]*root-owned/isu);
  assert.match(runbook, /removed only after[^.]*successful deployment/isu);
  assert.match(runbook, /Revoke[^.]*immediately/isu);
  assert.match(runbook, /not a scheduled rotation credential/isu);
  assert.doesNotMatch(runbook, /systemd credential/iu);
});

test("the matrix names the exact MCP, Node SDK and captured React fixture versions", async () => {
  const fromRepository = (file) => readFile(resolve(repositoryRoot, file), "utf8");
  const matrix = await fromRepository("docs/reference/sentry-compatibility.md");
  const root = JSON.parse(await fromRepository("package.json"));
  const server = JSON.parse(await fromRepository("apps/server/package.json"));
  const web = JSON.parse(await fromRepository("apps/web/package.json"));
  const fixture = await fromRepository("packages/protocol/test/fixtures/browser-event.envelope");
  const fixtureSdk = JSON.parse(fixture.split("\n", 1)[0]).sdk;

  const documentedVersions = (name) =>
    [...new Set([...matrix.matchAll(/`(@sentry\/[a-z-]+)@([0-9.]+)`/gu)]
      .filter(([, packageName]) => packageName === name)
      .map(([, , version]) => version))].sort();

  assert.deepEqual(documentedVersions("@sentry/mcp-server"), [server.devDependencies["@sentry/mcp-server"]]);
  assert.deepEqual(documentedVersions("@sentry/node"), [
    root.devDependencies["@sentry/node"],
    root.devDependencies["sentry-node-v8"].split("@").at(-1),
  ].sort());
  assert.equal(fixtureSdk.name, "sentry.javascript.react");
  assert.equal(web.devDependencies["@sentry/react"], fixtureSdk.version);
  assert.deepEqual(documentedVersions("@sentry/react"), [web.devDependencies["@sentry/react"]]);
});
