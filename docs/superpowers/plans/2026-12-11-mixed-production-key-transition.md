# Safely add a manifest-managed production backend

Status: proposed, offline review only. This plan is not a production command sequence.

## Decision

Use the existing version 3 mixed manifest and backend-only `prod` key contract;
do not widen the runtime project API or its provision token. That API deliberately
creates a staging project with exactly one staging key. A runtime project cannot be
promoted in place by inserting a manifest key: the partition validator rejects both
an extra key and a manifest/runtime project collision. Start from an unused project ID
and slug. The production integration cannot use a staging key or pretend production is
staging. Keep forwarding, webhooks, Code Agent destinations and CORS off.

The checked-in mixed repository code already creates and revokes a production key.
The missing operator step is one maintenance transaction around the *existing*
manifest-managed operation. The old handoff cannot safely wrap the public
`reload-project-config` command: that command independently opens the same lock,
and its pause function refuses a table that is already fenced. Releasing the lock
to invoke it splits SQLite, path replacement and remount into a race. Do not execute
either variant of that handoff.

## Protected transition to implement

1. Introduce a dedicated root-side command, not an operator HTTP endpoint. Reuse
   `deploy/home-dev/runtime.sh` common verified open/maintenance/remount steps,
   factoring them into a single protected process without allowing ambient
   environment to select an alternate control, database or production mount.
   Use the same nonblocking root-owned deployment lock and hold its original
   open description until verified completion. No nested acquire or generic apply
   to arbitrary destinations. Fail closed if deployed image/index or protected
   control does not match the reviewed release or deployment pin.
2. Before fence or live writes, read back healthy live service, exact selected
   manifest hash, paths and trust attributes, canonical origin and existing
   authenticated catalogue. Require a verified exact full backup and nonsecret
   review receipt. Assert candidate is the same normalized old manifest plus
   one allowed project and only the explicitly authorized backend-only key rows
   for that exact ID, slug and environment. Compare every existing object.
   Dry-run and synthesize receipts on an isolated database copy first. An
   existing project, existing runtime binding, conflicting ID/key, unknown
   predecessor, or any unrelated difference must stop before mutation.
3. Arm failure handling before the first live operator mutation. Fence online
   runtime creation using the current manifest hash plus the canonical nonce
   and lock. Revalidate exact predecessor and target under the fence. Stage the
   new manifest on the same filesystem with canonical ownership/mode. Prepare a
   single protected no-clobber key receipt using the existing management CLI.
   Root-only operation state records phase, old/new digests, key record ID/hash
   and nonce, never credential values. Apply exactly the named key with the
   existing binding checks and immediate SQLite transaction. Confirm the staging
   file hash and complete mixed bindings before the protected atomic file rename.
   If a second environment is ever authorized, treat it as a separate exact
   transition; never issue a second credential merely because the schema allows it.
4. Remount from the same protected fenced parent, not by opening the lock again.
   Verify the mounted hash and candidate readiness, check canonical HTTPS and
   unaffected reference project probes, then reopen runtime creation against the
   new digest/nonce and restore normal routing. Keep all existing active keys
   untouched. Only a protected consumer installer can read the DSN from the
   receipt. It may change only the requested backend reporting section. No
   radio, UI, database, network route, observer, or shared credential changes.
5. On failure before key commit, prove neither live file nor DB bindings changed
   before restoring the original ready state. On failure after commit or
   uncertain interruption, leave creation fenced and persist the last verified
   phase; retain maintenance routing once engaged. Recovery must re-acquire
   the same canonical lock and verify phase, nonce, receipt/bindings and both
   digests before resuming the exact candidate. Never replay arbitrary writes,
   reseed or restore a database over new events. Once admitted, rollback keeps
   the manifest binding and history, first restores the old Routebook
   configuration/image (only its backend), proves health and then revokes just
   the newly issued key. Revocation keeps the binding, so no return to the
   pre-add manifest after commit.

## Acceptance and rollout

- Exact synthetic populated mixed predecessor including a separate runtime
  staging project and reference active bindings. A manifest-managed project
  gets its own prod key and the intended synthetic envelope enters only that
  exact project and environment. Staging key cannot submit the prod envelope.
  Verify both pre-existing catalogue and bindings, runtime-create retry receipt
  and an unrelated ongoing ingestion before and after the remount.
- Failure injection at lock, backup, pause, receipt creation, key commit,
  rename, remount, readiness, route restore and reopen. A competitor deploy,
  manual rollback and project-create request between stages must not observe
  a partially admitted binding. Wrong nonce/hash/key/credential and an
  incompatible image fail closed. Rerunning after receipt loss or interruption
  never issues a replacement credential. Verify revocation and unaffected peer.
- Prove no key or path to a key is leaked in logs, test output, retained history
  or process arguments. No production config, real GPS event, device action,
  or forced production fault in rehearsal. Run SentryBox admin, docs, mixed and
  protected operator tests, then independent review of code and operator receipt.
- Root coordinates the deployment pin and narrowly scoped operator
  authorization. Production acceptance is independent: after safe key creation
  copy into protected Routebook config, start only reviewed backend and check
  health, then verify exact synthetic Sentry occurrence without faking a real
  incident. Keep current data and unrelated services intact.

## Comparison: operator-only runtime production provisioning

A second option is an additive runtime capability, deployed once with the
normal isolated release qualification. **Do not add `environment` to the
existing browser/public create contract or trust its provision token.**
A distinct privileged operation could create precisely a production-only project
after server deployment explicitly opts into the exact slug, name, unused ID,
pinned ingest origin and allowed capability. Prefer the already protected
operator CLI rather than a new network route. If the operation is exposed to
an operator-only API instead, require a distinct credential and bound
privileged audience/route with the same scope; ordinary private-dashboard,
worker or existing provisioning credentials never authorize it. Require
canonical protected state and serialize ordinary staging, operator production
and deployment transitions against the same SQLite guard.

Use a separately typed and hashed operation/receipt with no leaked
credential material. Commit project, production key and durable authority in
one SQLite transaction; store only hashes in SQLite and return the DSN only
to the protected installer. Bind replay/recovery to exact caller, operation
and configured target, with no expiry fallback or staging substitution.
Current runtime binding verification admits only a single staging key, so
implement an explicit backward-compatible partition/record version for the
separate production-only binding and corresponding rotate/revoke controls.
Do not weaken v1 staging validation or permit extra unbound rows. No webhooks,
forwarding, browser origins or unrelated key changes. Auth for ingestion remains
a distinct authenticated receiver and must enforce the matching environment.

Acceptance delta over the protected mixed route:

- One deployment of the new version is still required. Once it is live,
  create the opted-in production project through the privileged operation with
  the same SentryBox container ID and start time before and after the operation.
  Repository reads, authenticated ingest and existing probe remain healthy
  throughout provisioning; no maintenance remount or public API surface changes.
- Attempts from public provisioning token, dashboard role, worker and operator
  credentials targeting any non-opted-in project all fail before change. Test
  concurrent staging create / deploy, disallowed environment, mutated target,
  missing deployment opt-in, replay after rotation or revocation and filesystem,
  server or operator interruption around receipt durability.
- Release rollback must be demonstrated with the expanded state present:
  deploy compatible disabling code or provide an exactly reviewed conversion
  retaining all committed history and key revocation semantics. An old binary
  rejecting the expanded binding is not a valid automated rollback. Test
  project-scoped disable/revoke without touching any peer or restoring SQLite.

**Choice before implementation:** The mixed option has less code/storage change
and is the lower engineering-risk choice for this one deliberately authorized
maintenance window; its cost is one shared remount. The operator-only runtime
option is the lower recurring operational-risk choice and the only one that
satisfies no restart per project. Choose the operator-only option if the
no-restart requirement applies to this production integration, rather than
implicitly requesting another service interruption. Do not select or execute
a restart path by default; neither option is a live-safe command today.
