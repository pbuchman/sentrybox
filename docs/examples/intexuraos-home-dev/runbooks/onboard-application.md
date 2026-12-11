# Add an application to an existing SentryBox installation

A fresh installation begins with the [standalone starter](../../standalone/README.md).
On an already populated Home Dev installation, the bundled reference manifest
is strict version 1. It cannot accept additional projects, and initial seeding
refuses a populated database. Do not edit that bundled file, seed again, or
apply a detached standalone manifest to the reference database. Both shortcuts
break the reference configuration checks.

## Rehearse on an isolated instance

This procedure requires a SentryBox build that supports the Home Dev mixed
profile. Run the checked-in rehearsal on a developer machine with the pinned
Node and pnpm versions and OpenSSL:

```bash
pnpm install --frozen-lockfile
pnpm build
pnpm test:mixed-starter
```

For the additional private Chromium exercise, use the repository's Playwright
Chromium and run `SENTRYBOX_MIXED_BROWSER=1 pnpm test:mixed-starter`. The rehearsal
starts actual SentryBox listeners on ephemeral loopback ports, its own temporary
SQLite and HTTPS gateways, and the pinned `@sentry/node@10.69.0` default transport.
It creates a prior reference event, joins another project through the admin
CLI, verifies both histories after recreation, and removes only its own
fixture. It never uses the current host database, sends to a live destination,
or weakens SDK TLS. It does not prove a live deployment or an untested SDK.
See the [normative compatibility matrix](../../../reference/sentry-compatibility.md).

## Prepare the manifest and verify the binding

1. Confirm the installed image and protected control scripts both support the
   mixed profile; take a verified backup and rehearse the cutover on a
   representative populated copy sanitized with fictional values. Existing
   configuration, reference credential bindings and alert deliveries must be
   preserved. Follow [protected controls](protected-control.md), [operations](operations.md)
   and [backup and recovery](backup-and-recovery.md). Never point a disposable
   test or its webhooks at the live service.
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
   A failed replacement leaves maintenance routing in place and the controller
   attempts a bounded stop. Fix the manifest and retry this same command to
   verify recovery. The committed release identity and SQLite are not restored
   or replaced. Stop, backup and monitoring remain independent of profile
   parsing.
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
Send fictional data only in the rehearsal. For application reporting use a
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
`GET /api/issues/{issueId}/events`, matching the occurrence's `id`; download
`GET /api/events/{rowId}/download` privately. Check the returned identifier,
project/environment, and normalized content without recording the full event
in shared logs. Check the occurrence permalink in the UI. A successful flush,
HTTP 200 or healthy service is not proof of storage. Wrong key or mismatched
environment returns 400 for an otherwise valid envelope; no event should
appear. A backend key has no CORS origins, so do not reuse it in a browser.

The existing webhook audit records a **suppressed** entry for a new or
regressed issue; it contains the normalized diagnostic projection, no
destination or secret reference, and no retry schedule. That is not a
delivery: mixed custom keys generate zero dispatchable or retriable work,
and requesting a redrive for a suppressed entry is rejected. The rehearsal
uses an inert in-process sender and exercises reference transitions with a
shared `dev` label without enabling delivery for the added application.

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
controller rejects a previous image that cannot validate it; after automatic
reconciliation fails it retains maintenance routing, preserves deployment state
and attempts to stop the failed candidate. Mixed-profile integrity failure
requires operator recovery; the rollback controller does not replace live SQLite
with a checkpoint. Do not select older protected control to bypass these guards.
