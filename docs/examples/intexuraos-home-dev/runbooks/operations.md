# Home Dev operations

## Check a release after startup

1. Confirm the [approved image and installed control revision](protected-control.md#identify-the-approved-image).
   Preflight checks the actual configuration, credentials, project bindings,
   available space, ports and existing database integrity. Deployment places
   intake in maintenance and captures the [rollback checkpoint](backup-and-recovery.md#pre-deployment-snapshot)
   before starting Compose.
2. After startup, the [deployer](../../../../deploy/home-dev/deploy.sh) checks
   authenticated operator and worker readiness, public liveness and loopback
   ingest. It restores normal Caddy routing and checks public HTTPS ingest.
   Each ingest check uses a temporary key on the first enabled project with
   forwarding and webhook delivery disabled. It verifies one stored event
   and a suppressed webhook transition, then removes the synthetic issue and key.
   Keep the probe's `deployment-health` environment out of mobile subscriptions.
   [Mobile alerts](../../../../apps/server/src/storage/issue-repository.ts)
   are recorded independently of webhook suppression.
   A project's receipt indicator can therefore change even without a client
   submission. Do not send an extra error to a customer project.
3. Only after these checks and checkpoint finalization does the deployer
   replace `current.env`. Confirm the running image matches the approved
   digest, the service is healthy and normal routing is active.
   Run the monitor below and check storage, retention and delivery alerts.
   Use authorized read-only access to confirm the console can display the
   issue list and existing detail where available.
4. If the candidate fails before commit, the deployer attempts to stop a
   failed first release or roll back an upgrade. A successful rollback still
   means the requested release failed. If both rollback attempts fail, the
   deployer keeps the previous committed state and requests candidate shutdown.
   Preserve pending markers and [verify maintenance routing and candidate shutdown](backup-and-recovery.md#failed-automatic-recovery)
   before proceeding.

Report only the release SHA, workflow attempt, approved digest, control
revision, timestamps and check outcomes. Keep private hostnames, identifiers
from issues or events, credentials, screenshots and response bodies out of
the report. Do not export evidence or mutate issues for a deployment check.

## Monitor the running service

Run the Home Dev operational check from the protected control release as root:

```bash
sudo /opt/sentrybox-control/current/deploy/home-dev/monitor.sh
```

The installed `sentrybox-monitor.timer` runs this check every five minutes,
with a bounded 30-second randomized delay. The oneshot service writes only to
the host journal and has no separate log file. This is a monotonic timer: it
starts two minutes after boot and does not replay checks missed while the host
was down. The command exits `0` only when
all checks are healthy. It exits non-zero for an alert and sends a structured
record to the host journal with
`SENTRYBOX_COMPONENT=operations`, `SENTRYBOX_CHECK=home_dev`, and a sanitized
`SENTRYBOX_ALERTS` value. This is the private operator alert surface: inspect
it only on the Home Dev host or through an already-authorized private journal
reader. Do not copy event payloads, DSNs, HMACs, tokens, or downloaded exports
into tickets, chat, or journal fields.

Inspect the latest check without asking it to render application data:

```bash
sudo journalctl --output=json --since '26 hours ago' \
  | jq -c 'select(.SENTRYBOX_COMPONENT == "operations" and .SENTRYBOX_CHECK == "home_dev")'
```

The monitor reads only the private Tailscale `/health/ready` and `/metrics`
endpoints, root-private operational state under `/var/lib/sentrybox-deploy`,
and checkpoint file metadata under `/var/lib/sentrybox/backups`. Each run
requires anonymous HTTP 401 on **both** endpoints before sending the
protected monitor header to either. An unexpected status, redirect or
transport failure raises `monitor_auth_pending`, ends the check and leaves
the counter baseline unchanged. This can occur while a new control release
is monitoring a legacy runtime. Keep private ingress restricted and verify
both anonymous denials before checking the authenticated monitor. An invalid
local header raises `monitor_credential_invalid`.

After these checks the monitor alerts for:

- failed readiness;
- physical data above `4.5 GiB` (`4,831,838,208` bytes);
- physical data at or above `4.75 GiB` (`5,100,273,664` bytes), where ingest
  must be disabled by the runtime;
- a failed latest retention run or any dead-letter webhook;
- unavailable or oversized private metrics (responses are capped at `256 KiB`);
- a delta of two or more application-generated `429` or `503` ingest
  responses since the previous five-minute observation; and
- a failed or unavailable local retained-snapshot scrub, a scrub result older than 26
  hours, or a result future-dated by more than five minutes; and
- failed restore attempts or a restore still marked running after 45 minutes, missing or mismatched checkpoint
  validation, or a successful restore test older than 35 days or future-dated
  by more than five minutes.

The application counters do not include `429` or `503` responses generated at
the Caddy or another proxy edge. The monitor stores the prior application
counter values and observation timestamp atomically in a root-owned, mode
`0600`, singly linked file. Its first observation establishes a baseline;
counter decreases are treated as runtime resets, and gaps over ten minutes
re-establish the baseline rather than accumulating an unbounded total.
The latest-retention gauge likewise prevents an old failure from keeping the
check failed after a later retention run succeeds.

The committed local rollback checkpoint has no external backup target.
The daily scrub publishes `backup.state` with its result, timestamp and sealed
file identity. Its systemd success hook triggers an isolated restore test of
the replacement. The monitor reports the checkpoint's data age separately
from the last scrub, the latest restore attempt and the last successful
restore. A later failure raises `restore_test_failed`. A replacement raises
`restore_test_unverified` until its own restore test succeeds.
The journal reports an unknown data age for legacy checkpoints.

## Response sequence

1. Keep the failing journal record and its timestamp; it contains only the
   sanitized alert names needed for triage.
2. For readiness or ingest-disabled alerts, pause changes and inspect the
   private health and metrics endpoints from the tailnet. Do not expose either
   endpoint publicly to make diagnosis easier.
3. For retention, dead-letter, or repeated-response alerts, inspect the
   private UI and the existing private Code Agent workflow. Treat a dead-letter
   as a delivery incident rather than retrying it by copying a webhook body.
4. For backup or restore alerts, follow
   [backup and recovery](backup-and-recovery.md). A failed restore test must
   not be "fixed" by writing its success marker or restoring over live data.
5. Before closing an incident, re-run the monitor and require exit code zero
   and `SENTRYBOX_ALERTS=none`.

## Journal hygiene

The operational check intentionally sends fixed metadata only: message,
priority, component, check name, and alert names. It must never emit an event
payload, DSN, HMAC, token, downloaded export, request body, URL containing a
credential, or raw response body.
