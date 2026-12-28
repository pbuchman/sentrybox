# Backup and recovery

## Current Home Dev state

The Home Dev scripts provide no external backup target, external backup mount
or backup transport. Check any separately managed service independently.
Each deployment that commits a new checkpoint queues
`sentrybox-backup.service` without waiting for it. Replaying a committed
SHA leaves the checkpoint alone. The service runs after deployment releases
its lock and after any earlier isolated restore finishes. A queue error
leaves the runtime committed. Inspect the active release and journal before
retrying. The daily timer remains enabled independently.

Both triggers use the same job. It re-applies the 23-day retention profile to
`predeploy.sqlite` under the deployment lock. It exits zero when the local
scrub succeeds and records the external backup posture as `disabled_degraded`.

The scrub does not capture newer live writes. Report the original capture
time separately from the latest scrub and restore validation.

Routine releases need no interactive action. For an authorized manual
retry after diagnosis, run the scrub and inspect the degraded state:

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
issue. For immediate removal, isolate all enabled operator access paths,
including the [optional Internet operator](network-exposure.md#optional-internet-operator).
Keep SDK intake separate. Complete Workspace offboarding. Under isolation
let outstanding login transactions and mobile exchange codes expire (allow
ten minutes) or clear them with a controlled runtime restart.

For a departing owner or suspected compromise, also [isolate Dot](#recover-dot).
Revoking operator sessions leaves the separate offline grant in place.

Invalidate **all** browser and native sessions from an authorized host shell.
Use the reviewed checkout on stdin and the running container's runtime UID.
This command consumes no token or cookie argument.

```bash
sudo docker compose \
  --file /opt/sentrybox-control/current/deploy/home-dev/compose.yaml \
  --env-file /var/lib/sentrybox-deploy/current.env \
  exec -T sentrybox node --input-type=module - \
  < scripts/admin/revoke-sessions.mjs
```

Require a successful command. Over a restricted verification path,
confirm that previously valid browser and native sessions
receive `401` on authenticated API reads. Verify the removed account cannot
sign in again before reopening either operator surface. Revoke
compromised machine credentials [individually](network-exposure.md#issue-rotate-and-revoke).

The event backup mounts only the data directory and backup staging.
Exclude the session directory, SQLite sidecars, Google file, machine registry
and client credentials from event backups. Restore event data through the
reviewed recovery procedure. Provision a fresh empty runtime-owned `0700`
sessions directory, recover current protected configuration separately and
require fresh login. Never restore a session store or a revoked credential.
A host snapshot does not imply these new files are enrolled.

## Recover Dot

The runtime owns `/sessions` (mode `0700`), including `dotmail.sqlite` and
`dotmail.key` (mode `0600` each). The encrypted binding and offline grant
persist across restarts independently of sign-out and
`scripts/admin/revoke-sessions.mjs`. Exclude the entire session area,
authorization material and key files from event backups and configuration
snapshots. Protect the event checkpoint separately. It can contain private
instructions, assignment outcomes and historical records.

### Stop sending and reconcile

1. As the authorized owner, turn **Let me assign issues to Dot** Off and
   verify the change. For offboarding or compromise, choose **Disconnect**
   and verify local disconnection. If access or storage fails, isolate
   outbound delivery before any restart. A failed write cannot establish
   that access was cleared. Preserve intake where possible.
2. For an uncertain result, preserve the decision and check Sent in Gmail
   and receipt at the intended address privately. Match the assignment ID,
   project, issue and time. A submitted message may still arrive. Missing
   or conflicting evidence leaves the result unknown. Do not resubmit,
   edit records or bypass the block on another send. SentryBox never
   resends on startup, reconnection or re-enabling.
3. After a definite refusal, correct the cause and review the issue,
   occurrence and recipient again. A new send requires fresh confirmation.
   For lost access or partial storage, check protected file ownership,
   modes, completeness and sender identity. Never print contents or
   reconstruct a missing file. A change of owner requires separate approval
   to retire both files together offline after disconnecting and reconciling.
   Follow [setup and consent](operations.md#configure-dot) again.

Local disconnect leaves Google permissions in place. For a security incident
or offboarding, have the owner assess [provider revocation](https://developers.google.com/identity/protocols/oauth2/web-server#tokenrevoke)
across the shared Google project, including sign-in grants. Require explicit
approval for that action and verify the effects on all affected clients.

### Restore event data with a fresh session directory

A [checkpoint restore](#pre-deployment-snapshot) requires explicit approval
for data loss. Isolate outbound delivery before opening the restored copy.
Use the [fresh empty session directory](#login-outages-and-revocation)
and require a new login. Never pair a restored database with an existing
or recovered Gmail grant. An in-place grant upgrade is for normal deployment
only.

For a schema 015 copy, use an image supporting schema 016. Never start the
old sender against the restored data. Check integrity and foreign keys,
then compare both archive counts with the source and verify no active
assignments were imported. Restart in isolation and check that Dot remains
unavailable or Off and sends nothing. Confirm that old clients cannot
submit assignments. The [automated checkpoint check](#isolated-restore-validation)
uses the checkpoint image offline and does not prove this upgrade path.

For a schema 016 copy, accepted and uncertain decisions still block another
send for the same issue generation. A fresh binding has no access to the
earlier IDs, outcomes or instructions. Once enabled, the clients show
**Dot · Unavailable** instead of an assignment action. The private skill
cannot retrieve the earlier message's evidence under the new binding.

Reconcile these decisions privately with the original owner using
[the recovery steps](#stop-sending-and-reconcile). Compare the server-issued
**Assignment ID** in the message with the protected assignment record's
`assignment_id`. The client confirmation key `id` identifies the original
request. Keep the block intact. Reconcile submissions since capture,
including those absent from restored history. Keep uncertain results with
the owner. Provision a fresh binding and obtain fresh consent only after
reconciliation and approval. Review each new assignment separately.
Repair forward if a previous release cannot safely open the database.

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

Recovery leaves the committed release and pending marker in place. The
container has no automatic restart. Keep deployment triggers on hold until
the repaired digest and authenticated clients are verified.

Prepare a fresh approved release and arrange a controlled window before
running this command. It takes the deployment lock, checks the pending
marker and live database, and verifies the running recovery container's
image and label. It then applies maintenance routing and stops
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
[schema upgrade warnings](../../../specification.md#6-grouping-and-issue-lifecycle)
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

Before rollback, [check Dot compatibility](../../../operations.md#dot-cutover).
Never reactivate the previous mail sender. For an authorized compatible
rollback, run the installed control script as root.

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

The monthly timer and each successful post-deployment or daily scrub trigger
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
