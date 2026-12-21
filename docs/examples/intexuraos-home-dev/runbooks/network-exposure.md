# Network exposure

SentryBox separates ingestion, operators, workers and release automation. Do not collapse
them onto one listener or attach the application container to a public Docker
network.

| Surface | Address | Allowed operations |
| --- | --- | --- |
| Public ingest | `https://errors.intexuraos.cloud` | `POST|OPTIONS /api/{numericProjectId}/envelope/`, `GET /health/live` |
| Private application | Runtime `ERROR_HUB_PRIVATE_ORIGIN` on Tailscale HTTPS port `8443` | Google sign-in, UI, private API, exports, authenticated readiness and metrics |
| Worker | Private TLS relay to Tailscale Serve on port `18442` | Authenticated project-scoped MCP reads and worker health |
| Deployment callback | `https://errors-deploy.intexuraos.cloud` | `POST /github/workflow-run` only |

The public hostnames terminate TLS at Cloudflare Tunnel and reach Caddy over
Home Dev loopback HTTP. Tailnet ACLs restrict network access. Google verifies
membership in the configured Workspace domain at login. Each member has full
operator access to all projects, subject to existing safeguards such as the
separate project provisioning grant. Service clients use independent bearers.
Never proxy the login or callback through public ingest.

## Upgrade to authenticated operators

**Block cutover while any required client is unverified.** Stage the complete
release, clients and credentials before the maintenance window. Keep public
intake on the current runtime during rehearsal. Restrict operator and worker
ingress to acceptance clients before touching the live listeners. Pause old
monitor and worker checks until their authenticated replacements are ready.
The control installer starts the new monitor timer even during the upgrade.
It requires anonymous 401 responses on both private endpoints before using
its credential. Expect [monitor_auth_pending](operations.md) while access
is restricted or the legacy image is still serving anonymous responses.
Do not enable the relay or either Serve route against a legacy image.
If the [control installer](protected-control.md#enable-the-worker-relay)
defers the relay, leave it disabled until the authenticated image passes
local worker readiness. Then rerun the installer with `--enable-worker-relay`
before testing the worker path.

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
   without contacting Google. Verify unauthenticated and bad credentials
   return 401, a valid wrong-scope credential returns 403 and each allowed
   request works. Verify Compose health, the monitor, both installed skills,
   the actual worker and any external scrapers. Exercise a public SDK event
   and check persistence. Restore access only after the full matrix passes.
   On failure follow [isolated recovery](backup-and-recovery.md#isolated-intake-recovery).

### Consumer acceptance matrix

| Consumer | Listener and identity | Required check |
| --- | --- | --- |
| Browser dashboard and links | Operator, Google session | Sign in, open a deep link, read an issue, download, perform an authorized mutation with same-origin JSON and CSRF, then verify logout invalidates access. |
| Docker Compose healthcheck | Operator, `probe` ID `probe-operator`, `auth/probe-operator.token` | Node reads the mounted file inside the container. `GET /health/ready` returns 200. |
| Deploy, rollback, reload, provision fencing, production launcher, control-only verification and Serve setup | Operator, `probe` ID `probe-operator`, `probes/probe-operator.header` | Use a second digest for the same ID. `GET /health/ready` returns 401 anonymously and 200 authenticated. Legacy control-only checks cannot authorize a pre-auth release. |
| Release worker check and relay startup | Worker, `probe` ID `probe-worker`, `probes/probe-worker.header` | Verify `GET /health/ready` on loopback and through TLS. The dynamic relay user receives its copy through systemd `LoadCredential`. The relay transports TLS unchanged. |
| IntexuraOS worker probe timer | Worker, separate `probe-worker` digest for readiness and `probe` ID `worker-selector` for selection | Verify the timer can load its own protected headers. Check `GET /health/ready` with the readiness header and `GET /health/probe-issue` with the selector header. Require HTTP 401 anonymously and HTTP 403 with the other header on each route. |
| IntexuraOS MCP | Worker, `worker` with a dedicated ID such as `worker-mcp` | Check the five compatibility GET routes for project, issue, events, latest event and event by ID using the pinned client. Require cross-project denial and no export. A placeholder bearer blocks cutover. |
| Monitor and any dashboard scraper | Operator, `monitor` ID `monitor` in `probes/monitor.header` for the timer, a separate ID and token for each additional scraper | Require anonymous 401 on both `GET /health/ready` and `GET /metrics`, then authenticated 200 with the actual client. Dashboard links use the browser session. Grafana Explore links alone require no SentryBox bearer. |
| Mac and Home Dev skills | Operator, `skill` with distinct installation IDs | Install each token at `~/.config/sentrybox-events/token`. Test GET on projects, operator issues, detail and export, then an explicitly authorized conditional POST to resolve a disposable group. |
| Optional Vite proxy | Operator, dedicated `dev` ID | Pin `SENTRYBOX_DEV_API_TARGET` in the protected `origin` file beside `SENTRYBOX_DEV_TOKEN_FILE`. Verify permitted GET or HEAD reads and denied writes. |
| Packaged verifier, standalone and preview | Disposable storage | The verifier exercises Google mode with fictional machine credentials and the starter browser under `local`. Starter and preview stay isolated on loopback. Never point them at Home Dev data. |
| SDK clients | Public, DSN | Check anonymous `GET /health/live`, CORS and DSN-authenticated envelope intake without any private credential. |

The timer selects the MCP verification target on the Google-profile worker
listener. `GET /health/probe-issue` returns the configured worker project slug in
`project` and the most recently seen retained issue in `issueId` as a positive
integer. `issueId` is `null` when the assigned project has no retained issues.
Skip the issue check in that case and continue checking readiness. The endpoint
uses the configured scope and returns HTTP 403 when no project is assigned.
Use the separately scoped `worker` credential for MCP reads. Replace the timer's
operator issue-list lookup before enabling the Google profile.

The provision-only `manage-ingest-key.mjs create-project` CLI cannot sign in
to Google. Use the signed-in dashboard with its separate grant for staging.
For production use the authorized host procedure. The old
`verify-code-agent-flow.mjs` requires anonymous issue and event reads plus a
resolve mutation. Keep it disabled on Home Dev. Verify evidence in the
signed-in console and use the approved skill workflow for an explicitly
requested resolution. If automation depends on either legacy workflow,
migrate and test that dependency before switching. Never share a session,
combine machine grants or forward Code Agent credentials to SentryBox.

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

Run the bootstrap once on a new host:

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
one-time token only when another fresh-host bootstrap is explicitly required.

The ingest fragment enforces a one-MiB edge limit and falls through to a fixed
`404` for UI, private API, exports, readiness, metrics, non-numeric project
paths, and every unlisted method. The deployment fragment applies the same body
limit and exposes no health or application route.

## Configure Cloudflare Tunnel

Add exactly these public hostnames to the existing `home-dev` tunnel:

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

Read both rules back and [verify delivery](onboard-application.md#two-environments-through-the-private-api)
with a synthetic event for each environment. A project created through the
private API should receive events without a Cloudflare edit. If Cloudflare
returns an HTML `403` on delivery, check for a stale list of individual paths.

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
address. For example, from a disposable worker on `code-worker-net`:

```bash
curl --disable --noproxy '*' --fail --silent --show-error --max-time 8 \
  --header "@/run/credentials/probe-worker.header" \
  --connect-to 'example-node.example-tailnet.ts.net:8443:[fd00:172:28::1]:8443' \
  https://example-node.example-tailnet.ts.net:8443/health/ready
```

Use the real private origin in both hostname positions. Mount only the
disposable probe's own header at the example path. Require the worker
probe to return `{"role":"worker","status":"ready"}`. Run the pinned MCP
`get_issue_details` and `search_issue_events` against a known fixture issue
in the assigned project. The reference Compose setting
`ERROR_HUB_WORKER_PROJECT_SLUG=intexuraos-backend` permits that project's
retained evidence across its environments. Every accepted worker credential
is limited to this scope. A standalone deployment enables its worker listener with
`ERROR_HUB_WORKER_PORT` and can set `ERROR_HUB_WORKER_HOST` (default loopback).
An absent or unmatched project slug permits zero project reads.

Through the same connection with the MCP bearer, require HTTP 403 from
`/api/export` and `/api/issues`. Require 404 for a known unrelated issue
and its project in the compatibility API. Verify operator export and UI on the direct operator
tailnet endpoint. Repeat connection denial checks through IPv4 and from
outside the worker bridge. Keep the worker network isolated from alternate
paths to the operator endpoint, including direct tailnet port `8443`, the
operator's Compose network and host loopback.

## Boundary acceptance

From a normal Internet client, verify:

```bash
curl -fsS https://errors.intexuraos.cloud/health/live
curl -sS -o /dev/null -w '%{http_code}\n' \
  https://errors.intexuraos.cloud/api/issues                 # 403 (Cloudflare edge)
curl -sS -o /dev/null -w '%{http_code}\n' -X GET \
  https://errors.intexuraos.cloud/api/1/envelope/            # 403 (Cloudflare edge)
curl -sS -o /dev/null -w '%{http_code}\n' \
  https://errors-deploy.intexuraos.cloud/health/live         # 404
curl -sS -o /dev/null -w '%{http_code}\n' -X GET \
  https://errors-deploy.intexuraos.cloud/github/workflow-run # 404
curl -sS -D - -o /dev/null -X POST \
  -H 'Content-Type: application/json' --data '{}' \
  https://errors-deploy.intexuraos.cloud/github/workflow-run
# 400 plus x-sentrybox-deploy-handler: workflow-run-v1; no deployment starts
```

Use a disposable key for CORS and body-size tests. A configured browser origin
must receive a successful preflight, a lookalike origin must receive `400`, and
a body over one MiB must be rejected without an event or outbox row.

From an allowed tailnet client, open the private origin and verify the UI,
private API, export, readiness, and metrics. From a client outside the tailnet,
the private MagicDNS/Tailscale address must not be reachable.

For installations using the worker relay, also complete the disposable-worker
checks in [Reach private Tailscale Serve from Code Workers](#reach-private-tailscale-serve-from-code-workers).
