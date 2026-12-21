# Install and migrate protected Home Dev control

Home Dev installs privileged control under
`/opt/sentrybox-control/releases/<reviewed-commit>/deploy/home-dev`.
The root-owned `current` symlink selects the installed control release. The
GitHub workflow advances the application image when the request names the
current canonical `main` commit. It uses the selected control release for
Compose, database helpers, systemd and Caddy. An operator installs a new control
release explicitly after review.

Home Dev requires the Ubuntu `acl` package. The webhook validates the
systemd credential directory and its file ACL when the kernel represents
the service's private read permission as a group mask.

The current application digest and source SHA live in
`/var/lib/sentrybox-deploy/current.env`. Its rollback generation identifies
the [previous release and checkpoint](backup-and-recovery.md#pre-deployment-snapshot).
A runtime rollback keeps the installed protected control. Installing another
control release keeps the application digest. Review compatibility before
changing either one.

## Identify the approved image

A push to `main` triggers [Release SentryBox Image](../../../../.github/workflows/release-image.yml).
It builds and publishes one `linux/amd64` image to
`ghcr.io/pbuchman/sentrybox:sha-<40 lowercase hex>` with SBOM and provenance.
The workflow refuses to overwrite an existing commit tag. A published tag
alone cannot authorize a deployment.

For the requested SHA, [approved-release.sh](../../../../deploy/home-dev/approved-release.sh)
requires one successful canonical push run and exactly one successful job named
`Approved release sha256:<64 lowercase hex>` in the matching attempt.
That digest identifies the published OCI index. Use the attempt URL and
digest in the deployment journal to trace the running image. A local rebuild
or a platform-specific manifest can have a different digest.

Before maintenance the deployer compares the pulled tag's index with the
approved digest. An unavailable API, ambiguous or absent approval or digest
mismatch stops deployment. The runtime uses
`ghcr.io/pbuchman/sentrybox@sha256:…`. A second valid request for a committed
SHA rechecks approval, the tag, running container health and pending routing
state without replacing the rollback checkpoint.

Review the base image digest, Debian package pins and frozen lockfile in
the [Dockerfile](../../../../Dockerfile) when updating the image. Superseded
pins require a source change. Publishing an image does not update the host
scripts. Stage the reviewed revision below, install it and verify the
selector before relying on changes to deployment or recovery.

## Stage an exact reviewed release

Review the exact SentryBox commit, including the complete `deploy/home-dev`
tree. Set `control_sha` to the reviewed 40-character commit. For a regular
rollout, use a commit reachable from the public canonical `main` branch. The
bootstrap fetches the public URL with root-owned temporary Git metadata.

For a reviewed local commit awaiting merge, export a Git bundle as the
operator. Use a clean, reviewed checkout with its HEAD at the exact commit.
Record the bundle SHA-256 from this trusted session. The staging command
verifies the complete bundle and expected commit before exporting assets.

```bash
test "$(git rev-parse HEAD)" = "${control_sha}"
test -z "$(git status --porcelain)"
bundle_directory="$(mktemp -d)"
bundle="${bundle_directory}/reviewed-control.bundle"
git bundle create "${bundle}" HEAD
bundle_sha="$(sha256sum "${bundle}")"
bundle_sha="${bundle_sha%% *}"
```

Run the staging block from Bash on Home Dev. Leave `bundle` and `bundle_sha`
unset for a canonical-main install. For the local alternative, the operator's
shell opens the bundle and streams it to the staging block on stdin. Root
validates the selected artifact inside a protected directory.

```bash
stage_sentrybox_control() (
set -euo pipefail
umask 022
cd /
sha="$1"
[[ "$sha" =~ ^[0-9a-f]{40}$ ]]
control=/opt/sentrybox-control
for directory in /opt "$control" "$control/releases"; do
  if [[ "$directory" != /opt && ! -e "$directory" && ! -L "$directory" ]]; then
    mkdir -m 0755 "$directory"
  fi
  [[ -d "$directory" && ! -L "$directory" ]]
  [[ "$(stat -c '%u:%g:%a' "$directory")" == '0:0:755' ]]
done

staging="$(mktemp -d "$control/staging.XXXXXX")"
trap 'rm -rf -- "$staging"' EXIT
git init --quiet --bare --template= "$staging/git"
archive_sha="${2:-}"
if [[ -n "$archive_sha" ]]; then
  [[ "$archive_sha" =~ ^[0-9a-f]{64}$ ]]
  head -c 33554433 >"$staging/reviewed.bundle"
  [[ "$(stat -c '%s' "$staging/reviewed.bundle")" -le 33554432 ]]
  actual_sha="$(sha256sum "$staging/reviewed.bundle")"
  [[ "${actual_sha%% *}" == "$archive_sha" ]]
  git --git-dir="$staging/git" fetch --quiet --no-tags \
    "$staging/reviewed.bundle" HEAD:refs/heads/reviewed
  [[ "$(git --git-dir="$staging/git" rev-parse refs/heads/reviewed)" == "$sha" ]]
else
  git --git-dir="$staging/git" fetch --quiet --no-tags \
    https://github.com/pbuchman/sentrybox.git refs/heads/main:refs/heads/main
  git --git-dir="$staging/git" merge-base --is-ancestor "$sha" refs/heads/main
fi
[[ "$(git --git-dir="$staging/git" cat-file -t "$sha")" == commit ]]
git --git-dir="$staging/git" ls-tree -r "$sha" -- deploy/home-dev \
  | awk '$1 != "100644" && $1 != "100755" { invalid=1 } END { exit invalid }'
mkdir -m 0755 "$staging/release"
git --git-dir="$staging/git" archive --format=tar "$sha" deploy/home-dev \
  | tar --extract --file=- --directory="$staging/release" --no-same-owner \
      --no-same-permissions
[[ -z "$(find "$staging/release" \
  \( ! -user root -o ! -group root -o -perm /022 -o \( ! -type f -a ! -type d \) \) \
  -print -quit)" ]]
destination="$control/releases/$sha"
if [[ -e "$destination" || -L "$destination" ]]; then
  [[ -d "$destination" && ! -L "$destination" ]]
  diff -qr --no-dereference "$staging/release" "$destination"
else
  mv -T "$staging/release" "$destination"
fi
test -x "$destination/deploy/home-dev/install.sh"
)

sudo /usr/bin/env -i PATH=/usr/sbin:/usr/bin:/sbin:/bin HOME=/root \
  GIT_CONFIG_NOSYSTEM=1 GIT_CONFIG_GLOBAL=/dev/null GIT_TERMINAL_PROMPT=0 \
  /usr/bin/bash --noprofile --norc -c \
  "$(declare -f stage_sentrybox_control)"$'\nstage_sentrybox_control "$@"' _ \
  "${control_sha}" "${bundle_sha:-}" <"${bundle:-/dev/null}"
```

## Install for the first time or update protected control

For a first control installation, confirm the
[database prerequisite](project-configuration.md#database-prerequisite)
and [service credentials](network-exposure.md#bootstrap-service-credentials-before-installation).
Set `private_origin` to the configured Tailscale HTTPS origin. Run the
installer from the staged release.

```bash
sudo "/opt/sentrybox-control/releases/${control_sha}/deploy/home-dev/install.sh" \
  --private-origin "${private_origin}"
sudo readlink /opt/sentrybox-control/current
sudo systemctl show sentrybox.service --property=WorkingDirectory --property=ExecStop
```

The selector must read `releases/<reviewed-commit>`. Verify the systemd stop
command uses `/opt/sentrybox-control/current/deploy/home-dev/runtime.sh`.
For a control upgrade on a running host with an authenticated image,
reconcile the container with the new protected Compose project by running
`sudo systemctl reload sentrybox.service`. For the first upgrade from a legacy
image, leave intake running under restricted ingress and deploy the reviewed
authenticated image before reloading. The new control rejects legacy starts.
If the installer reports pending routing recovery, resolve the failed
deployment before retrying the control upgrade. The installer checks this
under the deployment lock and preserves the active maintenance route.
The installer restarts the webhook if it was active. Pass `--start-webhook`
to enable a configured webhook when it was previously stopped.

## Enable the worker relay

This option requires the exact Code Worker bridge, the active
`intexuraos-iptables.service` host firewall, systemd 255, and working
[private Tailscale Serve](network-exposure.md#configure-private-tailscale-access).
Pass the configured private HTTPS origin on port `8443`.

For an upgrade from an operator-forwarding relay, stop the old socket and
proxy before rolling out the new control or image. Preserve the enabled
socket so the installer migrates it on an ordinary control upgrade.

```bash
sudo systemctl stop sentrybox-worker-relay.socket sentrybox-worker-relay.service
```

```bash
sudo "/opt/sentrybox-control/releases/${control_sha}/deploy/home-dev/install.sh" \
  --private-origin "${private_origin}" --enable-worker-relay
sudo systemctl is-enabled sentrybox-worker-relay.socket
sudo systemctl is-active sentrybox-worker-relay.socket
sudo stat -c '%a:%U:%G:%h' /etc/sentrybox/worker-relay.env
```

The file metadata must read `600:root:root:1`. The installer compares the
operator origin with the online peer's `Self.DNSName` and installs a separate
private Tailscale Serve mapping from port `18442` to `127.0.0.1:8142`. A
pre-existing conflict or public Funnel on that port stops the installation
before the control selector, installed units or relay target change. The
installer checks the mapping again before activating the relay. Existing
mappings on other ports are preserved.

An ordinary control upgrade detects an enabled relay. Before replacing control
it removes only the exact SentryBox worker mapping, disables the socket and
stops both the socket and proxy. Before publishing the mapping or enabling
the socket, the installer probes `127.0.0.1:8142/health/ready`. It requires
an anonymous 401 followed by the worker probe's 200 response with the exact
worker role and ready status. The proxy also checks the TLS endpoint on
activation. Loss of the firewall or bridge stops both units.

During a first upgrade the legacy image can keep serving public intake.
If the installer reports **Worker relay deferred**, control installation
can finish with the mapping absent and the socket disabled. Keep workers
paused. Deploy the approved authenticated image, verify its worker probe,
then repeat the installer command above with `--enable-worker-relay`.
Check that the socket is enabled and active and complete the
[worker access requirements](network-exposure.md#reach-private-tailscale-serve-from-code-workers)
before resuming workers. An image upgrade alone does not activate the relay.

## Legacy upgrade across schema 9

Skip this one-time transition on installations already at schema 9 or later. A signed
successful main-branch release can enqueue Home Dev deployment automatically.
Before merging the first release that can migrate live SQLite to schema 9,
the owner must confirm a reviewed persistent hold on both
`sentrybox-deploy-webhook.service` and `sentrybox-deploy-request.socket`. A
stopped webhook by itself is not enough. With the request socket and
deployment lock still available, stop the old webhook and require its graceful
exit so it can finish handling any accepted delivery. Then take the deployment
lock, recheck the original running image and absence of in-flight or queued
requests and pending routing changes, apply the persistent hold, and stop the
request socket. Holding the deployment lock while the old webhook drains can
consume a signed delivery without running its deployment. Keep ingest, operator
reads, worker access and the existing deployment intact throughout. If any
check fails, leave main unmerged. Do not start units to clear a preflight
failure.

After merge, stage the exact reviewed reachable canonical control release
through the protected archive process above. Do not use the ordinary installer
for the isolated selector switch: it republishes unit and Caddy files and can
start timers or reconfigure an enabled relay. While the verified active-state
hold is still in place, use only its approved selector-only path:

```bash
sudo "/opt/sentrybox-control/releases/${target_sha}/deploy/home-dev/install.sh" \
  --control-only-v9 "$original_sha" "$target_sha" "$approved_index" "$hold_nonce"
```

This checks the original committed release, exact new main/workflow-approved
index, two held units' loaded negated Conditions, local nonce, installed unit and
Caddy bytes, and the effective systemd execution paths. It refuses
request-instance overrides across supported systemd lookup directories. Those paths must still traverse the
protected `current` selector. It also checks the exact old running container
and private readiness through read-only calls. It writes a durable root-only
release pin before moving the control selector, leaves deployment intake held,
does not alter Caddy or the relay, and does not open the live database. Reconcile a failed install using only the verified
original hold/pin/selector; never overwrite a stale pin or redeploy with older
controls to clear the error.

Repeat the exact selector-only verification immediately before restoring
the original intake service states. It is idempotent while the same
original image and hold/pin are still in place. Under the deployment lock,
recheck the pin, selector, current health and no pending request, verify and
remove only the owned hold artifacts, and reload the unit metadata. Recheck
the resulting effective units and keep the pin intact. **Release the lock
before starting the request socket and then webhook.** Otherwise the handler
can consume a valid signed delivery while the deployer still cannot acquire
its nonblocking lock. Only the exact pinned release may then run. Preserve
the existing signed workflow and freshness checks. In particular, delivery
redelivery does not update the original workflow timestamp; if the host's
freshness window or owner permission cannot be proved, do not open intake for
that attempt. Stage the reviewed control while the original release workflow
runs so there is time to verify the exact successful workflow attempt, approved
index and original signed delivery. A rerun after publication cannot refresh
the original delivery: the release workflow refuses to overwrite an existing
commit tag. If the original completion is no longer fresh or its delivery
cannot be identified and redelivered in time, keep the rollout held and use a
separately reviewed recovery. Do not forge a webhook, handwrite a deployment
request, use the first-install bootstrap or bypass the approval check. After
the exact image is proven healthy on the existing SQLite volume, retire only
that reviewed pin under the deployment lock. Do not use it for another release.

Leave project creation disabled until protected provision credentials and
admission have been separately set up and verified. Use compatible forward
repair when the previous image cannot open schema 9. Do not restore an older
image, control or backup to make project creation available.

## Mount optional provisioning only into an approved image

Leave the file and mount absent unless the owner explicitly approved startup
provisioning. Use the independent, owner-only credential file and the protected
source flags, not the existing webhook credentials. The separate Home Dev
opt-in flag contains one protected line:

```text
enabled-v9 <exact-selected-control-sha> <exact-approved-image-index>
```

The flag is root-owned, singly linked and mode `0600`. After the control-first
checks, an operator may create it while deployment intake is still held
alongside the verified version-9 credential file. The held state itself
does not permit a mount. Only the exact approved image from the live rollout
pin, or the same exact committed healthy release after pin retirement, receives
the optional read-only mount under that selected controller. An old restart,
unmatched future image or simple `enabled` flag starts only the base runtime.
Do not reset or reuse another release's opt-in to patch a failed activation.

On first activation only, once the new container is healthy and its mounted
manifest and optional credential target are verified, run the packaged
`project-provision-control.mjs init` explicitly under the protected deployment
lock. Verify the catalogue's `canCreate:true`. This can use the single planned
release startup; no separate app recreate is needed for initialization. Do
not treat an available catalogue with `canCreate:false` as enabled. Issue
reads and working existing DSNs do not depend on the optional mount and
preserve their normal purpose across image changes.

### Production API grant

The optional `/var/lib/sentrybox/project-provision` file is owned by the
runtime UID and GID, mode `0600`, with one link. Preserve the existing
`SENTRYBOX_PROJECT_PROVISION_TOKEN` and `SENTRYBOX_PROJECT_RECEIPT_SEED_V1`
entries. These two entries alone enable staging. For production API creation
add both `SENTRYBOX_PROJECT_PROVISION_PROD_TOKEN` and
`SENTRYBOX_PROJECT_PROD_RECEIPT_SEED` to that file. Use one `NAME=value`
per line and four distinct, independently generated 32-byte secrets encoded
as lowercase hex. Keep the seeds stable for receipt replay. Share only the
respective token with an authorized project creator. The production grant
can create production projects and recover their eligible creation receipts.
Keep the local production operator's credentials separate.

Use the protected rollout above to mount the file at startup with the
approved image. When adding the production pair to an enabled staging
installation, keep the existing ready control row. Skip `init` and preserve
the staging values. The admission flag is specific to the release. A malformed
file disables optional project creation. Check staging through `canCreate`
and use an authorized Google session for the intended
[production API request](../../../specification.md#runtime-project-creation).
The local provision-only CLI cannot authenticate a Home Dev operator.
Once a production API project exists, use a compatible release for future
validation and recovery. Older validators only accept staging runtime rows.
Preserve existing receipts and database history.

### Recover a paused project-creation fence

A failed transition can leave existing ingest available but creation paused.
An ordinary restart, retry or reinstall is not authority to clear the pause.
A root-authorized operator must hold the original protected deployment lock,
prove the exact compatible committed image and operator origin, actual healthy
container and SQLite schema, and confirm the digest and complete stored
bindings of the reviewed mounted manifest. Obtain the paused prior digest and
transition ownership through local protected inspection. Reopen using
`project-provision-control.mjs reopen` **inside that exact live container**
with its actual database and mounted manifest, exact previous digest,
transition ID and mounted SHA-256. A missing optional grant should leave
creation unavailable. Do not forward the transition ID through chat or logs,
seed a missing row over existing history, reset the pause or restore SQLite.
If proof is incomplete or a different transition is in progress, keep
creation fenced while preserving ingest. Verify the catalogue's `canCreate`
status after an authorized and successful reopen.

## Roll back to control without the worker relay

Pause use of the relay in the worker runtime before removing it. When the
earlier control release predates the scoped listener (including releases with an operator-forwarding relay), stop both units and disable
socket activation before running its installer:

```bash
sudo systemctl stop sentrybox-worker-relay.socket sentrybox-worker-relay.service
sudo systemctl disable sentrybox-worker-relay.socket
# After verifying that 18442 is the SentryBox worker mapping:
sudo tailscale serve --yes --https=18442 off
sudo rm -f /etc/systemd/system/sentrybox-worker-relay.socket \
  /etc/systemd/system/sentrybox-worker-relay.service /etc/sentrybox/worker-relay.env
sudo systemctl daemon-reload
```

Confirm port `8443` no longer has a listener on the worker bridge with
`sudo ss -H -6 -ltn 'sport = :8443'`. Then run the ordinary install command
from the earlier reviewed release and verify private Tailscale readiness and
public ingest.

## Migrate a legacy installation

Schedule a brief SentryBox outage. Stage the reviewed release before stopping
anything. Verify the existing digest, readiness and retained snapshot, then
record whether the webhook is enabled. Confirm the legacy `data`, `backups`
and `env` entries are on the same filesystem as `/var/lib`. The legacy webhook credential must be on the same filesystem
as `/etc`. Use
`stat -c '%d' PATH` on each source and destination parent. Resolve a filesystem
mismatch before stopping services.

Prevent legacy jobs from starting after a reboot by disabling the runtime,
webhook and timers before stopping them. Stop the webhook and operational timers. Wait for
any running deploy, bootstrap, backup, monitor and restore jobs to finish.
Ensure the timers and webhook remain stopped for the migration.

```bash
sudo systemctl disable sentrybox.service sentrybox-deploy-webhook.service \
  sentrybox-backup.timer sentrybox-monitor.timer sentrybox-restore-test.timer
sudo systemctl stop sentrybox-deploy-webhook.service sentrybox-backup.timer \
  sentrybox-monitor.timer sentrybox-restore-test.timer
sudo systemctl show --property=ActiveState sentrybox-deploy.service \
  sentrybox-deploy-bootstrap.service sentrybox-backup.service \
  sentrybox-monitor.service sentrybox-restore-test.service
```

Proceed once the job units report `inactive` or `failed`. Add a temporary runtime
drop-in that clears the legacy root stop command before stopping the application
unit. Stop the running container by its verified Compose labels.

```bash
(
set -euo pipefail
sudo install -d -m 0755 /run/systemd/system/sentrybox.service.d
printf '[Service]\nExecStop=\nExecStopPost=\n' | sudo tee \
  /run/systemd/system/sentrybox.service.d/90-protected-control-migration.conf >/dev/null
sudo systemctl daemon-reload
test "$(systemctl show sentrybox.service --property=ExecStop --value)" = ""
test "$(systemctl show sentrybox.service --property=ExecStopPost --value)" = ""
sudo systemctl stop sentrybox.service

container_id="$(sudo docker ps --quiet \
  --filter label=com.docker.compose.project=sentrybox \
  --filter label=com.docker.compose.service=sentrybox)"
[[ "$container_id" =~ ^[0-9a-f]{12,64}$ ]]
sudo docker stop --time 30 "$container_id"
)
```

Run the protected installer. Include `--start-webhook` if the prior deployment
had an active webhook. The installer moves entire directories by same-filesystem
rename, preserving data, SQLite sidecars and backups. It moves the service and
webhook credentials without printing their contents. It prepares a protected
copy of the tunnel token while the legacy unit can still restart. Once the
protected unit is loaded and application verification passes, the installer
removes the old token. It retains protected
deployment state and installs the new paths before restarting the runtime and
scheduled jobs.

```bash
(
set -euo pipefail
sudo "/opt/sentrybox-control/releases/${control_sha}/deploy/home-dev/install.sh" \
  --private-origin "${private_origin}" --migrate --start-webhook
sudo rm -- /run/systemd/system/sentrybox.service.d/90-protected-control-migration.conf
sudo systemctl daemon-reload
sudo systemctl show sentrybox.service --property=WorkingDirectory --property=ExecStop
sudo systemctl is-active sentrybox.service sentrybox-deploy-webhook.service \
  sentrybox-deploy-request.socket sentrybox-backup.timer sentrybox-monitor.timer \
  sentrybox-restore-test.timer
)
```

If interrupted before activation, the installer can resume when each entry
exists only at its legacy location or only at its protected location. If
activation has already published the new units, finish with the same
protected release and the ordinary install command. Keep the legacy stop
override until the protected unit has been published. Preserve the existing
app digest, current state, migrated paths and staging evidence when diagnosing
a failure. Recover by rerunning the reviewed release or, after a subsequent
control upgrade, by installing the previous reviewed control release.

Confirm that the Compose container uses the recorded digest, its data bind
resolves to `/var/lib/sentrybox/data`, and private readiness and public ingest
respond as expected. For an installed cloudflared service, the installer
publishes its protected credential path for the next start. Verify the
existing shared tunnel and restart it only within the agreed service window.
