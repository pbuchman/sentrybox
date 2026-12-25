import console from "node:console";
import process from "node:process";
import { execFileSync } from "node:child_process";
import { readFileSync, lstatSync } from "node:fs";
import { dirname, join } from "node:path";
import { pathToFileURL } from "node:url";
import { isDeepStrictEqual, parseArgs } from "node:util";

const index = "docs/README.md";
const skill = "skills/sentrybox-events/SKILL.md";
const compatibility = "docs/reference/sentry-compatibility.md";
const chapters = [
  "product",
  "design-system",
  "design-audit",
  "architecture",
  "specification",
  "decisions",
  "development",
  "testing",
  "operations",
  "android",
  "history",
].map((name) => `docs/${name}.md`);
const designGuides = [
  "components",
  "patterns",
  "templates",
  "screens",
  "tokens",
  "workflow",
].map((name) => "docs/design-system/" + name + ".md");
const navigation = [
  ...designGuides,
  "scripts/ui/README.md",
  "skills/adopt-material-3/SKILL.md",
  ...chapters,
  compatibility,
  skill,
  "docs/examples/standalone/README.md",
  "docs/examples/intexuraos-home-dev/README.md",
];
export const required = [
  "README.md",
  "AGENTS.md",
  "SECURITY.md",
  "CONTRIBUTING.md",
  index,
  ...navigation,
];

function git(...args) {
  return execFileSync("git", args, {
    encoding: "utf8",
    maxBuffer: 16 * 1024 * 1024,
    stdio: ["ignore", "pipe", "pipe"],
  });
}

// Limit links to tracked targets. Development drafts and generated files
// outside the index cannot make a broken link pass.
function trackedFiles() {
  const files = new Set();
  for (const file of git("ls-files", "-z").split("\0").filter(Boolean)) {
    if (lstatSync(file, { throwIfNoEntry: false })?.isFile()) {
      files.add(file);
      for (let dir = dirname(file); !files.has(dir); dir = dirname(dir))
        files.add(dir);
    }
  }
  return files;
}

function prose(text) {
  let fence;
  return text
    .replace(/\r\n/g, "\n")
    .split("\n")
    .map((line) => {
      const open = /^ {0,3}(`{3,}|~{3,})(.*)$/.exec(line);
      if (!fence && !open) return line;
      if (!fence) fence = open[1];
      else if (open && open[1].startsWith(fence) && !open[2].trim())
        fence = undefined;
      return "";
    })
    .join("\n")
    .replace(/<!--[\s\S]*?(?:-->|$)/g, "");
}

// Match the repository's inline links, images, reference definitions and HTML links.
// Backticks inside labels must leave the surrounding Markdown link intact.
function links(text, errors, file) {
  const source = text.replace(/(?<!\\)(`+)(.+?)\1/g, "code");
  const targets = [];
  const definitions = new Map();
  const key = (s) => s.trim().replace(/\s+/g, " ").toLowerCase();
  let remaining = source.replace(
    /^ {0,3}\[([^\]\n]+)\]:\s*(?:<([^>\n]+)>|(\S+)).*$/gm,
    (_, label, wrapped, plain) => {
      definitions.set(key(label), wrapped ?? plain);
      return "";
    },
  );
  // A linked image has two destinations. Strip the inner image first.
  for (let pass = 0; pass < 2; pass++) {
    remaining = remaining.replace(
      /(?<!\\)\[[^[\]\n]*(?:\n(?![ \t]*\n)[^[\]\n]*)*\]\(\s*(?:<([^>\n]+)>|((?:[^\s()]|\([^\s()]*\))+))(?:\s+[^)]*)?\)/g,
      (_, wrapped, plain) => {
        targets.push(wrapped ?? plain);
        return "label";
      },
    );
  }
  for (const [, label, ref] of remaining.matchAll(
    /(?<!\\)\[([^[\]\n]+(?:\n(?![ \t]*\n)[^[\]\n]*)*)\](?:\[([^\]\n]*)\])?/g,
  )) {
    const target = definitions.get(key(ref || label));
    if (target) targets.push(target);
    else if (ref !== undefined)
      errors.push(file + ": undefined reference " + ref);
  }
  for (const [, target] of source.matchAll(
    /<(?:a|img)\b[^>]*?\s(?:href|src)\s*=\s*["']([^"']+)["']/gi,
  ))
    targets.push(target);
  return targets;
}

function anchors(text) {
  const ids = new Set();
  for (const [, id] of text.matchAll(
    /<a\b[^>]*?\s(?:name|id)=["']([^"']+)["']/gi,
  ))
    ids.add(id);
  for (const [, heading] of text.matchAll(/^ {0,3}#{1,6}\s+(.+?)\s*#*\s*$/gm)) {
    const base = heading
      .replace(/!?\[([^\]]*)\]\([^)]*\)/g, "$1")
      .replace(/<[^>]*>/g, "")
      .replace(/&(?:amp|lt|gt|quot|apos);/gi, "")
      .replace(/(?<!\w)(__|_)(.+?)\1(?!\w)/g, "$2")
      .toLowerCase()
      .trim()
      .replace(/[^\p{L}\p{M}\p{N}\p{Pc}\s-]/gu, "")
      .replace(/\s/g, "-");
    let slug = base;
    for (let n = 1; ids.has(slug); n++) slug = base + "-" + n;
    ids.add(slug);
  }
  return ids;
}

export function structure(files, read) {
  const errors = [];
  const docs = new Map();
  const mapped = new Set();
  for (const file of files) {
    if (!/\.md$/i.test(file)) continue;
    const text = prose(read(file));
    docs.set(file, { text, anchors: anchors(text) });
  }
  for (const file of required)
    if (!docs.get(file)?.text.trim())
      errors.push("Missing or empty tracked document " + file);
  for (const [file, { text }] of docs) {
    for (let target of links(text, errors, file)) {
      target = target.replace(
        /^https:\/\/github\.com\/pbuchman\/sentrybox\/(?:blob|tree)\/(?:main|HEAD)\//,
        "/",
      );
      if (/^(?:[a-z][a-z0-9+.-]*:|\/\/)/i.test(target)) continue;
      const [path, id] = target.split("#");
      const local = decodeURIComponent(path.split("?")[0]).replace(/\/+$/, "");
      const dest = local.startsWith("/")
        ? join(".", local.slice(1))
        : local
          ? join(dirname(file), local)
          : file;
      if (!files.has(dest))
        errors.push(file + ": missing tracked target " + target);
      else if (
        id &&
        docs.has(dest) &&
        !docs.get(dest).anchors.has(decodeURIComponent(id))
      )
        errors.push(file + ": missing heading " + target);
      if (file === index) mapped.add(dest);
    }
  }
  for (const chapter of navigation)
    if (!mapped.has(chapter)) errors.push(index + ": add a link to " + chapter);
  return errors;
}

const areas = {
  domain: ["product", "specification", "decisions", "testing"],
  protocol: ["specification", compatibility, "testing"],
  server: ["architecture", "specification", "operations", "testing"],
  web: [
    "product",
    "design-system",
    "docs/design-system/",
    "specification",
    "testing",
  ],
  android: [
    "product",
    "design-system",
    "docs/design-system/",
    "android",
    "testing",
  ],
  dot: ["product", "specification", skill, "testing"],
  operations: ["operations", "docs/examples/", "architecture"],
  tooling: ["development", "testing", "CONTRIBUTING.md"],
  agents: ["development"],
};

function affected(file) {
  if (
    file === "AGENTS.md" ||
    file === "test/skills/test_material_inventory.py" ||
    file.startsWith("skills/adopt-material-3/")
  )
    return ["agents"];
  if (file.startsWith("docs/examples/") && !file.endsWith(".md"))
    return ["operations"];
  if (
    file === skill ||
    file.startsWith("docs/") ||
    /^(README|SECURITY|CONTRIBUTING)\.md$/.test(file) ||
    file === ".github/pull_request_template.md"
  )
    return [];
  if (/^(skills\/|test\/skills\/)/.test(file)) return ["dot"];
  const group = file.match(
    /^(?:packages\/(domain|protocol)|apps\/(web|server))\//,
  );
  let area = group?.[1] ?? group?.[2] ?? "tooling";
  if (
    /^(?:apps\/mobile\/|apps\/web\/src\/mobile\/|apps\/web\/test\/mobile-ux\/|scripts\/updates\/)/.test(
      file,
    )
  )
    area = "android";
  if (/^(?:deploy\/|scripts\/admin\/|Dockerfile$)/.test(file))
    area = "operations";
  const affectedAreas =
    /^apps\/web\/(?:src|test)\/(?:design-system|screens)\//.test(file)
      ? ["web", "android"]
      : [area];
  if (/(?:^|[/_])dot(?:mail|Routes|[-_.])/i.test(file))
    affectedAreas.push("dot");
  return affectedAreas;
}

// Filter boilerplate only. Reviewers assess whether the remaining detail
// explains the effect of this particular change.
const boilerplate = new Set(
  `the are there will for this only our any all has is it required needed
   necessary no not does because therefore none update updates updated current
   doc docs documentation change changes impact affect affects unchanged
   behavior existing modified remain remains still accurately reflect reflects
   implementation valid correct applicable up-to-date nothing document here
   absolutely to new and with was were been have be as in of on an by that`.split(
    /\s+/,
  ),
);

function explanations(body) {
  const section =
    prose(body)
      .split(/^## Documentation impact[ \t]*$/m)[1]
      ?.split(/^#{1,2}\s/m)[0] ?? "";
  const covered = new Set();
  for (const [, area, reason] of section
    .replace(/\n[ \t]+(?=\S)/g, " ")
    .matchAll(/^[-*] `([a-z]+)` — `unchanged` — (.+)$/gm)) {
    const text = reason.trim();
    if (/^(?:todo|tbd|placeholder|n\/a|not applicable)\b/i.test(text)) continue;
    const detail = text.toLowerCase().match(/[a-z][a-z-]+/g) ?? [];
    const specific = detail.filter((word) => !boilerplate.has(word));
    if (new Set(specific).size >= 3) covered.add(area);
  }
  return covered;
}

export function impact(changed, body) {
  const errors = [];
  const justifications = explanations(body);
  const updated = changed.filter((c) => c.status !== "D").map((c) => c.file);
  const needed = new Set(changed.flatMap((c) => affected(c.file)));
  for (const area of needed) {
    const paths = areas[area].map((name) =>
      name.includes(".") || name.includes("/") ? name : "docs/" + name + ".md",
    );
    if (
      paths.some((path) =>
        updated.some((file) =>
          path.endsWith("/")
            ? file.startsWith(path) && file.endsWith(".md")
            : file === path,
        ),
      )
    )
      continue;
    if (!justifications.has(area))
      errors.push(
        area +
          ": update one of " +
          paths.join(", ") +
          " or add a concrete explanation under ## Documentation impact (see docs/development.md)",
      );
  }
  return errors;
}

// This exception covers documentation only. The merge policy separately
// verifies signatures, versions, reviews and the tested revision.
export function dependencyOnly(pr, changed, readPair) {
  const repo = "pbuchman/sentrybox";
  if (
    pr?.user?.id !== 49699333 ||
    pr.user.login !== "dependabot[bot]" ||
    pr.user.type !== "Bot" ||
    pr.head.repo?.full_name !== repo ||
    pr.base.repo?.full_name !== repo ||
    pr.base.ref !== "main"
  )
    return false;
  const [prefix, ecosystem] = pr.head.ref.split("/");
  if (prefix !== "dependabot") return false;
  return changed.every(({ file, status }) => {
    if (status !== "M") return false;
    if (ecosystem === "npm_and_yarn") {
      if (file === "pnpm-lock.yaml") return true;
      if (!/^(?:(?:apps|packages)\/[\w-]+\/)?package\.json$/.test(file))
        return false;
      const [old, next] = readPair(file).map((source) => {
        const json = JSON.parse(source);
        for (const key of [
          "dependencies",
          "devDependencies",
          "peerDependencies",
          "optionalDependencies",
        ])
          delete json[key];
        return json;
      });
      return isDeepStrictEqual(old, next);
    }
    const docker = ecosystem === "docker" && file === "Dockerfile";
    const actions =
      ecosystem === "github_actions" &&
      /^\.github\/workflows\/[\w.-]+\.ya?ml$/.test(file);
    if (!docker && !actions) return false;
    const [old, next] = readPair(file).map((source) =>
      docker
        ? source.replace(
            /^ARG NODE_IMAGE=node:[\w.-]+@sha256:[a-f0-9]{64}$/gm,
            "ARG NODE_IMAGE",
          )
        : source.replace(
            /^(\s*(?:-\s*)?uses:\s*[\w./-]+@)[\w.-]+(?:[ \t]*#.*)?$/gm,
            "$1",
          ),
    );
    return old === next;
  });
}

function compare(base, head, body, pr) {
  const ancestor = git("merge-base", "--", base, head).trim();
  const fields = git(
    "diff",
    "--name-status",
    "--no-renames",
    "-z",
    ancestor,
    head,
    "--",
  ).split("\0");
  const changed = [];
  for (let i = 0; i < fields.length - 1; i += 2)
    changed.push({ status: fields[i], file: fields[i + 1] });
  const readPair = (file) =>
    [ancestor, head].map((sha) => git("show", sha + ":" + file));
  return dependencyOnly(pr, changed, readPair) ? [] : impact(changed, body);
}

function main() {
  const { values } = parseArgs({
    options: {
      base: { type: "string" },
      "pr-body-file": { type: "string" },
      event: { type: "string" },
    },
  });
  const read = (file) => readFileSync(file, "utf8");
  const errors = structure(trackedFiles(), read);
  if (values.event !== undefined) {
    const pr = JSON.parse(read(values.event)).pull_request;
    const validSha = (sha) =>
      typeof sha === "string" && /^[a-f0-9]{40}$/.test(sha);
    if (
      !validSha(pr?.base?.sha) ||
      !validSha(pr?.head?.sha) ||
      !(typeof pr.body === "string" || pr.body === null)
    )
      throw Error("Invalid pull request event");
    errors.push(...compare(pr.base.sha, pr.head.sha, pr.body ?? "", pr));
  } else if (values.base !== undefined) {
    const body = values["pr-body-file"];
    errors.push(
      ...compare(values.base, "HEAD", body === undefined ? "" : read(body)),
    );
  } else if (values["pr-body-file"] !== undefined)
    throw Error("--pr-body-file requires --base");
  if (errors.length) {
    for (const error of errors)
      console.error("Documentation error: " + JSON.stringify(error));
    process.exitCode = 1;
  } else console.log("Documentation checks passed.");
}

if (import.meta.url === pathToFileURL(process.argv[1]).href) {
  try {
    main();
  } catch (error) {
    console.error(
      "Documentation check failed. Verify the input and Git history.",
      JSON.stringify(error.message.split("\n")[0]),
    );
    process.exitCode = 1;
  }
}
