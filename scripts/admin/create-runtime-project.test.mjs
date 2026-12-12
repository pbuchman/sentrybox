import assert from "node:assert/strict";
import {
  chmod,
  mkdir,
  mkdtemp,
  readFile,
  readdir,
  realpath,
  rm,
  stat,
  symlink,
  writeFile,
} from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { createRuntimeProject } from "./create-runtime-project.mjs";

const origin = "https://private.example.test:8443";
const token = "a".repeat(64);
const requestId = "11000000-0000-4000-8000-000000000001";
const result = {
  project: { id: "73", slug: "fixture", name: "Fixture", enabled: true },
  ingest: {
    environment: "staging",
    url: "https://ingest.example.test/api/73/envelope/",
    dsn: "https://" + "c".repeat(32) + "@ingest.example.test/73",
  },
};
function response(body = result, status = 201, headers = {}) {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "content-type": "application/json", ...headers },
  });
}
async function fixture(t) {
  const box = await mkdtemp(join(await realpath(tmpdir()), "sentrybox-cli-"));
  t.after(() => rm(box, { recursive: true, force: true }));
  const tokenFile = join(box, "token"),
    out = join(box, "result");
  await writeFile(tokenFile, token + "\n", { mode: 0o600 });
  return {
    origin,
    tokenFile,
    out,
    slug: "fixture",
    name: " Fixture ",
    requestId,
    box,
  };
}
test("create-project calls exact private POST and returns secret only in a new protected file", async (t) => {
  const input = await fixture(t);
  const fetcher = async (target, options) => {
    assert.equal(String(target), origin + "/api/projects");
    assert.equal(options.redirect, "manual");
    assert.equal(options.method, "POST");
    assert.deepEqual(options.headers, {
      origin,
      authorization: "Bearer " + token,
      "idempotency-key": requestId,
      "content-type": "application/json",
    });
    assert.deepEqual(JSON.parse(options.body), {
      slug: "fixture",
      name: "Fixture",
    });
    return response();
  };
  await createRuntimeProject(input, fetcher);
  assert.deepEqual(JSON.parse(await readFile(input.out, "utf8")), result);
  assert.equal((await stat(input.out)).mode & 0o777, 0o600);
  assert.deepEqual((await readdir(input.box)).sort(), ["result", "token"]);
});
test("create-project sends the chosen environment and accepts only its receipt", async (t) => {
  const input = await fixture(t);
  const production = {
    ...result,
    ingest: { ...result.ingest, environment: "prod" },
  };
  const stagedRequest = { ...input, environment: "staging" };
  const productionRequest = { ...input, environment: "prod" };
  let invalidRequests = 0;
  await assert.rejects(
    createRuntimeProject(productionRequest, async () => response()),
  );
  await assert.rejects(
    createRuntimeProject(stagedRequest, async () => response(production)),
  );
  await assert.rejects(
    createRuntimeProject({ ...input, environment: "dev" }, async () => {
      invalidRequests++;
      return response();
    }),
  );
  assert.equal(invalidRequests, 0);
  assert.deepEqual(await readdir(input.box), ["token"]);
  await createRuntimeProject(productionRequest, async (_target, options) => {
    assert.deepEqual(JSON.parse(options.body), {
      slug: "fixture",
      name: "Fixture",
      environment: "prod",
    });
    return response(production, 200);
  });
  assert.deepEqual(JSON.parse(await readFile(input.out, "utf8")), production);
  assert.equal((await stat(input.out)).mode & 0o777, 0o600);
  const stagingOut = join(input.box, "staging-result");
  await createRuntimeProject(
    { ...stagedRequest, out: stagingOut },
    async (_target, options) => {
      assert.deepEqual(JSON.parse(options.body), {
        slug: "fixture",
        name: "Fixture",
        environment: "staging",
      });
      return response();
    },
  );
  assert.deepEqual(JSON.parse(await readFile(stagingOut, "utf8")), result);
});
test("fails before POST on links, insecure token, existing output or unprotected result directory", async (t) => {
  const input = await fixture(t);
  let calls = 0;
  const fetcher = async () => {
    calls++;
    return response();
  };
  await chmod(input.tokenFile, 0o644);
  await assert.rejects(createRuntimeProject(input, fetcher));
  await chmod(input.tokenFile, 0o600);
  const link = join(input.box, "link");
  await symlink(input.tokenFile, link);
  await assert.rejects(
    createRuntimeProject({ ...input, tokenFile: link }, fetcher),
  );
  await writeFile(input.out, "unchanged", { mode: 0o600 });
  await assert.rejects(createRuntimeProject(input, fetcher));
  assert.equal(await readFile(input.out, "utf8"), "unchanged");
  const shared = join(input.box, "shared");
  await mkdir(shared, { mode: 0o755 });
  await assert.rejects(
    createRuntimeProject({ ...input, out: join(shared, "out") }, fetcher),
  );
  assert.equal(calls, 0);
});
test("redirects, bad success bodies and output races never emit DSN or overwrite a target", async (t) => {
  const input = await fixture(t);
  for (const fetcher of [
    async () =>
      response({}, 302, { location: "https://unexpected.example.test" }),
    async () => response({ ...result, secret: token }),
    async () => {
      await writeFile(input.out, "sentinel", { mode: 0o600 });
      return response();
    },
  ]) {
    await assert.rejects(createRuntimeProject(input, fetcher), (error) => {
      assert.doesNotMatch(error.message, /unexpected|ccccccc|aaaaaaa/u);
      return true;
    });
  }
  assert.equal(await readFile(input.out, "utf8"), "sentinel");
  assert.deepEqual((await readdir(input.box)).sort(), ["result", "token"]);
});
