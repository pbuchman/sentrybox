# Image build inputs and verification

Deploy the published Linux amd64 image by its OCI index digest. A source
revision identifies what to review. A digest identifies the exact published
bytes. Release SBOM and provenance are recorded alongside the runtime in the
index.

## Inputs and updates

CI and local development pin Node.js 22.23.2 in `.node-version`. The shipping
image uses Node.js 22.23.5 on Debian bookworm-slim, pinned by digest in
`Dockerfile`. The workspace pins pnpm 10.29.3 and installs the frozen lockfile.
The native SQLite module is compiled against the shipping Node headers.

The build installs specific Debian security package versions. Compiler tools
and the certificate bundle come from the configured Debian mirrors at build
time. To update them, review the base digest, package pins and lockfile together
with changes to the supported Node range. Build and scan the image, rehearse the
packaged application and use the digest from the selected release. A superseded
package pin requires a reviewed source change.

## Clean rebuild comparison

On 29 November 2026, two sequential Linux amd64 builds used the same Git archive
of commit `f25458dd643fdc735ac4bd2e2736d720d262a164`, the same BuildKit 0.27.1
builder, pinned base image, and lockfile. Both used `--pull --no-cache`. SBOM and
provenance were disabled for this comparison to isolate the runnable manifests.
The digests were:

| Build | Runnable manifest |
| --- | --- |
| First | `sha256:4048e6b27f872dafc402fb3b8abc977030ecd170cdd6248b8a73ec0cb7e73e47` |
| Second | `sha256:a9443f1b97df0fca3614477040c4d471e080f1774c8857ba22dbea73103dd613` |

The first five layer digests matched. The five derived layers and image
configuration differed, including their build timestamps. These builds did not
reproduce identical bytes. Use the published digest for deployment or rollback.

To repeat the comparison from a checkout, use a Docker Buildx builder with
the OCI exporter, Bash and jq:

```bash
experiment="$(mktemp -d)"
mkdir "$experiment/context"
git archive HEAD | tar -x -C "$experiment/context"
for run in 1 2; do
  docker buildx build --platform linux/amd64 --pull --no-cache \
    --sbom=false --provenance=false \
    --output "type=oci,dest=$experiment/$run.tar" \
    --metadata-file "$experiment/$run.json" "$experiment/context"
  jq -r '."containerimage.digest"' "$experiment/$run.json"
done
```

The temporary directory contains both OCI archives and their Buildx metadata.
