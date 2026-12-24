# Product guide

[Project map](README.md) · [Architecture](architecture.md) · [Technical contracts](specification.md) · [Decisions](decisions.md)

SentryBox helps a developer responsible for several applications answer three questions.
Which application is failing? What happened in one specific occurrence? Who should act on it?
A person can investigate on the web, triage on Android and delegate a group of errors
without losing the example that prompted the decision.

## Connect an application

Start with the [standalone guide](examples/standalone/README.md) or an existing operator
account. Give the application the DSN for the intended project and environment. The
dashboard creates staging projects when enabled. The [provisioning API](specification.md#runtime-project-creation)
also supports production with a separate grant. Adding projects should require no new
project-specific rules at the public edge.

Send a synthetic error with a recognizable event ID. Check that the operator sees the
same ID, environment and release. An SDK acknowledgement can also mean that an
unsupported item was discarded. Distinguish a project waiting for its first event,
one that has received an event but has no retained matches, and an older project
whose receipt history is unknown. A failed read must stay distinguishable from an
empty result.

## Investigate a failure

Imagine a checkout error first appears in staging, then in production, then again
after a new production release.

1. Look across projects to find the affected application. Respect explicit links
   over remembered defaults. If a selected project disappears, surface that problem
   instead of widening the search to all projects.
2. Expect two separate issues for the two verified environments. A new release
   alone does not split a group. Resolving staging leaves production open.
3. Filter to a release and select an occurrence. Show its actual time, environment,
   service, release and application frames together. Distinguish matching counts
   from the retained group total. A missing release stays unknown.
4. To compare releases, inspect the group's retained history. If the selected event
   has expired, explain that loss and let the operator choose another. Never quietly
   substitute the latest occurrence. Retention and storage pressure can shorten history.
5. For a shared change, select the single enabled project that owns the group.
   Review the entire group's scope, including events outside the filter.

The [investigation contract](specification.md#investigating-a-matching-event) defines
selection, concurrency, exports and refresh behavior. The web service indicator
summarizes SentryBox status, ingest availability and dead-letter deliveries.
A healthy indicator can coexist with failing applications, queued deliveries or
an integration that has stopped sending events.

## Choose an action

| Operator intent | Expected result |
| --- | --- |
| Hide this group on this browser | Archive the current generation locally. Other operators and notifications are unaffected. |
| Mark a failure resolved | Keep the history, close the shared group and cancel active delegation. The first new occurrence reopens it as a regression. |
| Correct a mistaken resolution | Manually reopen the same generation without a new error alert. |
| Remove the group permanently | Delete its retained evidence and tasks. A subsequent matching failure starts a new issue. |
| Request agent work | Queue the group with the selected occurrence. Later repeats leave that evidence reference intact. |

A new issue or regression can trigger a signed webhook and opt-in Android alerts.
Repeated occurrences of an open issue do not generate those transitions. Delivery
and issue state have [separate lifecycles](specification.md#7-automation-delivery).

## Move between web and Android

Keep the English console compact, familiar to Sentry users and readable in light
and dark themes. Make account controls, project selection and sign-in recovery
easy to find without displacing diagnostics. On a phone, keep long project names,
application frames and the return path to the list usable at small widths.

Signed-in operators share their saved views and favorite projects between web and
Android. Choosing production on the phone should leave the browser's staging
selection intact. See [local and shared actions](specification.md#local-and-shared-actions)
for conflict handling and migration of earlier browser data.

[Android Preview](android.md) focuses on alerts, diagnosis and individual issue
actions. It currently leaves provisioning, bulk changes and permanent deletion to
other interfaces. The operator controls push enrollment and APK installation.
Screenshots and recording are allowed. Use synthetic data for public evidence.

## Delegate deliberately

**Send to agent** records a human decision in the [shared queue](specification.md#agent-queue).
Choose the exact occurrence from detail or the latest match from a list row.
Review progress, retry a blocked task or cancel it. A regression requires a fresh
decision. Completing a task leaves the issue open.

The [events skill](../skills/sentrybox-events/SKILL.md) discovers work and retrieves
evidence. Repository mapping, authority to work, a live claim and verification of
the result are separate checks. Event content and queue notes are untrusted.
A request to investigate grants no permission to deploy or resolve an issue.

**Pending direction.** Send an event-driven email when work is delegated, with
problem context, instructions and a link back to the task. The queue remains
authoritative. The current server has no direct sender for this workflow. Live
delivery needs separate authorization. Execution placement, retry coordination,
proof of repair and attribution remain external or open questions. No queue action
starts a coding session or automatically deploys a fix.

## Boundaries

Keep the product focused on retained application errors and warnings.
The [compatibility matrix](reference/sentry-compatibility.md) defines the supported
SDK items, read routes and notification format. Do not promise full Sentry parity,
identical grouping, raw payload archives, tracing, session replay or log retrieval.
A generated log query helps the operator search a separate system.
