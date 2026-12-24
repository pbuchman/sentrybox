# Add an application to an existing SentryBox installation

## Add a backend project without restarting

When the operator has enabled project creation, choose **New project** in the
signed-in dashboard. Enter the display name and lowercase slug, then authorize
with the separately granted project provision token. Copy the ingestion URL and
DSN into the intended client’s protected configuration. The project is listed
before its first event. Configure the client with the returned DSN and
`environment: "staging"`. No restart, reload, manifest change, or dashboard
refresh is needed for routine creation.

Home Dev requires [existing reference projects](project-configuration.md#database-prerequisite)
before deployment. If project creation is unavailable on a running service,
ask the installation operator to provision a project.
Save the private values before closing the dialog. Keep them out of tickets,
screenshots and browser-side code.

Send a controlled staging error through the configured backend SDK. Use
**Check again** to check receipt, then open the project and verify the service,
environment and event you sent. Another client can also produce a project's
first event. A successful project creation alone does not confirm delivery.

Home Dev uses [one route for every project](network-exposure.md#configure-cloudflare-tunnel).
Once configured, adding a project through the dashboard or API requires no
Cloudflare changes.

On the explicit local profile an approved CLI or API client can also use
the following provision-only bearer flow. Home Dev requires a Google
session, same-origin CSRF protection and a separate provisioning grant for
API creation. Use the dashboard there for staging. Never substitute a probe
or skill token.

```bash
node scripts/admin/manage-ingest-key.mjs create-project \
  --origin "$private_origin" --slug example-backend --name "Example Backend" \
  --token-file "$protected_token_file" --request-id "$saved_operation_id" \
  --out "$new_protected_receipt_file"
```

Generate and save a lowercase UUIDv4 before dispatch. The CLI writes to a new,
owner-only output file, not to the terminal. The token file holds only the token
assigned to the operator, not the server's receipt derivation seed. Keep both
the token and returned DSN out of Git, logs and chat. The
[private API contract](../../../specification.md#runtime-project-creation)
describes the same request and retry rules. If the reply is lost, retry the same
slug and name with the original operation ID. If the original operation cannot
be recovered, do not create a replacement project or overwrite the key. Use
the separately authorized, project-scoped key recovery procedure.

A fresh installation begins with the [standalone starter](../../standalone/README.md).
If **New project** is absent, provisioning may be disabled or temporarily
unavailable. The initial software and credential rollout is an operator task,
not part of project creation. Do not bypass it by seeding a populated database.

### Two environments through the private API

The CLI example below requires an isolated local profile with production
API support. On Home Dev, follow the [production API grant](protected-control.md#production-api-grant)
with an authorized Google session for API creation. The
[host production procedure](#provision-one-explicitly-approved-production-backend)
has separate authority. The CLI alone cannot establish a Google session. It sends
`POST /api/projects` to the private operator origin. The dashboard still
creates staging projects. Check the existing catalogue for slug collisions.
Enable the [two grants](protected-control.md#production-api-grant) before use.
Store each token in its own mode-`0600` file. Use a private, canonical
mode-`0700` directory for new receipts. Save two different lowercase UUIDv4
operation IDs before making either request.

```bash
node scripts/admin/manage-ingest-key.mjs create-project \
  --origin "$private_origin" --environment staging \
  --slug example-dev --name "Example DEV" \
  --token-file "$staging_token_file" --request-id "$dev_operation_id" \
  --out "$receipt_dir/dev.json"
node scripts/admin/manage-ingest-key.mjs create-project \
  --origin "$private_origin" --environment prod \
  --slug example-prod --name "Example PROD" \
  --token-file "$prod_token_file" --request-id "$prod_operation_id" \
  --out "$receipt_dir/prod.json"
```

Each receipt holds `project` and `ingest`. Pass only `ingest.dsn` and
`ingest.environment` to that application's protected configuration. The
project ID, key and event environment must agree. For an uncertain result,
retry with the same name, slug, environment and operation ID and a fresh output
path. A token for one environment cannot create projects in the other.

To verify both routes, run this Python 3 example from the repository root with
the trusted HTTPS CA available. Each invocation sends one synthetic error
and prints its event ID. Confirm each ID in the corresponding project's
occurrence list and check the environment. An HTTP acknowledgement alone
does not establish storage.

```bash
python3 docs/examples/standalone/send-error.py "$receipt_dir/dev.json"
python3 docs/examples/standalone/send-error.py "$receipt_dir/prod.json"
```

### Recover or revoke a runtime key

If the original creation attempt cannot safely return its DSN, an approved
operator can use the installed management CLI against the exact runtime
project ID and admitted mounted manifest. The ordinary provision token and
the browser do not authorize a key change. Never pick an ID by title or reuse
a reference project's credential.

From the protected operator context, run with the actual authorized database
and its mounted manifest, and use a new file under an owner-only directory:

```bash
node scripts/admin/manage-ingest-key.mjs prepare-runtime-key \
  --database "$database" --config "$mounted_manifest" \
  --project-id "$exact_id" --action rotate --out "$new_protected_receipt"
node scripts/admin/manage-ingest-key.mjs apply-runtime-key \
  --database "$database" --config "$mounted_manifest" < "$new_protected_receipt"
```

Preparation does not write SQLite. For rotation, only read the replacement DSN
inside the protected client-configuration mechanism and coordinate the client
switch. For revocation, use `--action revoke` in preparation. Apply checks the
current project, key environment and key revision before changing anything.
Existing history and the catalogue remain; the revoked or rotated key is no
longer accepted and the original create receipt cannot resurrect it. No restart
or manifest change is needed for either operation. The manifest-only key
commands remain distinct.

## Protected manifest-managed changes

The remaining sections describe the separate, access-controlled manifest path
for authorized changes that need manifest management. Do not edit the installed
version 1 reference manifest, seed again, or apply a detached standalone
manifest to the reference database. This path remains separate from routine
runtime project creation.

## Prepare the manifest and verify the binding

1. Confirm the installed image and protected control scripts both support the
   mixed profile. Take a verified backup and preserve the existing configuration,
   reference credential bindings and alert deliveries. Follow
   [protected controls](protected-control.md), [operations](operations.md)
   and [backup and recovery](backup-and-recovery.md).

2. Start from the reviewed, currently applicable reference manifest, preserving
   its origin, projects, keys and destination fields. Make an explicitly new
   manifest with `"version": 3` and `"profile": "home-dev-mixed"`. Add an unused
   positive ID and slug, and a key named `<slug>-<environment>`. For a Node backend,
   start with a dedicated staging key and no browser origins:

   ```json
   {
     "project": {
       "id": 73,
       "slug": "example-app-api",
       "name": "Example application API",
       "enabled": true
     },
     "ingestKey": {
       "id": "example-app-api-staging",
       "projectId": 73,
       "environment": "staging",
       "allowedOrigins": []
     }
   }
   ```

   Add the two objects to the existing `projects` and `ingestKeys` arrays. The
   surrounding JSON above is illustrative, not a standalone manifest. No
   webhook, forwarding or Code Agent destination is allowed for added keys.
   Environment labels such as `dev` and `prod` do not make a custom key part of
   a reference delivery transition. Never reuse an IntexuraOS credential.
3. Validate syntax with
   `SENTRYBOX_PROJECT_PROFILE=home-dev-mixed node scripts/admin/validate-project-config.mjs --config PATH`
   against the exact candidate. Wrong or missing manifest profile must fail.
   By default the deployed Home Dev wrapper selects immutable bundled v1.
   The only host opt-in is the fixed `/etc/sentrybox/mixed-projects.json`
   mounted at `/run/config/sentrybox-projects.json` through the canonical wrapper.
   It must be a non-symlink, singly linked, root:root file at mode `0644` under
   root-owned, non-group/world-writable directories. The manifest contains
   no DSN or credential. Do not use shell environment to select an alternate
   production mount path or edit Compose. An atomic replacement changes the
   inode. During the approved change window, use the protected, root-only
   operation `sudo /opt/sentrybox-control/current/deploy/home-dev/runtime.sh reload-project-config`.
   Do not use ordinary systemd reload or nest this command inside the maintenance
   helper. The operation holds the deployment lock, checks the exact stored
   bindings without changing them, installs maintenance routing, recreates only
   SentryBox and compares the SHA-256 of the mounted manifest without printing
   its contents. It does not publish normal routing before private readiness.
   If replacement fails, the controller tries to reapply maintenance routing
   and stop the candidate. Verify both outcomes and preserve pending markers.
   Correct any manifest errors before retrying this command. The committed release
   identity and SQLite are not restored or replaced. Stop, backup and
   monitoring remain independent of profile parsing.
4. The SQLite mutation must use the mixed manifest and the validated management
   CLI, under the same change window. Use a protected owner-only temporary
   directory for receipts and local audit output, shell tracing off, and the
   candidate's canonical CLI in the approved operator/container context:

   ```bash
   umask 077
   # Variables reference files in this context, never credential values.
   # The live wrapper's mounted path is /run/config/sentrybox-projects.json.
   key=example-app-api-staging
   admin() {
     node scripts/admin/manage-ingest-key.mjs \
       --database "$database" --config "$mixed_manifest" "$@"
   }
   ( set -o noclobber; admin add --key "$key" > "$protected_state/add.json" )
   admin apply < "$protected_state/add.json"
   ```

   The preflight-preserved reference rows are checked before the mutation.
   Preparation is read-only. Replaying the same receipt is safe; a changed
   predecessor refuses it. Deliver only its `dsn` field through your approved
   backend configuration system, not through Git, issue comments, command
   arguments, logs or chat. Validate the entire manifest/database after all
   keys are applied. If reference delivery is live, validate each reference
   environment with the recorded mode and baseline: `--environment dev|prod`,
   plus `--webhook-mode live --enabled-at <recorded ISO timestamp>` only for
   that live environment. Each check also validates all custom rows. Never
   stop or reset a reference destination just to make validation pass.

## Send one synthetic error and find exactly that occurrence

Use the approved Node SDK with the protected DSN and an explicit, matching
environment. The [capture example](../../../../deploy/standalone/capture.mjs)
uses `staging` and prints only the SDK event ID. This is error capture, not
tracing, replay, session tracking, attachments or source-map processing.
Use fictional data for the first capture. For application reporting use a
small allowlisted event and never send request bodies, tokens, private URLs,
attachments, or personal content. SentryBox redaction is defense in depth,
not permission to transmit such data.

The ingest URL is for sending, not reading. Open the **private** operator
origin through the approved access path; on Home Dev this is Tailscale.
The reference private operator UI does not isolate viewers by project.
Confirm the operator audience first. A DSN does not grant operator access.

Filter Issues by project, environment and the synthetic title. Follow
pagination and inspect matching issues' occurrences until the full ID printed
by the SDK matches. Do not use the first row or assume the displayed issue ID
is the SDK event ID. For API verification, use `GET /api/issues`, then
`GET /api/issues/{issueId}/events/by-id?eventId={eventId}`. Match `eventId`
and use the numeric `id` for `GET /api/events/{rowId}/download` privately. Check the returned identifier,
project/environment, and normalized content without recording the full event
in shared logs. Check the occurrence permalink in the UI. A successful flush,
HTTP 200 or healthy service is not proof of storage. Wrong key or mismatched
environment returns 400 for an otherwise valid envelope; no event should
appear. A backend key has no CORS origins, so do not reuse it in a browser.

The existing webhook audit records a **suppressed** entry for a new or
regressed issue; it contains the normalized diagnostic projection, no
destination or secret reference, and no retry schedule. That is not a
delivery: mixed custom keys generate zero dispatchable or retriable work,
and requesting a redrive for a suppressed entry is rejected.

## Revoke or roll back

Disable the reporting sender first. After approval, prepare a scoped
revocation receipt for the exact custom project/environment key, and apply it:

```bash
( set -o noclobber; admin revoke --key "$key" > "$protected_state/revoke.json" )
admin apply < "$protected_state/revoke.json"
```

This invalidates the previously issued DSN without deleting the key binding,
project or history, and issues no replacement secret. Replaying the same
receipt is safe; a later explicit rotation can provision a new DSN. Verify
the old DSN is denied, the old event remains, and unrelated keys and delivery
configuration were not changed. Use the same protected handling for all
receipts and clean up according to local policy.

Leave the compatible mixed control/image and manifest in place while the
sender is disabled. Returning to the older v1 validator with extra project
rows is not a supported rollback. Never rewind live SQLite merely to remove
an integration, since that can discard unrelated events. A binary or profile
downgrade needs separately validated, lossless migration and explicit approval.
Keep the fixed mixed manifest in place throughout recovery. The protected
controller rejects a previous image that cannot validate it. If automatic
reconciliation fails, preserve pending markers and
[verify maintenance routing and candidate shutdown](backup-and-recovery.md#failed-automatic-recovery)
before proceeding. Mixed-profile integrity failure requires operator recovery.
The rollback controller does not replace live SQLite with a checkpoint.
Do not select older protected control to bypass these guards.

## Provision one explicitly approved production backend

This separate local procedure reserves a specific operator-managed ID and
slug. It does not use either API grant. For an API-managed production project
use [the private API](#two-environments-through-the-private-api) instead. Roll out the compatible image and schema via
the normal deployment gate. Check the [migration warnings](../../../specification.md#6-grouping-and-issue-lifecycle)
and retain a verified checkpoint. An older image cannot read the expanded
schema. Never restore an older database over subsequently ingested live events.

Place an explicitly reviewed, root-owned opt-in at
`/etc/sentrybox/production-project-operator.json` (single-linked mode `0640`,
dedicated runtime GID). The serving application and worker must never mount this
file. Its JSON holds one approved project `id`, `slug`, `name`, `publicOrigin`,
`manifestSha256`, and an independently generated 32-byte `seed` encoded as
lowercase hex. Do not copy the staging seed. The isolated operator container uses
fixed DB and manifest paths under the protected launcher. Root prepares a
runtime-user-owned `0700` directory at
`/var/lib/sentrybox-deploy/production-project-receipts` for issue receipts only.

Use the reviewed protected launcher at
`/opt/sentrybox-control/current/deploy/home-dev/runtime.sh production-project`
with a clean environment under scoped operator authorization. Its exact commands are `reserve`,
`issue <saved-id> <new-file>.json` and `disable <saved-id>`. It holds the canonical
deployment lock, checks the admitted exact image, mixed configuration, actual
serving mounts and mount digest, and calls the packaged non-root CLI with no
network. Do not invoke raw Docker, authorize arbitrary mounts, or reuse other
credentials to work around a refusal.

Reserve before issuing. This excludes the exact ID and slug from ordinary
staging allocation but adds no project and exposes no DSN. A prior catalogue or
manifest collision fails safely. Persist a fresh lowercase UUIDv4 independently
of credentials, then issue. A new complete mode-`0600` file is published without
overwriting, stdout contains status only. After an uncertain attempt, keep the same
operator scope, seed and operation ID and select a fresh filename. A different
operation ID or disabled project cannot recover the old key.
Preserve the existing staging configuration and grant.

Install only the returned `prod` DSN in the exact backend's protected config.
Confirm the next real occurrence from that backend in the intended environment.
Check runtime identity, staging behavior and peer access. On rollback, restore
the consumer's previous compatible configuration/image first; verify its health,
then call `disable <saved-id>` through the same protected launcher.
This invalidates only the new production receiver key and keeps the project,
reservation and all history. Do not delete the rows, downgrade the database,
reuse a staging key or restart SentryBox to apply a normal production project.
