# Decision record

[Project map](README.md) · [Earlier milestones](history.md)

Each entry gives the date of the decision or the public change that established
it. Links point to the current contract and public evidence. Keep identifiers
stable. When replacing a decision, record the reason, its successor and any
migration implications. Distinguish accepted direction from shipped behavior.

## Product and data

### D01 — Keep the product focused on investigating application errors

Active · 2026-12-21

An operator needs to recognize a failure quickly across several applications,
inspect its evidence and decide who should act. Use familiar Sentry interactions
where they help that journey. Keep navigation compact and identifiers legible.
Preserve existing SDK integrations while improving the interface. Expand the
[compatibility matrix](reference/sentry-compatibility.md) only with explicit
scope and tests. Full Sentry parity and a general observability platform fall
outside the [product](product.md). See [#107](https://github.com/pbuchman/sentrybox/pull/107)
and [#108](https://github.com/pbuchman/sentrybox/pull/108).

### D02 — Preserve transactional ingestion and bounded evidence

Active · 2026-11-29

One process owns event storage. Keep the [SQLite transaction](specification.md#4-ingest-contract)
around the complete admitted write so a failed batch cannot leave phantom
counts or deliveries. SDK retries must preserve project-scoped idempotency.
Redact before storage, retain a useful diagnostic projection and keep
[aggregates consistent](specification.md#8-storage-and-retention) when records
expire. Never promise a fixed period of complete history. The original choice
of database and exact sizing rationale are undocumented. A proposed change
needs evidence about workload, compatibility and recovery.
See [#52](https://github.com/pbuchman/sentrybox/pull/52) and
[#93](https://github.com/pbuchman/sentrybox/pull/93).

### D03 — Separate environments, keep releases comparable

Active · 2026-12-20

Previously a staging occurrence could consume the creation notification for
a production error. [#95](https://github.com/pbuchman/sentrybox/pull/95)
scoped grouping to the verified environment even for explicit SDK fingerprints.
Releases within that environment stay comparable. Version any change to
fingerprinting or templating. Preserve the existing retry contract.

[Migration 11](specification.md#6-grouping-and-issue-lifecycle) discarded
already mixed groups to avoid guessing which environment owned their history.
That was a specific migration decision. Future destructive migrations need
their own review, approval and recovery plan.

### D04 — Let issue transitions drive notifications

Active · 2026-12-20

Alert on creation and regression to avoid repeated-occurrence noise.
Derive the durable webhook transition from the same lifecycle decision as the
issue change. Preserve suppressed history when enabling delivery so activation
cannot flood a receiver. Verify receiver authorization independently of event
authenticity. A manual reopen, a PR or a deployed task cannot stand in for a
new occurrence. See [#92](https://github.com/pbuchman/sentrybox/pull/92),
[delivery semantics](specification.md#7-automation-delivery) and
[receiver safeguards](reference/sentry-compatibility.md#receiver-authorization-for-automated-actions).

### D05 — Onboard projects through generic ingress and explicit grants

Active · 2026-12-22

A per-project edge list required an infrastructure edit for every integration.
[#84](https://github.com/pbuchman/sentrybox/pull/84) replaced it with a common
route. The server still checks project, key, environment and browser origin.
Separate staging and production [creation grants](specification.md#runtime-project-creation)
allow onboarding both without extending dashboard privileges. Persistent
deployment pauses could strand creation and obstruct later deployments.
[#109](https://github.com/pbuchman/sentrybox/pull/109) retired them. Keep
optional provisioning failures isolated from intake.

## Operators and agents

### D06 — Authenticate people independently of network reachability

Active · 2026-12-22

Preserve standalone local trust on a restricted listener. Home Dev requires
Workspace sign-in for people, with shared human project access and a separate
provisioning grant. Independent machine credentials support rotation and
revocation without disrupting operators. Workers can investigate only their
assigned project.

Private-network-only access made phone triage impractical.
[#111](https://github.com/pbuchman/sentrybox/pull/111) added an optional
authenticated Internet operator surface for web and Android. This supersedes
the assumption that every human session requires a VPN. It leaves service
access and monitoring private. See [#96](https://github.com/pbuchman/sentrybox/pull/96)
and [trust boundaries](specification.md#2-architecture-and-trust-boundaries).

### D07 — Investigate broadly and mutate deliberately

Active · 2026-12-21

Similar titles can hide different releases or causes. Keep the selected
occurrence and its context consistent through refresh and navigation.
Operators can search across projects. Shared changes require one enabled
project and apply to whole groups, including filtered-out occurrences.
Local archive hides one generation without creating another shared lifecycle
state. Preserve first-receipt evidence so an empty project can distinguish
waiting for setup from history lost to retention. See
[#91](https://github.com/pbuchman/sentrybox/pull/91),
[#107](https://github.com/pbuchman/sentrybox/pull/107) and
[the investigation contract](specification.md#investigating-a-matching-event).

### D08 — Share saved work and keep navigation device-specific

Active · 2026-12-22

The [operator library](specification.md#local-and-shared-actions) makes
saved views and favorites available across web and Android. Switching
projects on a phone should leave the browser's selection intact. Preserve
legacy scope initialization and explicit import choices. A library conflict
requires reconciliation. Do not overwrite another client's edit from a
stale revision. See [#110](https://github.com/pbuchman/sentrybox/pull/110)
and the [two-client test](../apps/server/src/auth/operator-library.test.ts).

### D09 — Make Android useful for triage away from a desk

Active · 2026-12-22

Keep project names distinguishable, error details readable and navigation
recoverable. Opt-in alerts for creation and regression help operators notice
failures. The [signed Preview channel](android.md) makes updates discoverable
while the user controls installation. Preserve signing continuity.
[#115](https://github.com/pbuchman/sentrybox/pull/115) deliberately removed
the blanket screen capture restriction. Use synthetic data when sharing
diagnostic screenshots. See [#114](https://github.com/pbuchman/sentrybox/pull/114).

### D10 — Preserve one human assignment and its evidence

Active · 2026-12-24

One shared queue without priority tiers records the operator's choice.
Repeated events must neither duplicate work nor silently change the example.
The task can outlive ordinary retention of the selected payload. Report
expired evidence. Never substitute a later event, even if its SDK ID matches.
Claims expire so abandoned work can be recovered. Completing work requires
independent production evidence and leaves resolution to a separate explicit
instruction. See [#118](https://github.com/pbuchman/sentrybox/pull/118)
and [the queue contract](specification.md#agent-queue).

### D11 — Separate discovery from execution

Active · 2026-12-24

Repository-only polling missed assignments for unmapped projects.
[#119](https://github.com/pbuchman/sentrybox/pull/119) added global discovery.
Keep the [skill's](../skills/sentrybox-events/SKILL.md#agent-queue) writes
bound to a fresh read and an approved mapping. Report missing mappings
without claiming work. External orchestration owns scheduling, target
selection and authorization.

An owner can [signal an assignment](product.md#notify-django-by-email)
without requiring the receiver to poll. Keep the queue authoritative because
email can arrive late, twice or after cancellation. Require separate Gmail
consent and owner review of the selected evidence and instructions before
sending to the configured recipient. Store the intent with the assignment
and [track delivery separately](specification.md#task-email). Uncertain
submissions require reconciliation. Existing webhook consumers coordinate
their own work. Neither email nor a successful [notice check](../apps/server/src/dotmail/receiver.ts)
authorizes execution. See the [sender tests](../apps/server/src/dotmail/sender.test.ts)
and [skill checks](../test/skills/test_sentrybox_queue.py).

## Engineering and delivery

### D12 — Keep routine verification lightweight

Active · 2026-12-21

The former preview environments, browser E2E machinery, infrastructure
rehearsals and duplicate image checks cost more time and complexity than
ordinary changes warranted. [#108](https://github.com/pbuchman/sentrybox/pull/108)
removed them. Keep [focused application tests](testing.md), direct rendered
checks for UI work and feature-specific Android and skill verification.
Keep documentation checks offline and small. Preserve release approval,
data protection and actual post-deployment checks. Record durable choices
here instead of restoring the archive of implementation plans.

### D13 — Verify each delivery stage independently

Active · 2026-12-24

A published artifact can exist while an installation still runs an earlier
revision. Verify the approved digest, installed control, application health
and recovery readiness separately. Preserve checkpoint identity across
failed changes. Deploy a compatible server before dependent clients.
An APK upload alone cannot prove catalog promotion or device acceptance.
See [#55](https://github.com/pbuchman/sentrybox/pull/55),
[#56](https://github.com/pbuchman/sentrybox/pull/56) and [operations](operations.md).

### D14 — Automate narrowly eligible dependency updates

Active · 2026-12-12

[#85](https://github.com/pbuchman/sentrybox/pull/85) keeps routine updates
moving while reserving ordinary major upgrades for review. Preserve the
[eligibility checks](../CONTRIBUTING.md#pull-request-checks) and verified
single quality job. A documentation exemption cannot grant merge eligibility.
