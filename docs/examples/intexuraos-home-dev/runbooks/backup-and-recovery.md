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

## Pre-deployment snapshot

For rollback to a control release that predates the worker relay, follow the
[relay removal procedure](protected-control.md#roll-back-to-control-without-the-worker-relay)
before running the earlier installer.

Before switching the runtime, deployment captures SQLite through its online
backup API using the digest of the running release. Each attempt has a private
directory under `/var/lib/sentrybox/backups/`. The disposable migration probe
runs the candidate's real migrations and checks integrity and core tables.
The previous runtime independently opens and validates a fresh copy of its
original checkpoint. Both run before the runtime switch.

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

A compatible live database retains writes received after capture. Confirmed
corruption or a schema newer than the target permits recovery from the
checkpoint. Its copy must pass the target image's migrations, integrity and
table reads before deployment stops the runtime and replaces live data.
**Checkpoint recovery returns the data to its capture point.** Later changes,
including events, issue updates and rotated key configuration, must be replayed
or reapplied separately. An inconclusive probe aborts with live data intact.
If automatic reconciliation fails, Caddy serves ingest requests with HTTP 503
and `Retry-After: 120`. The systemd post-stop hook honors the pending route
decision, including after forceful deployment termination.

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

## Rehearse two schema versions

With two local runtime images containing adjacent migrations, run the following
from the repository root. The rehearsal creates temporary SQLite data, runs
both runtimes without network access and checks issue, event and key rows
through upgrade and rollback. For schema 6 and later it also resumes a partial
retention reconciliation and verifies the compressed byte count.

```bash
deploy/home-dev/test/verify-schema-rollback.sh "$PREVIOUS_IMAGE" "$CANDIDATE_IMAGE"
```

For a release containing several migrations, specify the expected schema versions.
Use the installed deployment scripts from #55 or later for this transition. Earlier
scripts only opened the candidate database during preflight and selected a shared
backup file during rollback. The checkpoint belongs to the previous image. A
rollback to that checkpoint discards writes accepted after the capture.

```bash
deploy/home-dev/test/verify-schema-rollback.sh "$PREVIOUS_IMAGE" "$CANDIDATE_IMAGE" --expect-versions 6 8
```

For a rehearsal against a release without an available successor, build the
test-only candidate. It adds a column to the issue table using the runtime's
migration runner.

```bash
docker build --network none --build-arg BASE_RUNTIME="$PREVIOUS_IMAGE" \
  -t sentrybox-schema-rehearsal:local - <deploy/home-dev/test/schema-transition.Dockerfile
deploy/home-dev/test/verify-schema-rollback.sh "$PREVIOUS_IMAGE" sentrybox-schema-rehearsal:local
```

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
