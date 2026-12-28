# Operating SentryBox

[Project map](README.md) · [Development](development.md) · [Android Preview](android.md)

## Choose the installation

| Goal | Start here | Boundary |
| --- | --- | --- |
| Try a new installation | [Standalone starter](examples/standalone/README.md) | Build from the checkout and pin the local image ID. Local mode trusts everyone who can reach the operator listener. Keep it on loopback. |
| Operate an existing reference deployment | [Home Dev runbooks](examples/intexuraos-home-dev/README.md) | Verify the existing database and bindings. The image bootstrap cannot initialize an empty installation. |
| Connect an application | [Project onboarding](examples/intexuraos-home-dev/runbooks/onboard-application.md) | Check the environment grant, approved origin and exact stored event. The shared ingress route covers new project IDs. |
| Change access | [Network exposure](examples/intexuraos-home-dev/runbooks/network-exposure.md) and [session revocation](examples/intexuraos-home-dev/runbooks/backup-and-recovery.md#login-outages-and-revocation) | Public ingest, human sessions, machine grants, scoped workers and the deployment callback have separate permissions. Removing identity-provider membership alone leaves existing sessions to expire. |

The optional Internet operator listener lets Workspace users sign in without
a VPN. Enabling it requires separate approval. Keep monitoring and service
credentials on their private paths. Verify authenticated and anonymous
behavior on each affected surface. Check worker reads against the assigned
project, including rejection of a different project.

## Release and deployment

Before merging, account for automatic effects. Even a documentation-only
push to `main` triggers image publication. An installation with the
[signed callback](examples/intexuraos-home-dev/runbooks/credential-rotation.md#install-the-deployment-webhook)
enabled can then deploy automatically.

```mermaid
flowchart TD
    PR[Reviewed PR and applicable checks] --> Main[Merge to main]
    Main --> Image[Publish commit image and record approved index]
    Image -->|Configured Home Dev callback| Request[Protected deploy request]
    Image -->|Authorized manual submission| Request
    Control[Separately installed control] --> Verify
    Request --> Verify[Check canonical main, approval and digest]
    Verify --> Switch[Preflight, checkpoint and runtime switch]
    Switch --> Check[Verify running release and routing]
    Check --> Recovery[Check monitoring and recovery readiness]
    Check -->|Dependent client release approved| Client[Publish compatible Android client or install skill]
```

For an explicit end-to-end delivery, follow the requested target through
review, PR, green checks, merge and verified deployment. A request to merge
alone grants no additional manual rollout, snapshot or publication authority.
If the automatic effect conflicts with the requested scope, resolve that
conflict before merging. Treat named GitHub releases as separate decisions.

1. **Identify the candidate.** Record the reviewed and tested revisions.
   Compare the merged tree with the reviewed change, including any base
   changes. Recheck affected behavior if the result differs. Inspect every
   [migration](../apps/server/src/storage/migrations/) crossed and the
   [upgrade warnings](specification.md#6-grouping-and-issue-lifecycle).
   Migration 011 removes historical groups containing mixed environments.
   Before schema 016 follow the [Dot cutover](#dot-cutover).
   Confirm destructive impact and recovery arrangements before rollout.
2. **Check the artifact.** Trace the merged SHA through
   [Release SentryBox Image](../.github/workflows/release-image.yml) to the
   exact successful attempt and approved OCI index digest. Check the
   `Approved release` job as well as the image build. The workflow refuses
   to overwrite a published commit tag. If publication is uncertain, reconcile
   the tag, digest and approval record before considering a rerun. The image
   carries SBOM and provenance. The PR dependency audit and repository secret scan
   leave operating-system vulnerabilities in the image unassessed.
3. **Check the host.** Use the [approval and control runbook](examples/intexuraos-home-dev/runbooks/protected-control.md).
   The deployer checks the current canonical main SHA and digest. Stop on
   mismatch or supersession. Check the installed control revision separately
   before relying on changed Compose, proxy, database helpers or host scripts.
   Installing control requires its own review and authority.
4. **Reconcile delivery.** Check existing requests, journal and runtime first.
   For an authorized manual rollout, use the enrolled operator and approved
   host delivery adapter. Verify capabilities and inspect its dry run for
   this target and SHA. Submit only if still needed. After an uncertain
   response, establish the outcome before retrying.
5. **Verify independently.** Follow the [startup checks](examples/intexuraos-home-dev/runbooks/operations.md#check-a-release-after-startup).
   Compare the approved index with committed state and the running image.
   Verify normal routing, authenticated readiness, isolated ingestion and
   the changed user workflow. For a UI release, verify that the authenticated
   console loads the expected assets and renders the affected views in each
   theme. Use synthetic data for probes and keep private diagnostics out of
   shared screenshots. Report any unverified step separately. A rollback
   leaves the requested release failed.

## Health and recovery

Distinguish a failing monitored application from a SentryBox incident.
Check [private monitoring](examples/intexuraos-home-dev/runbooks/operations.md#monitor-the-running-service)
even when the application is ready. Require both anonymous denials before
sending monitoring credentials. Report each result independently.

- **Runtime and intake.** Check release identity, serving state, pressure,
  [storage admission and retention](specification.md#8-storage-and-retention)
  and delivery failures. A healthy service can still be behind main.
- **Recovery readiness.** Record the checkpoint identity, source image and
  data capture time. A committed replacement queues a scrub and isolated
  restore alongside the existing daily schedule. Check the [verification
  status](examples/intexuraos-home-dev/runbooks/operations.md#monitor-the-running-service)
  before claiming success. Allow active checks to finish automatically.
  Escalate failed, missing or overdue checks even when the application works.
- **Host loss.** The reference scripts provide local recovery only. Verify
  external disaster recovery and its recovery objectives separately before
  claiming coverage.

Follow [backup and recovery](examples/intexuraos-home-dev/runbooks/backup-and-recovery.md)
after a failed switch. Preserve pending state and verify routing and candidate
shutdown. Ordinary rollback keeps live writes and requires a compatible
image. Repair forward if compatibility fails. Restoring a checkpoint discards
later changes and requires explicit data-loss authorization.

## Companion components and automation

- **Android.** Verify required server capabilities before promoting a
  dependent build. Track [signed APK, promotion and phone evidence](android.md#sign-and-publish-preview)
  independently of the server version.
- **Events skill.** For each authorized installation compare the installed
  instructions and script with the reviewed revision. Preserve a known-good
  copy. Use the host installer and retain its separate
  [private configuration](../skills/sentrybox-events/SKILL.md#host-configuration).
  Verify file identity and an authorized read-only `projects` check on each
  host. If needed, reinstall the previous compatible skill and repeat the
  checks. A repository update leaves installed copies unchanged.
- **Incident delivery.** Creation and regression use the
  [webhook outbox](specification.md#7-automation-delivery). Receiver policy
  determines [permitted actions](reference/sentry-compatibility.md#receiver-authorization-for-automated-actions).
  Check prior deliveries and active work before redrive. There is no shared
  deduplication guarantee across external integrations and manual assignments.

### Dot cutover

1. Coordinate server, web, Android and [skill](../skills/sentrybox-events/SKILL.md#verify-a-dot-assignment)
   from the same reviewed revision. Stop legacy assignment automation and
   prevent new submissions before the switch. Account for tasks and deliveries
   by state, especially work in progress and uncertain sends. Reconcile any
   outstanding submissions privately and verify a protected checkpoint.
2. Deploy the server and bundled web console together. Check schema 016,
   compare archived task and delivery counts against the checkpoint and
   confirm there are no imported active assignments. Verify Dot is Off or
   unavailable and obsolete clients have no working assignment routes.
   Keep [push and webhooks](specification.md#7-automation-delivery) independent.
3. Verify the matching APK and installed skill before enabling assignments.
   Run the [synthetic workflow](testing.md#check-a-dot-assignment) separately.
   Local mode has no sender. On Google installations follow [owner setup](examples/intexuraos-home-dev/runbooks/operations.md#configure-dot).
   A deployment authorizes no live sends or changes to Google permissions.
4. For rollback, use only a compatible release that cannot reactivate
   legacy work. Otherwise repair forward. Follow the [restore precautions](examples/intexuraos-home-dev/runbooks/backup-and-recovery.md#restore-event-data-with-a-fresh-session-directory)
   before recovering any checkpoint. Include the separate Gmail grant
   in incident response and offboarding.

## Private prerequisites and open decisions

Use the installation's protected procedures for credentials, host access,
initialization, control installation, signing custody and configuration
recovery. On Home Dev read the installed secrets policy first. Stop the affected
operation if policy, access or identity verification is missing. Keep local
runtime configuration independent of cloud availability. When configuration
snapshot publication is authorized, follow the private procedure for the
verified deployed revision and independently confirm the resulting version.
That snapshot does not contain application data.

The repository does not establish a universal external paging destination,
off-host recovery target, automatic repair scope or schedule. Obtain the
applicable operator decision before enabling any of them. Report public
revision identifiers and sanitized outcomes. Keep private evidence, host
configuration and operational identities outside the repository.
