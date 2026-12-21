# Project configuration

SentryBox supports multiple applications and projects. Every configured
project/environment pair receives its own Sentry-compatible DSN, so another
application does not need to share an IntexuraOS project. Verify that
application's SDK, version, Envelope shape, and default transport before treating
a DSN change as sufficient; the current evidence boundary is recorded in the
[compatibility matrix](../../../reference/sentry-compatibility.md).

## Database prerequisite

Before the first Home Dev release, the SQLite database must already contain
the two reference projects and four environment-bound keys below. Preserve
any additional bindings required by the selected profile. Admin validation
requires every manifest-managed project to be enabled. For `home-dev-mixed`,
preflight also checks that both reference projects are enabled and each has
separate `dev` and `prod` keys.

- If the database exists, [preflight](../../../../deploy/home-dev/preflight.sh)
  checks its integrity and project/key counts. An empty database fails.
- If the file is absent, creating tables at startup still leaves the
  [ingest check](../../../../deploy/home-dev/database-operations.mjs) without
  an enabled project. The [deployer](../../../../deploy/home-dev/deploy.sh)
  requires that check before writing `current.env`. Commands that rely on
  this file cannot initialize the database for the first release.

**Stop if the database is missing, empty or unverified.** Initializing an
empty host requires a separate review of database creation, project bindings
and secure DSN delivery. Do not create `current.env` manually, bypass health
checks or seed an existing installation again. For an additional application
on an initialized deployment, follow [onboarding](onboard-application.md).

## Bundled Home Dev sample configuration

The non-secret manifest at
`deploy/home-dev/config.example.json` is mounted read-only in the container as
`/run/config/sentrybox-projects.json`. It defines exactly this matrix:

| Project | Project ID | Environment | Browser origin |
| --- | ---: | --- | --- |
| `intexuraos-backend` | 1 | `dev` | `http://localhost:3000`, `https://dev.intexuraos.cloud` |
| `intexuraos-backend` | 1 | `prod` | `https://intexuraos.cloud` |
| `intexuraos-web` | 2 | `dev` | `http://localhost:3000`, `https://dev.intexuraos.cloud` |
| `intexuraos-web` | 2 | `prod` | `https://intexuraos.cloud` |

Each record has `forwarding.mode` set to `disabled` and `forwarding.secretRef`
set to `null`. Keep those settings for this deployment. An explicit opt-in on a
separate migration deployment sends the original unredacted Envelope bytes to
the legacy Sentry project selected by the configured DSN secret reference. See
the [migration shadow forwarding contract](../../../specification.md#migration-shadow-forwarding)
for the setting and destination details.

Each record also binds one environment to one Code Agent destination.
Development and production use different Code Agent HMAC references. All Code
Agent destinations start in `disabled` mode.
The single HTTP exception is the exact local Vite origin
`http://localhost:3000`, and it is valid only on development keys. Production
keys and localhost lookalikes remain invalid.

## Runtime configuration

The mode-`0600` file `/var/lib/sentrybox/env` must contain the two required
HMAC values. Use the [credential bootstrap](network-exposure.md#bootstrap-service-credentials-before-installation)
only for initial setup. Keep credentials and DSNs out of Git, logs,
command arguments and chat. The control installer does not create projects
or issue DSNs.

For links to matching logs, put the credential-free HTTPS Grafana Explore
URL on the second line of `/var/lib/sentrybox-deploy/runtime.env`. Keep the
required reference list on the first line.

```dotenv
ERROR_HUB_REQUIRED_SECRET_REFERENCES=CODE_AGENT_HMAC_DEV,CODE_AGENT_HMAC_PROD
ERROR_HUB_GRAFANA_EXPLORE_URL=https://<grafana-stack-host>/explore?orgId=1&datasource=<loki-datasource-uid>
```

The file remains root-owned, mode `0600`, and singly linked. SentryBox uses a
field-bounded LogQL identifier filter so the same locator works for Home Dev
PM2 text lines and structured production lines. The `datasource` parameter is
configuration input; SentryBox converts it to Grafana's versioned `panes`
deep-link format together with the exact query and time range.

## Validate an existing deployment

The commands below assume a committed release with `current.env`, a healthy
running service and the bundled Home Dev manifest. Run them from
`/opt/sentrybox-control/current/deploy/home-dev`. Use this validation when
both environments have delivery disabled. For live delivery, use the
environment-specific checks and recorded baseline in the next section.

```bash
sudo docker compose --env-file /var/lib/sentrybox-deploy/current.env exec -T sentrybox node \
  scripts/admin/validate-project-config.mjs \
  --database /data/error-hub.sqlite \
  --config /run/config/sentrybox-projects.json \
  --webhook-mode disabled
```

The validation checks project identity, environment binding, unique 32-byte
key hashes, exact CORS origins, disabled forwarding with no reference, and
disabled webhook state. It never emits a hash or DSN.

## Enable Code Agent delivery

Do this only after the Code Agent reservation fix and steady-state readiness
have been verified. Put the following steps in one root-owned, mode-`0700`
operator script under `/run`; the script must not enable shell tracing or print
a credential. Execute it with an explicit UTC baseline while the checked-in
maintenance wrapper owns the deployment lock:

```bash
baseline="$(date -u +%Y-%m-%dT%H:%M:%S.000Z)"
sudo /opt/sentrybox-control/current/deploy/home-dev/maintenance-window.sh -- \
  /run/sentrybox-enable-code-agent-dev "${baseline}"
```

The operator script starts with the baseline guard below, so every later
command reads the same positional argument:

```bash
#!/usr/bin/env bash
set -euo pipefail
baseline="${1:?UTC baseline is required}"
[[ "${baseline}" =~ ^[0-9]{4}-[0-9]{2}-[0-9]{2}T[0-9]{2}:[0-9]{2}:[0-9]{2}\.000Z$ ]]

source /opt/sentrybox-control/current/deploy/home-dev/common.sh
error_hub_read_state "${error_hub_current_state}"
private_origin="${ERROR_HUB_STATE_PRIVATE_ORIGIN}"
service_recovery_required=0

recover_service() {
  local exit_status=$?
  local recovery_status=0
  trap - EXIT
  set +e
  if (( service_recovery_required == 1 )); then
    systemctl start sentrybox.service || recovery_status=70
  fi
  systemctl is-active --quiet sentrybox.service || recovery_status=70
  error_hub_probe_ready "${private_origin}" || recovery_status=70
  if (( recovery_status != 0 )); then
    printf 'SentryBox could not be recovered before leaving maintenance.\n' >&2
    exit_status="${recovery_status}"
  fi
  exit "${exit_status}"
}
trap recover_service EXIT
```

Remove the `/run` script after the validated transition. Its operations, in
this exact order, are:

1. Set `service_recovery_required=1` before running
   `systemctl stop sentrybox.service`. The conservative flag makes the EXIT trap
   restart and probe the service even when the stop fails or is interrupted; a
   redundant start is safe.
2. Confirm the mode-`0600` credential file still contains exactly
   `CODE_AGENT_HMAC_DEV` and `CODE_AGENT_HMAC_PROD`, without printing either
   value. Confirm the first line of `/var/lib/sentrybox-deploy/runtime.env` is
   exactly `ERROR_HUB_REQUIRED_SECRET_REFERENCES=CODE_AGENT_HMAC_DEV,CODE_AGENT_HMAC_PROD`.
   Preserve any second `ERROR_HUB_GRAFANA_EXPLORE_URL` line byte-for-byte. This
   file is the persistent source used by normal starts, deployments, and
   rollbacks; do not export values only in an interactive shell.
3. Start a one-off container with the same data/config mounts and run the
   transition with that same baseline argument:

```bash
sudo docker compose --env-file /var/lib/sentrybox-deploy/current.env run --rm --no-deps sentrybox node \
  scripts/admin/generate-project-config.mjs \
  --database /data/error-hub.sqlite \
  --config /run/config/sentrybox-projects.json \
  --environment dev \
  --enable-code-agent-at "${baseline}"
```

4. Start `sentrybox.service`; only after that command succeeds, set
   `service_recovery_required=0`. Then validate development as live against the
   same baseline and production as disabled before the operator script exits:

```bash
sudo docker compose --env-file /var/lib/sentrybox-deploy/current.env exec -T sentrybox node \
  scripts/admin/validate-project-config.mjs \
  --database /data/error-hub.sqlite \
  --config /run/config/sentrybox-projects.json \
  --environment dev \
  --webhook-mode live \
  --enabled-at "${baseline}"

sudo docker compose --env-file /var/lib/sentrybox-deploy/current.env exec -T sentrybox node \
  scripts/admin/validate-project-config.mjs \
  --database /data/error-hub.sqlite \
  --config /run/config/sentrybox-projects.json \
  --environment prod \
  --webhook-mode disabled
```

The transition changes exactly the two destinations in the selected
environment and is atomic. Production remains disabled during the dev phase.
Repeat with `--environment prod` and a new production baseline only at the
production cutover. A missing HMAC reference makes readiness return `503`.
The maintenance wrapper restores the normal checked-in route only after the
operator script exits and does so even when the script fails. The operator
script's EXIT trap must remain installed for the whole transaction; it retries
the service start and verifies private readiness before control returns to the
wrapper.

## Disable Code Agent delivery

For rollback, use the same maintenance window and atomically clear only the
selected environment's live destination fields:

```bash
sudo docker compose --env-file /var/lib/sentrybox-deploy/current.env run --rm --no-deps sentrybox node \
  scripts/admin/generate-project-config.mjs \
  --database /data/error-hub.sqlite \
  --config /run/config/sentrybox-projects.json \
  --environment dev \
  --disable-code-agent-at 2026-07-28T15:00:00.000Z
```

Keep both HMAC values and their two-name runtime reference list in place: they
are the steady-state credential contract. Then start the service and validate it
with `--environment dev --webhook-mode disabled`.

## Environment binding

A dev DSN accepts only its assigned environment. An otherwise valid event
using that key with `environment=prod` returns `400` and leaves occurrences
and deliveries unchanged. Forwarding is disabled for every bundled key.
See the [local ingest tests](../../../../apps/server/src/ingest/route.test.ts).
