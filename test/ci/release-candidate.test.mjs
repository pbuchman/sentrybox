import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import test from "node:test";
import { inspectCandidate } from "../../scripts/ci/inspect-release-candidate.mjs";

function candidate({ differentSubject = false, omitSbom = false } = {}) {
  const objects = new Map();
  function store(kind, doc) {
    const bytes = Buffer.from(JSON.stringify(doc));
    const digest = "sha256:" + createHash("sha256").update(bytes).digest("hex");
    objects.set(kind + "/" + digest, bytes);
    return digest;
  }
  const runtime = store("manifests", { layers: [] });
  const predicates = ["https://slsa.dev/provenance/v1"];
  if (!omitSbom) predicates.push("https://spdx.dev/Document");
  const layers = predicates.map((predicateType) => ({
    mediaType: "application/vnd.in-toto+json",
    digest: store("blobs", {
      predicateType,
      subject: [
        {
          digest: {
            sha256: differentSubject ? "0".repeat(64) : runtime.slice(7),
          },
        },
      ],
    }),
  }));
  const index = store("manifests", {
    manifests: [
      { digest: runtime, platform: { os: "linux", architecture: "amd64" } },
      {
        digest: store("manifests", { layers }),
        annotations: {
          "vnd.docker.reference.type": "attestation-manifest",
          "vnd.docker.reference.digest": runtime,
        },
      },
    ],
  });
  return {
    runtime,
    index,
    read: (kind, digest) => objects.get(kind + "/" + digest),
  };
}

test("selects the scanned runtime and verifies the subjects of both attestations", async () => {
  const { index, runtime, read } = candidate();
  assert.equal(await inspectCandidate(index, read), runtime);
  await assert.rejects(
    inspectCandidate(index, () => Buffer.from("{}")),
    /digest mismatch/u,
  );
  const wrong = candidate({ differentSubject: true });
  await assert.rejects(
    inspectCandidate(wrong.index, wrong.read),
    /subject differs/u,
  );
  const incomplete = candidate({ omitSbom: true });
  await assert.rejects(
    inspectCandidate(incomplete.index, incomplete.read),
    /requires SBOM/u,
  );
});
