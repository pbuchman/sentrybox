# Install SentryBox and capture your first error

This starter runs one SentryBox process, SQLite and a Caddy HTTPS proxy on a Linux amd64 host. It creates the organization `example`, a backend project called `checkout`, and one `staging` ingest key. Webhooks, forwarding and Grafana are disabled. The operator can read, download, resolve and delete issues, so the operator listener is accessible only from the host loopback interface. Every user or trusted process on that host with loopback access can operate SentryBox.

The starter and synthetic preview explicitly select `ERROR_HUB_AUTH_MODE=local`.
Keep the published ports on `127.0.0.1` and the Compose network private.
An upgrade must select an authentication profile explicitly. Missing or
invalid settings prevent startup. Home Dev uses
[Google login and dedicated service credentials](../intexuraos-home-dev/runbooks/network-exposure.md#upgrade-to-authenticated-operators).
Keep that deployment and its data separate from this local trial.

## Start the two containers

Use Docker Engine with Compose v2 or later, Bash, curl, jq, and Node.js 22 with
npm for the sample client. Run the following shared setup from the repository
root, before either image option.

```bash
umask 077
state="${XDG_STATE_HOME:-$HOME/.local/state}/sentrybox-starter"
mkdir -p "$state"
```

Choose one of the two image options below. Stop if a command fails; continue
to **Start Compose** only after the selected option succeeds.

### Option A: Use a tagged preview

Check out the matching source for a tagged preview listed in
[GitHub Releases](https://github.com/pbuchman/sentrybox/releases). The manifest
selects the exact Linux amd64 image for the checkout.

```bash
SENTRYBOX_IMAGE="$(
  preview_tag="$(git describe --tags --exact-match HEAD)" || exit
  head_sha="$(git rev-parse HEAD)" || exit
  curl --fail --silent --show-error --location \
    "https://github.com/pbuchman/sentrybox/releases/download/$preview_tag/release-manifest.json" \
    --output "$state/release-manifest.json" || exit
  image="$(jq -er --arg sha "$head_sha" --arg tag "$preview_tag" '
    select(.commit == $sha and .tag == $tag and .platform == "linux/amd64") |
    .image | select(test("^ghcr[.]io/pbuchman/sentrybox@sha256:[0-9a-f]{64}$"))
  ' "$state/release-manifest.json")" || exit
  docker pull --platform linux/amd64 "$image" >&2 || exit
  docker image inspect "$image" --format '{{.Os}}/{{.Architecture}}' >&2 || exit
  printf '%s\n' "$image"
)" && export SENTRYBOX_IMAGE
```

### Option B: Build the checkout locally

For a checkout without a matching tagged release, build its Dockerfile with
Docker Buildx and use its immutable local image ID. A fresh host needs access
to the build dependencies.

```bash
SENTRYBOX_IMAGE="$(
  docker buildx build --platform linux/amd64 --load \
    --tag sentrybox-starter:local --iidfile "$state/image.id" . >&2 || exit
  cat "$state/image.id"
)" && export SENTRYBOX_IMAGE
```

### Start Compose

Save the selected image reference for future sessions. Copy the editable project configuration once. Its public metadata must be readable by container UID 1000. The official image owns `/data` as UID/GID 1000 and initializes the named volume with that ownership.

```bash
printf '%s\n' "$SENTRYBOX_IMAGE" > "$state/image.ref"
export SENTRYBOX_PROJECT_CONFIG="$state/projects.json"
( set -o noclobber; cat deploy/standalone/projects.json > "$SENTRYBOX_PROJECT_CONFIG" )
chmod 644 "$SENTRYBOX_PROJECT_CONFIG"
box() { docker compose -p sentrybox-starter -f deploy/standalone/compose.yaml "$@"; }
box up -d
box ps
until box cp proxy:/data/caddy/pki/authorities/local/root.crt "$state/root.crt"; do sleep 1; done
private() { curl --fail --silent --show-error --cacert "$state/root.crt" "https://localhost:8444$1"; }
ready() {
  curl --fail --silent --show-error --retry 10 --retry-all-errors --retry-delay 1 \
    --cacert "$state/root.crt" https://localhost:8444/health/ready | jq -e '.status == "ready"'
}
ready
```

A newly starting server can briefly return 502 or 503. The readiness check retries while it starts. Caddy publishes HTTPS ingest on `127.0.0.1:8443` and the operator on `127.0.0.1:8444`. Both application ports stay inside the Compose network. The ingest listener routes only Envelope POSTs and preflights. The `events` volume holds SQLite, WAL and SHM. The separate `tls` volume holds the local certification authority. The copied `root.crt` is its public certificate.

Set `SENTRYBOX_ORGANIZATION` before `box up -d` to choose another organization slug (lowercase letters, digits, hyphens and underscores, starting with a letter or digit). Keep it stable so saved links keep working. To change the ingest port, set `SENTRYBOX_INGEST_PORT` and update `publicBaseUrl` in the project configuration before generating DSNs. Change `SENTRYBOX_OPERATOR_PORT` and the operator URLs together. In a new shell, restore `state`, the two exported settings, and the `box`, `private` and `ready` functions above. Read `SENTRYBOX_IMAGE` from `$state/image.ref`.

## Generate a DSN and send an error

The first startup runs the database migrations. Seed the database once, saving the generated DSN in an owner-only file. The generator refuses to reseed an existing database. Use the lifecycle procedure below for later changes.

```bash
admin() {
  box exec -T app node "scripts/admin/$1.mjs" \
    --database /data/error-hub.sqlite --config /run/config/projects.json "${@:2}"
}
( set -o noclobber; admin generate-project-config > "$state/initial-dsns" )
admin validate-project-config
mkdir -p "$state/client"
cp deploy/standalone/capture.mjs "$state/client/"
npm install --prefix "$state/client" --save-exact @sentry/node@10.69.0
export SENTRY_DSN="$(sed -n 's/^checkout-staging=//p' "$state/initial-dsns")"
export NODE_EXTRA_CA_CERTS="$state/root.crt"
event_id="$(node "$state/client/capture.mjs")"
printf 'SDK event ID %s\n' "$event_id"
```

The sample uses the SDK's ordinary `init`, `captureException` and `flush` calls. It sets the environment to `staging` to match the generated key. The isolated integration test runs the same sample through Caddy using both pinned Node SDKs. [Capture example](../../../deploy/standalone/capture.mjs) · [Compatibility matrix](../../reference/sentry-compatibility.md)

## Find the exact occurrence and download it

On this fresh installation the first capture creates one issue. Read its occurrences and match the ID the SDK printed. Download the normalized record, recreate the server, and read the same occurrence again.

```bash
issue_id="$(private '/api/issues?project=checkout&environment=staging' | jq -er '.items[0].id')"
row_id="$(private "/api/issues/$issue_id/events" | jq -er --arg id "$event_id" '.items[] | select(.id == $id) | .rowId')"
private "/api/events/$row_id/download" > "$state/event.json"
jq -e --arg id "$event_id" '.id == $id and .exception.value == "Checkout example for [REDACTED]"' "$state/event.json"
box up -d --force-recreate app
ready
private "/api/events/$row_id" | jq -e --arg id "$event_id" '.eventId == $id'
private "/api/0/organizations/${SENTRYBOX_ORGANIZATION:-example}/issues/$issue_id/events/$event_id/" | jq -er '.permalink'
```

Open the printed permalink in a browser that trusts the starter CA. The issue link is the same URL up through `/issues/<id>/`. For a remote host, an authenticated SSH tunnel such as `ssh -L 8444:127.0.0.1:8444 user@host` brings the operator port to your workstation. Copy the public CA certificate over that trusted connection and trust it in the browser used for the trial. A normal `box down` preserves the volumes.

## Add a project or rotate an ingest key

If the operator explicitly enabled runtime project creation on this installation,
use **New project** or the [private API / CLI](../intexuraos-home-dev/runbooks/onboard-application.md#add-a-backend-project-without-restarting)
for a backend project with one staging key. The API and CLI also support
[separate production projects](../intexuraos-home-dev/runbooks/onboard-application.md#two-environments-through-the-private-api).
Individual project creation does not restart the service.
The separate manifest path below remains available for authorized changes such
as adding a browser origin, and the starter never enables project creation
implicitly.

### One-time standalone opt-in

Use a feature-capable image and its matching admin tools. An operator must
complete and validate the original standalone seed first. Keep the existing
SQLite volume. Plan one app recreate for this setup, not for individual
projects. Do not copy a pre-upgrade backup over a database containing newer
events or try to start an image that cannot read the current SQLite schema.

Prepare one private credential file outside the repository in a protected
directory. It must be a regular, non-symlink file owned by the container's
runtime UID (1000 in the standard starter) with mode `0600`. For staging use
`SENTRYBOX_PROJECT_PROVISION_TOKEN` and `SENTRYBOX_PROJECT_RECEIPT_SEED_V1`.
To also enable production add both `SENTRYBOX_PROJECT_PROVISION_PROD_TOKEN`
and `SENTRYBOX_PROJECT_PROD_RECEIPT_SEED`. Use distinct values for all
entries. Independently generate each as 64 lowercase
hexadecimal characters with a cryptographic random generator. Preserve the seed
securely while issued receipts exist. Give the authorized operator only the
token through a protected channel, never the seed. Do not put credentials in
Compose environment values, terminal output, Git, or chat.

Set `SENTRYBOX_PROJECT_PROVISION_FILE` to the approved absolute path of that
file. Use the optional override and verify the actual immutable mounted
manifest before initializing the admission row. When adding the production
pair to an existing staging setup, preserve both staging values, recreate
the app with the updated protected file and skip the `init` command below.
Keep the existing ready row and verify `canCreate` again.

```bash
provision_box() {
  docker compose -p sentrybox-starter -f deploy/standalone/compose.yaml \
    -f deploy/standalone/project-provision.compose.yaml "$@"
}
(
  set -euo pipefail
  provision_box up -d --force-recreate app
  private /health/ready | jq -e '.status == "ready"'
  admin validate-project-config
  expected_sha="$(sha256sum -- "$SENTRYBOX_PROJECT_CONFIG")"
  mounted_sha="$(provision_box exec -T app node -e \
    'process.stdout.write(require("node:crypto").createHash("sha256").update(require("node:fs").readFileSync("/run/config/projects.json")).digest("hex"))')"
  test "$mounted_sha" = "${expected_sha%% *}"
  provision_box exec -T app node scripts/admin/project-provision-control.mjs init \
    --database /data/error-hub.sqlite --config /run/config/projects.json \
    --mounted-sha256 "$mounted_sha"
  private /api/projects | jq -e '.canCreate == true'
)
```

If any check fails, stop and diagnose before running the next command. Use the
same optional override for lifecycle commands while this configuration is
enabled, not for ordinary project creation. Do not edit/remount a manifest
while project creation can run on the old bindings. The manifest-managed
procedure below assumes the runtime writer is disabled and quiesced. Replacing
an admitted manifest requires a separately reviewed transition and final
validation; never reset or create an admission row to bypass a pause.

### Manifest-managed projects

Edit `$state/projects.json` to add the project and its ingest key. Choose an unused positive project ID and project slug, and name each key `<slug>-<environment>`. For another environment on an existing project, add just the key. A backend-only key uses `"allowedOrigins": []`. A browser key lists exact HTTPS origins (scheme, hostname, and port). Exact HTTP loopback origins are accepted for local development. The JSON contains project metadata and holds no DSN credentials. Some editors replace files on save, so recreate the application container to remount the edited file before using admin.

For example, add project `{"id":2,"slug":"storefront","name":"Storefront","enabled":true}` and key `{"id":"storefront-staging","projectId":2,"environment":"staging","allowedOrigins":["https://shop.example.org"]}`. Save them in the existing arrays and run the following commands.

```bash
box up -d --force-recreate app
( set -o noclobber; admin manage-ingest-key add --key storefront-staging > "$state/add-storefront.json" )
admin manage-ingest-key apply < "$state/add-storefront.json"
```

Each receipt contains the prepared DSN in its `dsn` field. Deliver it to the intended client through your configuration system. Preparation leaves the database unchanged. Applying the same receipt again is safe. A competing change to the key makes an older receipt fail without overwriting the current key.

To rotate just the checkout key, prepare the replacement, stage it in client configuration, then coordinate activation and client reload. The database accepts one active key per project/environment. Applying immediately revokes the old DSN for new requests. Clients still using it receive HTTP 400 and their events can be lost during cutover. Rotation changes only the selected hash and update timestamp. Issue history, webhook settings and unrelated keys are preserved.

```bash
( set -o noclobber; admin manage-ingest-key rotate --key checkout-staging > "$state/rotate-checkout-1.json" )
admin manage-ingest-key apply < "$state/rotate-checkout-1.json"
export SENTRY_DSN="$(jq -er '.dsn' "$state/rotate-checkout-1.json")"
node "$state/client/capture.mjs"
```

Use a new receipt filename for each distinct rotation. Keep prepared DSNs and backups in owner-controlled storage. The standalone schema is version 2. Existing Home Dev version 1 configurations keep their reference project, origin and destination checks.

## Retention and production operation

The shipped executable uses fixed retention defaults. Events age out 30 days after receipt. When logical payloads exceed 4 GiB, oldest-first cleanup targets 3.6 GiB and can shorten that history. The live directory has a 5 GiB safety budget. At 4.75 GiB physical usage, or below 256 MiB free, ingest can close until storage safety is verified. Delivered outbox records and terminal redrives expire after 7 days. Readiness and the private status API report the current storage state. There are no executable retention overrides. [Storage contract](../../specification.md#8-storage-and-retention)

For production, give ingestion a stable public DNS name and a publicly trusted certificate. Update `publicBaseUrl`, the ingest host setting and the proxy together. Keep the operator on a distinct private origin behind authenticated access such as a VPN or identity-aware proxy. Configure its allowed host through `ERROR_HUB_PRIVATE_ORIGIN`. Use an appropriate protected data volume, consistent SQLite backups and a tested restore procedure. Monitor free space, private readiness, storage, admission and delivery failures. The starter's local CA and loopback addresses are intended for the trial. [Architecture and trust boundaries](../../specification.md#2-architecture-and-trust-boundaries)

To repeat the automated rehearsal, select an image as above and run the following from the checkout. The suite uses a fresh Compose project, temporary CA, ephemeral loopback ports and synthetic data. It removes its own volumes on completion.

```bash
corepack enable
pnpm install --frozen-lockfile
pnpm --filter @sentrybox/web exec playwright install --with-deps chromium
pnpm test:starter
```
