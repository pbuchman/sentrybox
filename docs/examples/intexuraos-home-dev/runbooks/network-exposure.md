# Network exposure

SentryBox separates ingestion, operators, workers and release automation. Do not collapse
them onto one listener or attach the application container to a public Docker
network.

| Surface | Address | Allowed operations |
| --- | --- | --- |
| Public ingest | `https://errors.intexuraos.cloud` | `POST` and `OPTIONS /api/{numericProjectId}/envelope/`, `GET /health/live` |
| Optional Internet operator | `https://sentrybox.intexuraos.cloud` | Workspace sign-in, console, human API, native sessions and legacy Preview routes |
| Private application | Runtime `ERROR_HUB_PRIVATE_ORIGIN` on Tailscale HTTPS port `8443` | Google sign-in, UI, private API, exports, authenticated readiness and metrics |
| Worker | Private TLS relay to Tailscale Serve on port `18442` | Authenticated project-scoped API reads and worker health |
| Deployment callback | `https://errors-deploy.intexuraos.cloud` | `POST /github/workflow-run` only |

The public hostnames terminate TLS at Cloudflare Tunnel and reach Caddy over
Home Dev loopback HTTP. Tailnet ACLs restrict network access. Google verifies
membership in the configured Workspace domain at login. Each member has full
operator access to all projects, subject to existing safeguards such as the
separate project provisioning grant. Service clients use independent bearers.
Never proxy the login or callback through public ingest.

## Optional Internet operator

The baseline leaves the Internet operator disabled. This listener uses the
same Workspace policy, session store, project grants and user preferences as
the private console. The two origins use separate host cookies and Google
redirects. Machine authorization, compatibility reads, readiness and metrics
remain on their existing listeners. Do not change `ERROR_HUB_PRIVATE_ORIGIN`.

1. Before cutover, verify ownership and availability of the hostname, a
   restorable backup, the approved image and matching protected control
   assets. Confirm that the Home Dev runtime validator and snapshot tooling
   accept the new flag. Keep the existing Google callback and add
   `https://sentrybox.intexuraos.cloud/auth/google/callback` to the same web
   client only after owner approval.
2. With the Internet route still absent, add `ERROR_HUB_INTERNET_OPERATOR=1`
   to the protected runtime environment via approved host controls and
   recreate the service. Compose reserves loopback TCP 8143 for container
   port 8083. Without the flag the application does not listen there.
   Verify the private and worker probes. At 8143 with Host
   `sentrybox.intexuraos.cloud`, expect 200 from GET /login and 401 from
   anonymous GET /api/projects and /api/mobile/preview/index.json.
3. Separately install the reviewed `deploy/home-dev/caddy-sentrybox-operator.caddy`
   fragment as `/etc/caddy/Caddyfile.d/sentrybox-operator.caddy` using the host
   change procedure. Validate the entire Caddy configuration before reloading.
   Verify 404 for /metrics, /health/ready and /api/0 through this virtual host.
4. Only after explicit publication approval, configure the existing Home Dev
   tunnel with the additional hostname `sentrybox.intexuraos.cloud` routed to
   `http://localhost:80`. Preserve Host, redirect HTTP to HTTPS at the edge,
   bypass cache for the entire hostname and preserve Cloudflare's CF-Connecting-IP.
   The Internet listener limits sign-in (start, callback and exchange) to
   20 requests per client and 500 total per 10-second window per process.
   Keep the SDK envelope rule separate. Verify HTTP 429 and Retry-After
   in the server tests before publication.
   Keep callback queries, cookies and authorization headers out of logs.
   Do not route directly to 8141 or 8142.
5. Confirm the anonymous and authenticated acceptance checks over Wi-Fi and
   mobile data without VPN. Check Workspace rejection outside the domain,
   session revocation, project filters, an export on test data, push links,
   private service probes and SDK delivery. If the legacy operator-hosted
   Preview index is enabled, it must match the serving HTTPS origin exactly.
   Current Android clients read the independent
   [GitHub Pages catalog](../../../android.md#install-and-update).

To withdraw access, disable the new tunnel hostname first, remove its Caddy
fragment, validate and reload, then remove the runtime flag and recreate via
approved controls. Remove the added callback if retiring the origin. Confirm
that private probes and SDK delivery remain healthy. Before rolling back to
older host controls remove the unsupported flag. Do not roll back the database.

## Upgrade to authenticated operators

**Block cutover while any required client is unverified.** Stage the complete
release, clients and credentials before the maintenance window. Keep public
intake on the current runtime during setup. Restrict operator and worker
ingress to approved clients before touching the live listeners. Pause old
monitor and worker checks until their authenticated replacements are ready.
The control installer starts the new monitor timer even during the upgrade.
It requires anonymous 401 responses on both private endpoints before using
its credential. Expect [monitor_auth_pending](operations.md) while access
is restricted or the legacy image is still serving anonymous responses.
Do not enable the relay or either Serve route against a legacy image.
If the [control installer](protected-control.md#enable-the-worker-relay)
defers the relay, leave it disabled until the authenticated image passes
local worker readiness. Then rerun the installer with `--enable-worker-relay`
before resuming worker access.

1. Select the reviewed Home Dev Compose file. It fixes `ERROR_HUB_AUTH_MODE=google`.
   Confirm the exact private HTTPS origin including `:8443`. In the dedicated
   Google Web client, register that origin plus `/auth/google/callback` as the
   redirect URI. Request `openid`, `email` and `profile` for the operator identity, name and avatar. Require a real sign-in from
   the tailnet and exact signed domain matching before opening access.
2. As root create `/var/lib/sentrybox/auth` and `/var/lib/sentrybox/sessions`
   with mode `0700`, owned by the runtime UID. Keep the parent root-private.
   Use the protected importer for `auth/google.json` with exactly
   `domain`, `clientId` and `clientSecret`. The registry `auth/machines.json`
   contains a JSON array of records with `id`, `client` and `digest` only.
   Compose mounts the entire auth directory read-only to allow atomic
   replacement. It stores session state separately at `/sessions/sessions.sqlite`.
   The display profile belongs to the session. Account preferences survive
   logout in a separate table in the same store. Recovery with an empty
   session store signs operators out and resets these preferences.
3. Issue a different credential per installation or process in the table
   below. The root-owned `/etc/sentrybox/probes` directory and its parent
   require mode `0700`. Use regular, singly linked, owner-only `0600` files
   with no symlinks. Probe headers contain exactly one Authorization bearer
   line with a final LF. The Compose credential contains the raw token and LF.
   Use `curl --disable --noproxy '*' --header @/protected/path` for header
   files. Never follow redirects, turn on tracing or pass the bearer in argv.
4. Run preflight on the exact image. It checks the Google configuration,
   authentication module, registry and the four local probe credentials
   without contacting Google. Confirm the authenticated clients below are
   ready and the [startup checks](operations.md#check-a-release-after-startup)
   pass before restoring access. On failure follow
   [isolated recovery](backup-and-recovery.md#isolated-intake-recovery).

### Client credentials

| Consumer | Listener and identity | Scope |
| --- | --- | --- |
| Browser | Operator, Google session | Operator access. Mutations need same-origin JSON and CSRF protection. |
| Compose healthcheck | Operator, `probe` ID `probe-operator`, `auth/probe-operator.token` | Readiness from inside the container. |
| Deployment and control scripts | Operator, `probe` ID `probe-operator`, `probes/probe-operator.header` | Separate digest for host readiness checks. |
| Release and relay startup | Worker, `probe` ID `probe-worker`, `probes/probe-worker.header` | Worker readiness. The dynamic relay user receives a copy through systemd `LoadCredential`. |
| Worker timer | Worker, separate `probe-worker` digest and `probe` ID `worker-selector` | Use distinct headers for `/health/ready` and `/health/probe-issue`. |
| Worker client | Worker, dedicated `worker` credential | [Five project-scoped reads](../../../reference/sentry-compatibility.md#private-read-api). |
| Monitor | Operator, `monitor` ID `monitor` in `probes/monitor.header` | Readiness and metrics. Issue a separate ID and token for each additional scraper. |
| Mac and Home Dev skills | Operator, distinct `skill` IDs in `~/.config/sentrybox-events/token` | Projects, operator issues, detail, export, [one Dot assignment by ID](../../../specification.md#dot-assignments) and explicitly authorized resolution. Only the configured human owner can assign an issue. |
| Vite proxy | Operator, dedicated `dev` ID | [Read-only development](../../../../CONTRIBUTING.md). |
| SDK clients | Public, DSN | Envelope submission for one project and environment. |

The worker selector returns the assigned project slug and the latest retained
issue ID. When `issueId` is null, skip that read and continue monitoring
readiness. No assigned project means the selector returns `403`. The selector
credential cannot read issues. Keep operator and worker credentials separate.

The provision-only `manage-ingest-key.mjs create-project` CLI cannot sign in
to Google. Use the signed-in dashboard with its separate grant for staging.
For API-managed production projects, use the [production API grant](protected-control.md#production-api-grant)
with an authorized Google session. For an explicitly approved local reservation,
use the [separate host procedure](onboard-application.md#provision-one-explicitly-approved-production-backend).
Never share a session, combine machine grants or forward Code Agent credentials
to SentryBox.

### Issue, rotate and revoke

Run `node scripts/admin/issue-machine.mjs` from the reviewed checkout with
Node 22.22.2 or later in the supported 22.x line. Use absolute paths in
protected directories owned by the account running that step. For example,
as the credential owner with fresh output paths, issue a deployment header
and a separate single-entry digest record. The example uses path variables
only. Keep the token and header with the client.

```bash
node scripts/admin/issue-machine.mjs --client probe --id probe-operator \
  --format header --output "$new_header_path" --record "$new_record_path"
```

Transfer just the record through protected storage to a runtime-owned
directory. As the registry owner import the record. If the root-private
parent prevents traversal, use a protected staging directory as that owner.
Under the deployment lock have root copy the current registry into staging,
apply one change there and atomically install the validated replacement in
the auth directory with the runtime owner and mode `0600`. Keep the prior
record until the replacement has been tested.

```bash
node scripts/admin/issue-machine.mjs --registry "$registry_path" --import-record "$new_record_path"
```

Use `--format token` for the Compose token and skill credentials. Atomically
install each staged file at its canonical path. Restart the relay service
after replacing its header so systemd refreshes the credential. Check the
replacement and unaffected clients before retiring the exact old record.

```bash
node scripts/admin/issue-machine.mjs --registry "$registry_path" --remove-record "$old_record_path"
```

Registry replacement takes effect on the next machine request. Require 401
with the retired credential and continued success for other clients. For
emergency revocation remove the affected record immediately. Keep new files
local unless explicitly enrolled through the reviewed Home Dev procedure.
Never put credentials, records, sessions or private deployment settings in Git.

## Bootstrap service credentials before installation

Before the first `install.sh` run, create the exact two-name credential file.
The installer fails closed and starts no service when this file is absent,
empty, malformed, or contains any extra name. Run this on Home Dev; it prompts on the terminal and never places either value
in a command argument, environment variable, repository file, or log:

```bash
sudo bash -c '
set -euo pipefail
credential_file=/var/lib/sentrybox/env
install -d -m 0700 /var/lib/sentrybox
read -r -s -p "CODE_AGENT_HMAC_DEV: " code_agent_hmac_dev
printf "\n" >&2
read -r -s -p "CODE_AGENT_HMAC_PROD: " code_agent_hmac_prod
printf "\n" >&2
[[ -n "${code_agent_hmac_dev}" && -n "${code_agent_hmac_prod}" ]]
temporary_file="$(mktemp "${credential_file}.XXXXXX")"
trap "rm -f -- \"${temporary_file}\"" EXIT
printf "CODE_AGENT_HMAC_DEV=%s\nCODE_AGENT_HMAC_PROD=%s\n" \
  "${code_agent_hmac_dev}" "${code_agent_hmac_prod}" >"${temporary_file}"
chown "$(id -u pbuchman):$(id -g pbuchman)" "${temporary_file}"
chmod 0600 "${temporary_file}"
mv -f "${temporary_file}" "${credential_file}"
unset code_agent_hmac_dev code_agent_hmac_prod
'
```

Do not add Sentry DSNs, a third name, blank values, or duplicate names. The
runtime UID/GID must retain access to this mode-`0600` regular file.

## Install the Caddy fragments

The canonical fragments are:

- `deploy/home-dev/caddy-sentrybox.caddy`
- `deploy/home-dev/caddy-sentrybox-maintenance.caddy`
- `deploy/home-dev/caddy-sentrybox-deploy.caddy`

Installation copies the normal ingest and deploy callback sources to these live
paths; the maintenance source stays in the protected control release until
a deployment or operator window activates it:

- `/etc/caddy/Caddyfile.d/sentrybox.caddy`
- `/etc/caddy/Caddyfile.d/sentrybox-deploy.caddy`

The Home Dev Caddyfile imports `/etc/caddy/Caddyfile.d/*.caddy`; it does not
import either source directly from the protected control directory. When
`sentrybox-deploy.service` runs the deployment transaction, only the live
`sentrybox.caddy` ingest fragment is temporarily replaced from the checked-in
maintenance fragment and then restored from `deploy/home-dev/caddy-sentrybox.caddy`.
The maintenance route returns `503` plus `Retry-After: 120` for both envelope
methods. The live deploy callback fragment remains unchanged.

For an operator change, run the complete change through the checked-in wrapper:

```bash
sudo /opt/sentrybox-control/current/deploy/home-dev/maintenance-window.sh -- /absolute/path/to/operator-command argument
```

The wrapper holds `/var/lib/sentrybox-deploy/deployment.lock`, installs the checked-in
maintenance fragment, validates the complete Caddy configuration before each
reload, and restores the normal fragment on success, command failure, or a
handled signal. The operator command must contain the complete transaction; do
not enter maintenance in one command and perform the change after its lock has
been released.

After the credential bootstrap completes, follow the
[protected control installation](protected-control.md) using the actual
private tailnet origin.

Then verify the installed live fragments before every reload:

```bash
sudo test -f /etc/caddy/Caddyfile.d/sentrybox.caddy
sudo test -f /etc/caddy/Caddyfile.d/sentrybox-deploy.caddy
sudo env \
  XDG_CONFIG_HOME=/var/lib/sentrybox-deploy/caddy-validation/config \
  XDG_DATA_HOME=/var/lib/sentrybox-deploy/caddy-validation/data \
  caddy validate --config /etc/caddy/Caddyfile
sudo systemctl reload caddy
```

The dedicated validation directories keep Caddy's internal-PKI validation
state in its private runtime directory.

## Bootstrap the first verified deployment

This service selects an approved release for an
[initialized database](project-configuration.md#database-prerequisite).
Before provisioning the bootstrap token, confirm that both reference projects
have their required keys and all manifest-managed projects are enabled.
If the database is missing or empty, stop for a separate initialization review.

Use a GitHub fine-grained personal access token scoped only to
`pbuchman/sentrybox`, with **Actions: read**. Provision it atomically as a
root-owned, mode-`0600`, singly linked regular file at the single fixed source
`/var/lib/sentrybox-deploy/bootstrap-github-token`. Never put the token in an
argument, environment variable, checkout, long-lived credential file, or log.
The complete parent directory chain must be root-owned with the exact modes
validated below.

```bash
# Provision in a history-disabled interactive root shell.
sudo -i
set +o history
set -o noclobber
umask 077
token_file=/var/lib/sentrybox-deploy/bootstrap-github-token
test ! -e "${token_file}" && test ! -L "${token_file}"
temporary="$(mktemp /var/lib/sentrybox-deploy/.bootstrap-github-token.XXXXXX)"
trap 'rm -f -- "${temporary}"' EXIT
read -rsp 'One-time GitHub Actions-read token: ' bootstrap_token
printf '\n'
printf '%s\n' "${bootstrap_token}" >|"${temporary}"
unset bootstrap_token
chown root:root "${temporary}"
chmod 0600 "${temporary}"
mv -f -- "${temporary}" "${token_file}"
trap - EXIT
exit

# Validate the fixed source and every parent without reading the token.
test "$(sudo stat -c '%a:%U:%G:%F' /)" = '755:root:root:directory'
test "$(sudo stat -c '%a:%U:%G:%F' /var)" = '755:root:root:directory'
test "$(sudo stat -c '%a:%U:%G:%F' /var/lib)" = '755:root:root:directory'
test "$(sudo stat -c '%a:%U:%G:%F' /var/lib/sentrybox-deploy)" = \
  '700:root:root:directory'
sudo test -f /var/lib/sentrybox-deploy/bootstrap-github-token
sudo test ! -L /var/lib/sentrybox-deploy/bootstrap-github-token
test "$(sudo stat -c '%a:%h:%U:%G:%F' \
  /var/lib/sentrybox-deploy/bootstrap-github-token)" = \
  '600:1:root:root:regular file'
```

With these prerequisites satisfied, start the first deployment.

```bash
sudo systemctl start sentrybox-deploy-bootstrap.service
sudo systemctl show sentrybox-deploy-bootstrap.service \
  --property=Result --value | grep -Fx success
sudo test ! -e /var/lib/sentrybox-deploy/bootstrap-github-token
sudo test ! -L /var/lib/sentrybox-deploy/bootstrap-github-token
```

The tool resolves current `main` against the canonical HTTPS repository, asks GitHub's
fixed `release-image.yml` workflow endpoint for an already-successful
`Release SentryBox Image` push run for exactly that SHA, writes the same
root-private request used by the webhook, and starts
`sentrybox-deploy.service`. The deploy service independently fetches and
verifies canonical `main` and the immutable image before any runtime change. The
source is removed only after the successful deployment consumes its request;
it remains available after a failure so the operator can diagnose and retry.
Revoke the provider token immediately after that success and local removal. It
is not a scheduled rotation credential and has no recurring use; create a new
one-time token only when another initial deployment is explicitly authorized.

The ingest fragment enforces a one-MiB edge limit and falls through to a fixed
`404` for UI, private API, exports, readiness, metrics, non-numeric project
paths, and every unlisted method. The deployment fragment applies the same body
limit and exposes no health or application route.

## Configure Cloudflare Tunnel

For the baseline deployment add these two public hostnames to the existing `home-dev` tunnel:

```text
errors.intexuraos.cloud        -> http://localhost:80
errors-deploy.intexuraos.cloud -> http://localhost:80
```

Keep the tunnel credential in its dedicated credential file; never place it in
a unit `ExecStart`, process argument, repository file, or diagnostic output.
Credential rotation is covered by `credential-rotation.md`.

Configure an edge rule for `errors.intexuraos.cloud` that permits only the
documented methods and anchored envelope/liveness paths. Configure a per-source
rate rule no looser than the SentryBox source budget and verify its response
does not expose a project or key. Caddy and the application remain the final
enforcement points even when an edge rule is absent or misconfigured.

Configure the two rules once for all current and future projects. Use the same
case-sensitive path condition in both rules on `errors.intexuraos.cloud`:

```text
(http.request.uri.path strict wildcard "/api/*/envelope/" and http.request.uri.path ne "/api//envelope/" and not (http.request.uri.path strict wildcard "/api/*/*/envelope/"))
```

[Cloudflare wildcards](https://developers.cloudflare.com/ruleset-engine/rules-language/operators/#wildcard-matching)
can match empty strings and slashes. The two exclusions keep the project ID
to a single nonempty segment. Caddy requires a numeric ID. SentryBox checks
the project, key and environment before accepting an event.

1. Apply **SentryBox ingest source budget** to `POST` on this path. Preserve
   the per-IP budget and block duration.
2. In **SentryBox public ingest boundary**, permit `POST` and `OPTIONS` on this
   path and `GET /health/live`. Block other requests to this hostname.

Confirm both rules cover all numeric project IDs. A new project requires
no Cloudflare edit. If Cloudflare returns an HTML `403` on delivery, check
for a stale list of individual paths.

These layers intentionally have distinct denial responses. A request sent
directly to the Caddy origin for an unlisted path or method receives the fixed
`404` described above. From the public Internet, the live Cloudflare edge rule
rejects unlisted `errors.intexuraos.cloud` traffic before it reaches Caddy and
returns `403`. The deployment hostname has no equivalent edge allowlist, so its
unlisted routes continue to reach Caddy and return `404`.

## Configure private Tailscale access

With SentryBox healthy on `127.0.0.1:8141`, run:

```bash
sudo /opt/sentrybox-control/current/deploy/home-dev/configure-tailscale.sh
```

This applies only:

```text
tailscale serve --bg --https=8443 http://127.0.0.1:8141
```

It verifies that Tailscale is online, reads back the persisted Serve mapping,
derives the current peer hostname from `Self.DNSName`, and probes private
readiness. If `ERROR_HUB_PRIVATE_ORIGIN` is present, the script also requires
that exact origin to match the current peer. It refuses to overwrite a
conflicting port `8443` mapping and rolls back a newly created mapping when
structural validation or readiness fails. Preserve existing Serve entries;
inspect the result after setup:

```bash
sudo tailscale serve status --json
```

Do not expose port `8141` through Caddy, Cloudflare, UFW, or a host-wide bind.

## Reach private Tailscale Serve from Code Workers

Workers without a Tailscale interface can use the optional Home Dev relay.
It accepts IPv6 TCP only at `[fd00:172:28::1]:8443` on `code-worker-br`, the
bridge for `code-worker-net`. The IntexuraOS host firewall must restrict this
ingress to the worker subnet `fd00:172:28::/64`. Install and validate that
firewall and the worker network before
[enabling the relay](protected-control.md#enable-the-worker-relay).

The relay forwards TCP to the local node's MagicDNS name on port `18442`.
That private Tailscale Serve mapping terminates TLS and forwards to the scoped
worker HTTP listener at `127.0.0.1:8142`. Keep `18442` private in the tailnet
policy and keep its upstream loopback-only.
The configured private HTTPS origin still supplies the request hostname,
TLS server name, and certificate name. The worker changes only its connection
address. The reference Compose setting
`ERROR_HUB_WORKER_PROJECT_SLUG=intexuraos-backend` limits worker reads to
that project's retained evidence across environments. An absent or unmatched
slug permits zero project reads.

Keep the worker network isolated from alternate paths to the operator
endpoint, including direct tailnet port `8443`, the operator's Compose
network and host loopback.
