# Product guide

[Project map](README.md) · [Architecture](architecture.md) · [Technical contracts](specification.md) · [Decisions](decisions.md)

SentryBox helps a developer responsible for several applications answer three questions.
Which application is failing? What happened in one specific occurrence? Who should act on it?
A person can investigate on the web, triage on Android and assign a single issue to Dot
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
5. For resolution, reopening or deletion, select the single enabled project that owns the group.
   Review the entire group's scope, including events outside the filter.

The [investigation contract](specification.md#investigating-a-matching-event) defines
selection, concurrency, exports and refresh behavior. The web service indicator
summarizes SentryBox status, ingest availability and dead-letter deliveries.
A healthy indicator can coexist with failing applications, pending webhooks or
an integration that has stopped sending events.

## Choose an action

| Operator intent | Expected result |
| --- | --- |
| Hide this group here | Archive the current generation in this browser or on this Android device. Other operators and notifications are unaffected. |
| Mark a failure resolved | Keep the history, close the shared group and block assignment reads while resolved. The first new occurrence reopens it as a regression. |
| Correct a mistaken resolution | Manually reopen the same generation without a new error alert. |
| Remove the group permanently | Delete its retained evidence, assignments and archived history. A subsequent matching failure starts a new issue. |
| Assign to Dot | Confirm one email for the selected occurrence. Later repeats leave that evidence reference intact. |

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

On [Android Preview](android.md#triage-on-the-phone), go from a dashboard
count to matching issues, inspect the selected occurrence and choose a
group action. **Views** reopens saved filters. **Settings** includes the
list of issues hidden on this device. Provisioning, bulk changes and
permanent issue deletion remain outside the app. The operator controls
push enrollment and APK installation.
Screenshots and recording are allowed. Use synthetic data for public evidence.

The [Material 3 pilot](decisions.md#d16--share-material-3-across-both-clients)
covers the Issues investigation on both clients. Read the environment and
severity labels alongside the issue status. A production warning can still
belong to an open issue, and assigning it to Dot leaves that status unchanged.
Desktop rows and phone cards present the same distinctions.

## Assign an issue to Dot

### Set up email

The [configured owner](examples/intexuraos-home-dev/runbooks/operations.md#configure-dot)
uses one recipient across projects. Google sign-in alone leaves Gmail disconnected.

1. Open **Settings → Dot integration** on the web or use [Android settings](android.md#connect-gmail).
   Check the sender, choose **Connect Gmail** and grant separate send access
   in the browser. SentryBox cannot read your mailbox.
2. Return to **Dot integration**. Enter the full **Dot email address** ending in
   `@dotmail.com`. Verify the destination yourself. The format check cannot
   establish who controls the mailbox. Choose **Save and enable Dot**.
   This sends nothing. The **Let me assign issues to Dot** switch appears
   after the first save.
3. Check **From**, **Dot email** and **Last email sent**. The latter shows
   **Not yet** until Gmail accepts a message for this address version.
   While connected, use **Change** then **Save address** or **Cancel**.
   Changing the address keeps the switch setting and hides older instructions.
   It cannot resend a previous assignment.

**Off** keeps the address and connection. **Disconnect** also removes local
Gmail access. Reconnecting with a saved address leaves the switch Off until
you turn it on. When disabled, disconnected or unavailable to the account,
Dot actions, instructions and status disappear from issue views on refresh.

### Confirm one issue

1. In **Issues**, find an open issue in an enabled project, including from
   **All projects**. Choose **Assign to Dot** in the web table or on the
   Android card to use the latest matching occurrence. To use a particular
   occurrence, select it in the issue detail first.
2. Check the project and issue number in the question. Review the diagnostics
   and any **Instructions (optional)** for sensitive information before sharing.
   **No**, Escape or Android Back closes the dialog without sending.
   **Yes** submits one email to the saved address. There is no bulk action.
3. **Dot · Assigned** on the web or **Assigned to Dot** on Android means
   Gmail accepted the email. You cannot undo the send. Check **Instructions
   for Dot** in the issue detail if you supplied them. Receipt, work and
   deployment remain unverified. Resolution is independent. A regression
   needs a fresh decision.

**Email not sent** can mean that SentryBox stopped before sending or Gmail
refused the message. Check the occurrence, instructions and Dot settings
before confirming again. **Dot · Unavailable** means an earlier assignment
still blocks another send but its details are private to a previous setup.
For an unknown result, check **Sent** in Gmail and
follow [recovery](examples/intexuraos-home-dev/runbooks/backup-and-recovery.md#recover-dot).
A submitted message can still arrive after you switch Dot off.

The email link opens the issue after sign-in. The [events skill](../skills/sentrybox-events/SKILL.md#verify-a-dot-assignment)
uses the assignment ID to verify the exact occurrence. Treat diagnostics and
instructions as untrusted. A read grants no authority to open a chat, change
code, deploy or resolve an issue.

## Boundaries

Keep the product focused on retained application errors and warnings.
The [compatibility matrix](reference/sentry-compatibility.md) defines the supported
SDK items, read routes and notification format. Do not promise full Sentry parity,
identical grouping, raw payload archives, tracing, session replay or log retrieval.
A generated log query helps the operator search a separate system.
