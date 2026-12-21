# Backup and recovery

## Current Home Dev state

Home Dev has no configured external backup target, external backup mount, or
backup transport. The daily job re-applies the 23-day retention profile to
`predeploy.sqlite` under the deployment lock. It exits zero when the local
scrub succeeds and records the external backup posture as `disabled_degraded`.

Inspect the explicit degraded state:

```bash
sudo systemctl start sentrybox-backup.service
sudo systemctl status --no-pager sentrybox-backup.service
sudo journalctl -u sentrybox-backup.service --since today --no-pager
```

The application remains available when this independent oneshot service fails.
The operational monitor treats a local scrub result older than 26 hours, or
future-dated by more than five minutes, as an operational alert.
Do not represent disaster recovery as ready until an encrypted external target,
checksum verification, seven daily generations, and the 23-day backup scrub are
implemented and restore-tested.

## Login outages and revocation

A Google outage blocks new logins. Existing sessions, authenticated service
clients and public ingestion operate locally. Leave the Google profile and
the network restrictions in place. Check local readiness and public delivery
separately. Recover the private Google configuration through its protected
source. Revalidate it with the intended image before restarting.

The server checks Workspace membership at login. A departing member's
existing session may remain valid for seven idle days or thirty days from
issue. For immediate removal, restrict private ingress, complete Workspace
offboarding and invalidate **all** operator sessions from an authorized
host shell. Use the reviewed checkout on stdin and the running container's
runtime UID. This command consumes no token or cookie argument.

```bash
sudo docker compose \
  --file /opt/sentrybox-control/current/deploy/home-dev/compose.yaml \
  --env-file /var/lib/sentrybox-deploy/current.env \
  exec -T sentrybox node --input-type=module - \
  < scripts/admin/revoke-sessions.mjs
```

Require a successful command and 401 from a previously signed-in browser
on an API request. Let outstanding login transactions expire (ten minutes)
under isolation or clear them with a controlled runtime restart. Verify a
removed account cannot sign in again before reopening access. Revoke
compromised machine credentials [individually](network-exposure.md#issue-rotate-and-revoke).

The event backup mounts only the data directory and backup staging.
Exclude the session directory, SQLite sidecars, Google file, machine registry
and client credentials from event backups. Restore event data through the
reviewed recovery procedure. Provision a fresh empty runtime-owned `0700`
sessions directory, recover current protected configuration separately and
require fresh login. Never restore a session store or a revoked credential.
A host snapshot does not imply these new files are enrolled.

## Isolated intake recovery

First restrict both operator and worker ingress. Stop the worker relay
socket and service and restrict both Serve ports to approved recovery paths.
Hold automated deployments and reboots during manual recovery. Keep working
public intake in service. Ordinary rollback checks the target image and
credentials before changing the running service. Pre-auth images cannot
start through normal rollout, reload or rollback.

If automatic reconciliation fails, preserve pending markers and
[verify maintenance routing and candidate shutdown](#failed-automatic-recovery)
before proceeding. Under the deployment lock, the following command can
resume **intake only** from the last committed pre-auth image in
`current.env`. Use it only with an outstanding deployment
recovery marker, after verifying that no other process writes the live
database. Check that the committed digest is the intended prior image.
The command refuses an active Compose service, incompatible live schema,
invalid project bindings or an authentication-capable image.

```bash
sudo /opt/sentrybox-control/current/deploy/home-dev/rollback.sh --intake-only
```

The temporary container publishes only `127.0.0.1:8140`. The legacy private
listener is confined to its own container loopback. There is no worker
listener, login state or project provisioning mount. It uses live SQLite
and the existing delivery credentials. It verifies the listener bindings,
public liveness and synthetic persistence before restoring normal Caddy
intake. Confirm public delivery from existing traffic and keep both private paths
unreachable. If any check fails, keep ingress restricted, preserve
the live database and repair forward with a compatible image.

Recovery leaves the committed release, provisioning fence and pending marker
in place. The container has no automatic restart. Keep deployment triggers
on hold until the repaired digest and authenticated clients are verified.
Before scheduling a switch, determine whether project creation was ever
initialized. A failed switch can leave a paused row in SQLite. An ordinary
deployment will reject that pause. **Keep intake running** and follow the
[separate recovery procedure](#forward-recovery-with-initialized-provisioning)
if the row exists or the evidence is inconclusive.

Only when project creation has never been initialized, prepare a fresh
approved release and arrange a controlled window before running this command.
It takes the deployment lock, checks the pending marker and live database,
requires an absent provisioning row and verifies the running recovery
container's image and label. It then applies maintenance routing and stops
that container by ID. Never substitute a direct Docker stop.

```bash
sudo /opt/sentrybox-control/current/deploy/home-dev/rollback.sh --stop-intake
```

On refusal verify public delivery and keep triggers held. After a successful
stop, follow the normal signed release procedure under isolation. If the
switch fails, recheck eligibility for `--intake-only` before restarting it.
Verify public delivery, private 401 responses, authenticated probes, worker
scope and real sign-in before restoring normal ingress. A successful normal
deployment clears the pending marker.

### Forward recovery with initialized provisioning

This case requires a separately reviewed and authorized repair. Leave
isolated intake in service during review. It has neither the grant nor the
mounted manifest needed to reopen project creation.

1. With deployments held, inspect the committed release, pending marker,
   live schema and provisioning state under the deployment lock. Establish
   ownership of the failed transition and verify the prior manifest digest
   and complete stored bindings. Keep the transition ID local. If any proof
   is missing, preserve the fence and continue isolated intake.
2. Require a compatible, approved authenticated release. The repair must
   preserve the pause through the switch, validate the actual mounted
   manifest and grant, and include a return to public intake on failure.
   The ordinary deploy script cannot take over that transition. Do not
   reset the row, restore an older checkpoint or bypass release approval.

3. Only the approved repair may interrupt intake. Once the new release is
   committed and healthy, verify public SDK persistence and authenticated
   private probes. Follow [paused project-creation recovery](protected-control.md#recover-a-paused-project-creation-fence)
   inside that exact container. Preserve the fence if the grant or proof
   is missing. Require private client acceptance before reopening ingress.

## Pre-deployment snapshot

For rollback to a control release that predates the worker relay, follow the
[relay removal procedure](protected-control.md#roll-back-to-control-without-the-worker-relay)
before running the earlier installer.

Before switching the runtime, deployment captures SQLite through its online
backup API using the digest of the running release. Each attempt has a private
directory under `/var/lib/sentrybox/backups/`. When a previous release and live database
exist, deployment requires a nonempty `predeploy.sqlite` that is not a
symlink. Migrations run at actual application startup. A write or migration
failure may first appear during that switch. Review the
[schema 11 and 12 upgrade warnings](../../../specification.md#6-grouping-and-issue-lifecycle)
before deploying.

The deployment publishes the candidate digest and its rollback generation in
one atomic replacement of `/var/lib/sentrybox-deploy/current.env` after health,
public ingest and retention checks pass. Its `ERROR_HUB_ROLLBACK_GENERATION`
names the directory containing `previous.env`, `predeploy.sqlite` and the
checkpoint capture time. A first deployment has an `initial-release` marker.
Older control releases use fixed `previous.env` and `predeploy.sqlite` paths
until the first successful deployment with generation tracking.

The rollback window lasts until the next successful deployment. A failed
preflight leaves the committed generation available. Retention finalization
and daily scrubs use the checkpoint's source image. The 23-day event limit
applies to the retained checkpoint. After a failed runtime switch, a captured
checkpoint from that attempt is also retained in `backups/failed-release/`
until the next successful deployment or superseding failed runtime switch.

To roll back, run the installed control script as root:

```bash
sudo /opt/sentrybox-control/current/deploy/home-dev/rollback.sh
```

A compatible runtime rollback keeps the live database and its writes received
after capture. A schema newer than the target, detected corruption, or an
inconclusive probe blocks rollback before it changes routing, stops a healthy
app, or restores a checkpoint. Preserve SQLite and use a compatible forward
repair when the previous image cannot open it. A schema 11 runtime, for
example, cannot open a schema 12 database.

A checkpoint is still useful for a separately authorized disaster recovery
decision. Restoring it would discard changes after capture, including events,
issue updates, and project/key or provision receipt changes. That loss is not a
deployment rollback or a project-creation recovery option.

## Failed automatic recovery

Normal routing resumes before the public ingest check and checkpoint
finalization. If either fails, the deployer tries to reapply maintenance
routing. With `deploy-routing.pending` present, the systemd post-stop hook
tries again, even after forced termination. Both attempts can fail even
when the deployer reports that maintenance routing was retained.

Preserve all pending markers. Before proceeding, confirm that the candidate
has stopped and that Caddy returns HTTP `503` with `Retry-After: 120` for an
Envelope `OPTIONS` request. If either check fails or is inconclusive, stop
and have the operator secure intake and verify shutdown before retrying.

## Isolated restore validation

The monthly timer and each successful daily scrub trigger
`sentrybox-restore-test.service`. It selects the committed checkpoint and
the immutable digest associated with it. The script copies the checkpoint
under the deployment lock, then releases that lock for the isolated test.
Only the copy is mounted in the restore container.

On the copy, the checkpoint runtime verifies SQLite integrity, rejects a database
newer than the runtime, executes its real migrations with checksum validation,
runs the real initial retention sweep, then verifies integrity, the exact
migration version, and reads of the core project, issue, event, and webhook
tables. The container has no network or secrets. Its named container and the
entire bounded temporary tree are removed after success, failure, or signal.

Run and inspect the restore test:

```bash
sudo systemctl start sentrybox-restore-test.service
sudo systemctl status --no-pager sentrybox-restore-test.service
sudo journalctl -u sentrybox-restore-test.service --since '35 days ago' --no-pager
sudo systemctl list-timers \
  sentrybox-backup.timer sentrybox-restore-test.timer --no-pager
```

Success is the journal message `Pre-deployment SentryBox backup passed restore
validation.` A failure is a recovery-readiness incident; never overwrite the
live database with an unvalidated snapshot.

The protected `restore-test.attempt` record contains the latest attempt time,
result and observed checkpoint identity. `restore-test.success` retains the
last successful restore, even when a later attempt fails. The monitor compares
these identities with the actual sealed file and reports a failed attempt on
its next run. Replacing the checkpoint requires a fresh restore check.
`SENTRYBOX_SNAPSHOT_DATA_AGE_SECONDS` reports age since the online capture
began. A scrub does not advance that capture time. Legacy checkpoints report
`unknown` because their original data time is unavailable.

## Installation verification

`install.sh` refuses to enable the timers unless `backup.sh`, `monitor.sh`, and
`restore-test.sh` are regular executable files. It runs `systemd-analyze verify`
over the runtime, deployment, backup, monitor, and restore units before reloading
systemd.

```bash
sudo systemd-analyze verify \
  /etc/systemd/system/sentrybox.service \
  /etc/systemd/system/sentrybox-deploy.service \
  /etc/systemd/system/sentrybox-backup.service \
  /etc/systemd/system/sentrybox-backup.timer \
  /etc/systemd/system/sentrybox-monitor.service \
  /etc/systemd/system/sentrybox-monitor.timer \
  /etc/systemd/system/sentrybox-restore-test.service \
  /etc/systemd/system/sentrybox-restore-test.timer
```
