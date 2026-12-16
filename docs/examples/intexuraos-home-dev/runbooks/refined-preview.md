# Rehearse a reviewed SentryBox preview

This path starts a disposable synthetic instance. It does not install a release.
The [delivery gates](../../../superpowers/specs/2026-12-13-sentrybox-refined/delivery.md)
still apply. Keep review receipts, runtime names, ports and evidence outside Git.

## Before building

1. Obtain permission for the builder and the separate runtime. Read the current
   host secrets policy. Record the shared service's approved image, private
   readiness, public liveness and UI asset identity using authorized read-only
   checks. Stop on drift, missing approvals or unavailable isolation.
2. For a Home Dev preview require independent review of the **exact** commit,
   source tree, launcher, proxy recipe and routing. Record the current base.
   Reconcile any changed revision with the reviewers before use. Never give
   candidate processes a host control socket, privileged access, long-lived
   credentials, production configuration, a database copy or a shared mount.
3. Use a disposable build environment and a separate single-user Linux amd64
   runtime with local rootless Docker, Compose v2, OpenSSL and Node.js 22.23.2.
   Permit access to loopback only inside the approved private environment. Deny
   outbound delivery at the isolation boundary. No public DNS, external port,
   forwarding, remote Docker access, service installation or change to the
   shared host is required. If any prerequisite is missing, leave the gate open.
4. A local rehearsal may instead use an unprivileged operator on macOS with
   Docker Desktop, the local `desktop-linux` context and a separate record
   marked `local-rehearsal`. This result cannot grant Home Dev approval.

## Produce the immutable inputs

On the isolated builder use a fresh checkout with no untracked or modified
files. Set `APPROVED_COMMIT` and `APPROVED_TREE` from the independent review,
and `BUILD_DIR` to a fresh private directory outside the checkout. Reserve
unused local tags for both builds. Run the pinned pnpm 10.29.3 checks and
the current [CI packaging and image policy](../../../../.github/workflows/ci.yml)
in an authorized disposable build environment. Never run build scripts as a
privileged host user.

```bash
set -eu
umask 077
test -z "$(git status --porcelain)"
test "$(git rev-parse HEAD)" = "$APPROVED_COMMIT"
test "$(git rev-parse 'HEAD^{tree}')" = "$APPROVED_TREE"
git archive --format=tar HEAD > "$BUILD_DIR/source.tar"
docker buildx build --platform linux/amd64 --load --provenance=false --sbom=false \
  --label "org.opencontainers.image.revision=$APPROVED_COMMIT" \
  --label "org.sentrybox.tree=$APPROVED_TREE" \
  --label org.opencontainers.image.source=https://github.com/pbuchman/sentrybox \
  --tag "$APP_TAG" - < "$BUILD_DIR/source.tar"
docker image save -o "$BUILD_DIR/image.tar" "$APP_TAG"
```

Build the unprivileged TLS proxy separately. This recipe uses a verified Go
module graph and a plain executable for the capability-free container. Save
it as `Proxy.Dockerfile` in the private build directory. Record the resolved
module versions and compare them with the reviewed inputs.

```dockerfile
FROM --platform=$BUILDPLATFORM golang:1.27.5-alpine3.25@sha256:116c17d8c68fa18fe4d06e6701246279c4640780f2b45d91282fa33b3bc8e3b1 AS build
ENV HOME=/tmp GOPATH=/tmp/gopath GOCACHE=/tmp/build-cache GOTOOLCHAIN=local GOMAXPROCS=3 GOOS=linux GOARCH=amd64 CGO_ENABLED=0
USER 65532:65532
WORKDIR /tmp
RUN mkdir source && cd source && go mod init preview.invalid/proxy \
 && go mod edit -require=github.com/caddyserver/caddy/v2@v2.11.9 \
                -require=github.com/klauspost/compress@v1.20.2 \
                -require=golang.org/x/net@v0.62.0 \
 && go build -mod=mod -trimpath -buildvcs=false -ldflags="-s -w -buildid=" -o /tmp/caddy github.com/caddyserver/caddy/v2/cmd/caddy \
 && go mod verify && go version -m /tmp/caddy \
 && cp /tmp/gopath/pkg/mod/github.com/caddyserver/caddy/v2@v2.11.9/LICENSE /tmp/LICENSE
FROM alpine:3.25.0@sha256:69447917796609cfd4bc55d0e4989e311549510ca3c5ee4eb768e25dce5f78bc
COPY --from=build /tmp/caddy /usr/bin/caddy
COPY --from=build /tmp/LICENSE /usr/share/licenses/caddy/LICENSE
USER 1000:1000
LABEL org.sentrybox.preview.upstream="github.com/caddyserver/caddy/v2@v2.11.9"
```

```bash
docker buildx build --platform linux/amd64 --load --provenance=false --sbom=false \
  --tag "$PROXY_TAG" - < "$BUILD_DIR/Proxy.Dockerfile"
docker image save -o "$BUILD_DIR/proxy.tar" "$PROXY_TAG"
for tag in "$APP_TAG" "$PROXY_TAG"; do
  docker image inspect --format '{{.Os}}/{{.Architecture}} {{.Id}} {{.Config.User}}' "$tag"
done
(cd "$BUILD_DIR" && shasum -a 256 source.tar image.tar proxy.tar)
```

Require Linux amd64, user `1000:1000`, passing policy scans of **both**
images and successful application packaging and packaged browser smoke checks.
Match the exact image IDs and labels with the tested images. A mutable tag or
a build log alone cannot establish identity. Never supply a branch image to
the shared webhook or control release.

## Verify transfer and make a protected record

The operator owns the trust decision. Obtain the review, expected build
results and hashes over a trusted channel independent of the received bundle.
Use a fresh private directory (0700) outside the repository for each run.
Use ordinary single-link owner files (0600) for `source.tar`, `image.tar`,
`proxy.tar` and `record.json`. Keep the reviewed launcher checkout read-only
throughout the run. Never source an environment file from the bundle.

1. Compare all three file hashes with the independent values **before loading**.
   Verify the clean checkout commit and tree and the launcher checksum before
   executing or importing candidate code. Compute SHA-256 over the three files
   in `deploy/preview` in order, prefixing each byte sequence with the filename,
   a zero byte, its decimal byte length and another zero byte. An independent
   calculation from the reviewed checkout is shown below.
2. Use the approved local Unix socket and confirm the engine identity, isolation,
   available space and unused names. Load verified archives into a separate
   empty engine or use already loaded, identically verified image IDs. Never
   overwrite an existing tag or pull implicitly. Recheck the loaded images.
3. Set `PREVIEW_RECORD` to the **absolute** path of the protected file.
   Create its JSON independently using the schema below. The
   [contract tests](../../../../test/container/refined-preview.test.mjs) show
   a synthetic example. Keep all credential values out of this record.

```bash
python3 - <<'PY'
from hashlib import sha256
from pathlib import Path
digest = sha256()
for name in ("preview.mjs", "compose.yaml", "Caddyfile"):
    data = (Path("deploy/preview") / name).read_bytes()
    digest.update(name.encode() + b"\0" + str(len(data)).encode() + b"\0" + data)
print(digest.hexdigest())
PY
```

| Object | Required fields |
| --- | --- |
| Record | `version` (number 1), `manifest`, `expected`, `target` |
| Transferred `manifest` | `repository` = `pbuchman/sentrybox`, `runId` (24 random lowercase hex characters), full Git `commit` and `tree`, `revision` equal to the commit, `platform` = `linux/amd64`, `imageId` and `proxyImageId` with `sha256:` prefix |
| More manifest fields | `sourceSha256`, `launcherSha256`, `imageArchiveSha256`, `proxyArchiveSha256` in lowercase hex. `packaging`, `smoke`, `scan`, `proxyScan` must each be `pass`. |
| Operator's `expected` | Independently recorded values for **every** manifest field, plus `approval`. Never copy the manifest to create this section. |
| `expected.approval` | `kind` = `independent`, `reference` = `review-` plus a private review identifier, reviewed `commit`, `tree`, random `owner` label (32 lowercase hex characters), approved Docker `context`, `engineId` and `target`. For a local rehearsal only use kind `local-rehearsal` with reference `local`. |
| Both copies of `target` | Exact result of the reviewed `previewTarget({runId, privatePort, ingestPort, profile})`. Reserve two distinct free loopback ports from 20000 to 65535. Check every generated name, origin and file reference against the approved run. |

The standard profile uses `profile: "standard"`. It has no delivery destination.
Only the dedicated `receiver` profile adds a test project and a fixed internal
TLS receiver. It returns HTTP 400 for a synthetic notification. The receiver
port is never published. Both profiles use a new local volume, a disabled
project, fixed synthetic project configuration and disposable credentials.

## Start and reconcile

Use a clean environment and the same checkout, record and engine throughout.
The launcher compares artifacts, verifies the effective Compose configuration,
checks ownership and inspects container settings before allowing a start.

```bash
node deploy/preview/preview.mjs verify --record "$PREVIEW_RECORD"
node deploy/preview/preview.mjs start --record "$PREVIEW_RECORD"
node deploy/preview/preview.mjs status --record "$PREVIEW_RECORD"
```

Expect `ready: false` on an unused verified target and `ready: true` after a
successful start. Each start, recovery and status check verifies the full
synthetic project catalogue, including the disabled project, and reads the
delivery configuration inside the owned app. The standard profile requires
zero active destinations. The receiver profile requires only its isolated
staging destination. The check sends no delivery and returns no credentials.
Match the returned mode, run, revision, tree, image and all
five resource names. Check private readiness, UI and operator API, public 404
for both UI and operator reads, and public ingest preflight 204. Connect only
to the approved per-run loopback TLS origins. Trust the temporary certificate
only inside the disposable browser environment. Never change machine trust.

Read-only config and certificate mounts sit inside a protected directory.
The TLS key is passed through a pipe to temporary storage. The app creates
private credential files on its volume. Use only the protected references.
Never log a credential, full inspection, receipt, browser session or process
environment. Disable trace, screenshots, debug logging and video during
credential handling. Record sanitized case results with the revision, run
clock, variant and image identity.

After interruption, inspect the recorded operation and run `status` first.
An identical healthy instance is reused. For a busy lock, verify the process
and operator before retiring a proven stale lock under exclusive ownership.
For partial state, collisions, identity changes or uncertain outcomes, stop
the affected operation. Reconcile the original resources with their owner.
Never replace, adopt, relabel or prune resources. A failed launch cleans up
only objects whose ownership can still be proved. If cleanup cannot be
verified, keep the record and escalate.

## Reconcile documentation with the reviewed build

Repeat the [browser demo](../../../../README.md#try-the-local-demo) from
a clean checkout. It uses a different dataset from a seeded server preview.
Verify the issue numbers, services, selected event, frame order, counts
and **Matching logs** → **Copy query** against the rendered demo. Keep all
preview addresses, records, credentials and incident data out of captures.

For a documentation-only successor, record both commits and trees. Inspect
the [Dockerfile](../../../../Dockerfile), [.dockerignore](../../../../.dockerignore)
and actual source context. Compare the content and modes of every input
used by the build, including copied directories, dependency files and
build scripts. Compare the packaged application, UI assets, launcher,
proxy recipe and acceptance harness. If equivalence cannot be proved,
build a new reviewed preview and repeat affected checks. Keep the original
image tied to the revision that produced it. Require independent review
of the final diff, walkthrough and evidence before any release decision.

## Stop and reset

Use separate new runs for destructive QA, UX and the receiver. A repeated
start on a healthy run preserves the database. A stopped run is retired.

```bash
node deploy/preview/preview.mjs stop --record "$PREVIEW_RECORD"
```

Check that the run's containers, networks, volume and disposable key have
gone. Close the run's own browser sessions and temporary access tunnels.
Confirm the reserved listeners have been released before returning the
allocation. Preserve the private ownership marker and sanitized results.
Retire temporary build artifacts only after verification. Repeat the original
read-only shared checks and compare service identity, assets and health.
Unexpected changes block acceptance. Never invoke a shared rollback to
clean a preview. A changed base or candidate requires fresh reconciliation
and review under the delivery gates.
