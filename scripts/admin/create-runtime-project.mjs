import { randomUUID } from "node:crypto";
import { constants } from "node:fs";
import { lstat, open, realpath, link, unlink } from "node:fs/promises";
import { dirname, join, resolve } from "node:path";
import { parseArgs } from "node:util";

const UUID4 =
  /^[a-f0-9]{8}-[a-f0-9]{4}-4[a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}$/u;
const SLUG = /^[a-z][a-z0-9-]{0,62}$/u;
const TOKEN = /^[a-f0-9]{64}\n?$/u;
const MAX_RESPONSE = 8192;
const denied = () =>
  new Error(
    "Project creation was not accepted. Use only the same saved request ID and payload if the result may have committed.",
  );

function keys(value, expected) {
  return (
    value !== null &&
    typeof value === "object" &&
    Object.keys(value).length === expected.length &&
    expected.every((key) => Object.hasOwn(value, key))
  );
}

async function tokenFromFile(path) {
  const descriptor = await open(
    path,
    constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK,
  );
  try {
    const stats = await descriptor.stat();
    if (
      !stats.isFile() ||
      stats.nlink !== 1 ||
      (stats.mode & 0o7777) !== 0o600 ||
      stats.uid !== process.getuid() ||
      stats.size < 64 ||
      stats.size > 65
    )
      throw denied();
    const bounded = Buffer.alloc(66);
    const { bytesRead } = await descriptor.read(bounded, 0, bounded.length, 0);
    const token = bounded.subarray(0, bytesRead).toString("utf8");
    if (stats.size !== bytesRead || !TOKEN.test(token)) throw denied();
    return token.slice(0, 64);
  } finally {
    await descriptor.close();
  }
}

function normalize(input) {
  const site = new URL(input.origin);
  const name = input.name?.trim().normalize("NFC");
  const { environment = "staging" } = input;
  if (
    site.protocol !== "https:" ||
    site.origin !== input.origin ||
    site.username ||
    site.password ||
    !SLUG.test(input.slug ?? "") ||
    !UUID4.test(input.requestId ?? "") ||
    !name ||
    [...name].length > 100 ||
    /[\p{Cc}\p{Cs}]/u.test(name) ||
    (environment !== "staging" && environment !== "prod") ||
    !input.tokenFile ||
    !input.out
  )
    throw denied();
  return { origin: site.origin, slug: input.slug, name, environment };
}

async function reserveOutput(path) {
  const target = resolve(path);
  const parent = dirname(target);
  const stats = await lstat(parent);
  if (
    !stats.isDirectory() ||
    (stats.mode & 0o7777) !== 0o700 ||
    stats.uid !== process.getuid() ||
    (await realpath(parent)) !== parent
  )
    throw denied();
  try {
    await lstat(target);
    throw denied();
  } catch (error) {
    if (error?.code !== "ENOENT") throw error;
  }
  const staging = join(parent, ".sentrybox-create-" + randomUUID());
  const descriptor = await open(
    staging,
    constants.O_WRONLY |
      constants.O_CREAT |
      constants.O_EXCL |
      constants.O_NOFOLLOW,
    0o600,
  );
  try {
    await descriptor.chmod(0o600);
    return { descriptor, staging, target };
  } catch (error) {
    await descriptor.close().catch(() => undefined);
    await unlink(staging).catch(() => undefined);
    throw error;
  }
}

async function parseResponse(response, { slug, name, environment }) {
  if (
    ![200, 201].includes(response.status) ||
    !/^application\/json(?:\s*;|$)/iu.test(
      response.headers.get("content-type") ?? "",
    )
  ) {
    await response.body?.cancel().catch(() => undefined);
    throw denied();
  }
  const chunks = [];
  let size = 0;
  for await (const chunk of response.body) {
    size += chunk.length;
    if (size > MAX_RESPONSE) throw denied();
    chunks.push(chunk);
  }
  const value = JSON.parse(
    new TextDecoder("utf-8", { fatal: true }).decode(Buffer.concat(chunks)),
  );
  if (
    !keys(value, ["project", "ingest"]) ||
    !keys(value.project, ["id", "slug", "name", "enabled"]) ||
    !keys(value.ingest, ["environment", "url", "dsn"])
  )
    throw denied();
  const id = value.project.id;
  const { ingest } = value;
  if (
    typeof id !== "string" ||
    !/^[1-9][0-9]*$/u.test(id) ||
    !Number.isSafeInteger(Number(id)) ||
    value.project.slug !== slug ||
    value.project.name !== name ||
    value.project.enabled !== true ||
    ingest.environment !== environment ||
    typeof ingest.url !== "string" ||
    typeof ingest.dsn !== "string"
  )
    throw denied();
  const receiver = new URL(ingest.url);
  const dsn = new URL(ingest.dsn);
  if (
    receiver.protocol !== "https:" ||
    receiver.origin + "/api/" + id + "/envelope/" !== ingest.url ||
    !/^[a-f0-9]{32}$/u.test(dsn.username) ||
    receiver.origin.replace("://", "://" + dsn.username + "@") + "/" + id !==
      ingest.dsn
  )
    throw denied();
  return value;
}

export async function writeProtectedRuntimeReceipt(out, result) {
  const artifact = await reserveOutput(out);
  try {
    await artifact.descriptor.writeFile(JSON.stringify(result) + "\n");
    await artifact.descriptor.sync();
    await artifact.descriptor.close();
    await link(artifact.staging, artifact.target);
  } finally {
    await artifact.descriptor.close().catch(() => undefined);
    await unlink(artifact.staging).catch(() => undefined);
  }
}

export async function createRuntimeProject(input, fetcher = globalThis.fetch) {
  let artifact;
  try {
    const data = normalize(input);
    const token = await tokenFromFile(input.tokenFile);
    artifact = await reserveOutput(input.out);
    const response = await fetcher(data.origin + "/api/projects", {
      method: "POST",
      redirect: "manual",
      signal: AbortSignal.timeout(10_000),
      headers: {
        origin: data.origin,
        authorization: "Bearer " + token,
        "idempotency-key": input.requestId,
        "content-type": "application/json",
      },
      body: JSON.stringify({
        slug: data.slug,
        name: data.name,
        ...(input.environment === undefined
          ? {}
          : { environment: data.environment }),
      }),
    });
    const result = await parseResponse(response, data);
    await artifact.descriptor.writeFile(JSON.stringify(result) + "\n");
    await artifact.descriptor.sync();
    await artifact.descriptor.close();
    await link(artifact.staging, artifact.target);
  } catch {
    throw denied();
  } finally {
    if (artifact) {
      await artifact.descriptor.close().catch(() => undefined);
      await unlink(artifact.staging).catch(() => undefined);
    }
  }
}

export async function runCreateRuntimeProject(argv) {
  try {
    const { values } = parseArgs({
      args: argv,
      options: {
        origin: { type: "string" },
        slug: { type: "string" },
        name: { type: "string" },
        environment: { type: "string" },
        "token-file": { type: "string" },
        "request-id": { type: "string" },
        out: { type: "string" },
      },
    });
    await createRuntimeProject({
      ...values,
      tokenFile: values["token-file"],
      requestId: values["request-id"],
    });
  } catch {
    throw denied();
  }
  process.stdout.write(
    "Project result written to the protected output file.\n",
  );
}
