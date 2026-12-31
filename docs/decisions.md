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
authenticity. A manual reopen, a PR or a deployment cannot stand in for a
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

On 2026-12-25 the owner limited the [mobile redesign](android.md#triage-on-the-phone)
to existing workflows. Keep common destinations within thumb reach and
reserve issue detail for the selected evidence. A gesture can expose an
action without authorizing a status change or an email. When a mockup
assumes unavailable data or commands, preserve the product contract and
record the difference in the [visual comparison](testing.md#compare-android-screens).

### D10 — Preserve one human assignment and its evidence

Superseded by D15 · 2026-12-25

[#118](https://github.com/pbuchman/sentrybox/pull/118) introduced a shared queue
on December 24. It preserved the selected occurrence and used expiring claims
to coordinate work. D15 retains the evidence requirement.

### D11 — Separate discovery from execution

Superseded by D15 · 2026-12-25

[#119](https://github.com/pbuchman/sentrybox/pull/119) added global discovery
on December 24 because repository polling missed unmapped projects.
Optional email originally pointed back to a task revision.

### D15 — Send one confirmed assignment directly to Dot

Active · 2026-12-25

The owner wants to hand off one issue and let the recipient verify the same
occurrence. A single [confirmation](product.md#assign-an-issue-to-dot) selects
one recipient and allows at most one Gmail submission. An uncertain result
blocks another send because the first message may have arrived. Archive all
prior tasks and deliveries without activating any of them. Preserve valid
consent and the address during an in-place upgrade, starting with Dot Off.

Only the verified owner can change the recipient. Changing it invalidates
older confirmations and prevents access to earlier instructions through the
new address. The [skill](../skills/sentrybox-events/SKILL.md#verify-a-dot-assignment)
reads one accepted assignment by a server-issued ID. A client can reuse
its confirmation key after erasure, so an email must never use that key for
lookup. A fresh binding can see that a restored generation is blocked but
cannot inspect the earlier decision. Expired evidence or an ambiguous mapping
ends the check. Executing work and resolving issues require separate authority.
See [concurrent confirmations](../apps/server/src/dotmail/assign.test.ts) and
[verification tests](../test/skills/test_sentrybox_assignment.py).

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

[D16](#d16--share-material-3-across-both-clients) adds rendered browser
checks for UI regressions. The ordinary application tests remain independent
of a browser and a deployed installation.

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

### D16 — Share Material 3 across both clients

Active · 2026-12-25 · Pilot accepted

The [audit](design-audit.md) found that the same information could look
different across views. Use one [design system](design-system.md) for
the React console and the React UI embedded in Android. Keep the compact
desktop table and thumb-friendly phone controls. Preserve the interaction
and evidence boundaries in [D09](#d09--make-android-useful-for-triage-away-from-a-desk)
and [D15](#d15--send-one-confirmed-assignment-directly-to-dot).

The owner accepted the direction of the Issues pilot, delegated remaining
design choices for this rollout and requested final visual review **after**
the production release. The maintained [interface workflow](development.md#changing-the-interface)
applies to every new view and every edit to an existing one. Make design
decisions once in shared code, document the choice and test the rendered
result on both clients. Check that a contributor with only the repository
can apply the rules. Keep release authority separate from visual acceptance.

### D17 — Verify each replacement checkpoint automatically

Active · 2026-12-28

A release replaces the file that the last scheduled restore verified.
Waiting until the next night produced repeated alerts and manual requests
for administrator access. Queue the existing [recovery checks](examples/intexuraos-home-dev/runbooks/backup-and-recovery.md#current-home-dev-state)
after committing the replacement. Keep the daily schedule and existing
privilege boundary. Distinguish bounded work in progress from missing or
failed evidence. The application and recovery results remain independent.

### D18 — Vary emphasis by task

Active · 2026-12-31

The owner selected Material 3 Expressive for both clients. Extend
[D16](#d16--share-material-3-across-both-clients) in the shared React system.
The [emphasis table](design-system.md#emphasis-by-task) gives the primary
total and current task visual priority while keeping comparisons dense.
The selected occurrence and environment must remain distinguishable for
issues with matching titles. Preserve both brand marks, the fixed palette,
current navigation, action semantics and number of steps.

Android uses spring motion for spatial feedback. The browser stays calm
regardless of width. Keep reduced motion equivalent for state changes and
focus. Check [rendered motion](testing.md#verify-the-user-experience),
the [contributor exercise](testing.md#verify-the-guide-with-a-fresh-contributor)
and paired images. The team verifies the pilot. Owner visual review follows
the complete release and does not block delivery. This decision grants no
standing authority to publish later releases.
