import { createHash } from "node:crypto";
import { pathToFileURL } from "node:url";

const digestPattern = /^sha256:[a-f0-9]{64}$/u;

// The registry is a loopback-only service owned by the release job. Verify
// the bytes rather than trusting an unverified tag or an index annotation.
export async function inspectCandidate(indexDigest, read) {
  async function readJson(kind, digest) {
    if (!digestPattern.test(digest)) throw new Error("Invalid content digest");
    const bytes = await read(kind, digest);
    const actual = createHash("sha256").update(bytes).digest("hex");
    if (digest !== `sha256:${actual}`)
      throw new Error("Candidate digest mismatch");
    return JSON.parse(bytes.toString("utf8"));
  }

  const index = await readJson("manifests", indexDigest);
  const runtimes = index.manifests.filter(
    (entry) =>
      entry.platform?.os === "linux" &&
      entry.platform?.architecture === "amd64",
  );
  if (runtimes.length !== 1)
    throw new Error("Expected one linux/amd64 runtime");
  const runtime = runtimes[0].digest;
  await readJson("manifests", runtime);
  const predicates = new Set();
  for (const descriptor of index.manifests) {
    if (descriptor === runtimes[0]) continue;
    if (
      descriptor.annotations?.["vnd.docker.reference.type"] !==
        "attestation-manifest" ||
      descriptor.annotations["vnd.docker.reference.digest"] !== runtime
    )
      throw new Error(
        "Unexpected artifact or attestation target in release index",
      );
    const manifest = await readJson("manifests", descriptor.digest);
    for (const layer of manifest.layers) {
      if (layer.mediaType !== "application/vnd.in-toto+json") continue;
      const statement = await readJson("blobs", layer.digest);
      if (
        !statement.subject?.some(
          (subject) => subject.digest?.sha256 === runtime.slice(7),
        )
      )
        throw new Error("Attestation subject differs from runtime");
      predicates.add(statement.predicateType);
    }
  }
  if (
    !predicates.has("https://spdx.dev/Document") ||
    ![...predicates].some(
      (type) =>
        type === "https://slsa.dev/provenance/v0.2" ||
        type === "https://slsa.dev/provenance/v1",
    )
  )
    throw new Error("Candidate requires SBOM and provenance");
  return runtime;
}

if (
  process.argv[1] &&
  pathToFileURL(process.argv[1]).href === import.meta.url
) {
  const [base, digest] = process.argv.slice(2);
  const runtime = await inspectCandidate(digest, async (kind, hash) => {
    const response = await fetch(`${base}/${kind}/${hash}`, {
      headers: {
        accept:
          "application/vnd.oci.image.index.v1+json, application/vnd.oci.image.manifest.v1+json, application/octet-stream",
      },
    });
    if (!response.ok)
      throw new Error(
        `Cannot read release candidate (HTTP ${response.status})`,
      );
    return Buffer.from(await response.arrayBuffer());
  });
  console.log(runtime);
}
