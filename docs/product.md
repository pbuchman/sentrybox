# Product guide

[Project map](README.md) · [Architecture](architecture.md) · [Technical contracts](specification.md) · [Decisions](decisions.md)

SentryBox helps a developer responsible for several applications answer three questions.
Which application is failing? What happened in one specific occurrence? Who should act on it?
A person can investigate on the web, triage on Android and assign a single issue to Dot
without losing the example that prompted the decision.

## Connect an application

Start with the [standalone guide](examples/standalone/README.md) or an existing
operator account. If staging provisioning is enabled on the web, choose
**New project** beside the project picker or **Create project** in an empty
catalog. Enter a name, slug and staging provisioning token. Copy the DSN
before closing the dialog and configure the backend for `staging`. If creation
is unconfirmed, retry in the same tab with the same details and token. On a
slug conflict, check the project list first. Production requires the
[provisioning API](specification.md#runtime-project-creation) and its own grant.
Both environments use the [same public route](decisions.md#d05--onboard-projects-through-generic-ingress-and-explicit-grants)
without adding project-specific rules at the edge.

Send a synthetic error with a recognizable event ID. An SDK acknowledgement
can also mean an unsupported item was discarded. Use **Check again** in the
creation dialog, then **Open project** and verify the ID, environment and
release. **First event received** records a receipt for the project even if
filters or retention leave the list empty. Older projects can have unknown
receipt history. If verification fails, use **Retry** before drawing a conclusion.

## Read the overview

On Android the largest count opens all open issues across the selected
projects, including locally hidden issues. The three grouped shortcuts
below it cover the last 24 hours. **New** and **Reopened** count open
issues while **Events** counts received events regardless of issue state.
The shortcuts carry the dashboard time and scope into the list. Opening
Issues directly can show fewer records because local hiding still applies.

## Investigate a failure

Imagine a checkout error first appears in staging, then in production, then again
after a new production release.

1. Start in **All projects** to find the application. An explicit web link
   takes precedence and flags a missing project. Opening the console without
   query parameters restores the last selection only if every selected
   project is enabled. Otherwise it opens **All projects** if any project is
   enabled. On Android, choose a new scope if a remembered project is missing.
2. Expect two separate issues for the two verified environments. A new release
   alone does not split a group. Resolving staging leaves production open.
3. Use **Filters** to narrow the list to a release. A row shows the highest
   severity among matches and opens the latest match. Check the selected
   occurrence's ID, time, environment, service, release and application frames.
   A missing release stays unknown.
4. On web, use **History** to choose an occurrence. When filters exclude
   events, choose **All events** to compare releases and **Return to matches**
   to resume the investigation. If the occurrence expired, **Open latest
   retained occurrence** selects a different example explicitly.
5. To resolve, reopen or delete from a multi-project web view, use **Work in
   this project** in detail. Review the entire group's scope, including events
   outside the filter. Android fixes the owning project when opening detail.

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

On web, open **Keyboard shortcuts** or press **?** when shortcuts are enabled.
Use **Shift + click** for a range or **Select displayed issues** for the
eligible rows in the loaded list. Unloaded pages are excluded.
After a bulk action, expand **Issues needing attention**
for individual results. An unconfirmed write may have succeeded. Refresh
before trying again. Deletion cannot recall a request already in flight.

A new issue or regression can trigger a signed webhook and opt-in Android alerts.
Repeated occurrences of an open issue do not generate those transitions. Delivery
and issue state have [separate lifecycles](specification.md#7-automation-delivery).
For a failed webhook, open **Issue Delivery** in the owning project on the web.
**Retry delivery** requires an enabled project, verified history and a
dead-lettered delivery with no retry pending. Check the current destination
and the receiver's history before choosing **Queue retry**. The destination
may have changed and the retry can start external work again.
If the outcome is uncertain, check delivery history before any further action.

## Move between web and Android

Keep the English console compact, familiar to Sentry users and readable in light
and dark themes. Make account controls, project selection and sign-in recovery
easy to find without displacing diagnostics. On a phone, keep long project names,
application frames and the return path to the list usable at small widths.

Signed-in operators share saved views and favorite projects between web and
Android. Choosing production on the phone leaves the browser's staging
selection intact. On web, open **Saved views** to save or rename a view.
Search text is omitted by default. Choose **Delete view** beside the view
on web or under its options on Android. Review the name and scope before
**Confirm deletion**. Cancel keeps the saved view. Deleting a shared view
removes it from every device on that account. Deleting a browser-only view
affects just that profile. The issues remain intact.

If another device changed the library,
review the refreshed views before choosing **Retry draft** or **Discard draft**.
If the view to be removed changed, discard the draft and review that view again.
See [local and shared actions](specification.md#local-and-shared-actions)
for storage and import rules.

On web, open **Appearance** in the sidebar or, when signed in, choose
**Account menu → Settings → Preferences**. Review the scope of **Clear local
preferences** before choosing **Confirm clearing**. This clears local settings
and archive markers for the current data source, including saved views in
standalone mode. Shared views, favorites and account theme remain available.
The browser can also retain the signed-in project selection and a separate
copy of legacy views for import, including any saved search text.

On [Android Preview](android.md#triage-on-the-phone), go from a dashboard
count to matching issues, inspect the selected occurrence and choose a
group action. **Views** reopens saved filters. **Settings** includes the
list of issues hidden on this device. Provisioning, bulk changes and
permanent issue deletion remain outside the app. The operator controls
push enrollment and APK installation.
Screenshots and recording are allowed. Use synthetic data for public evidence.

The [shared interface](design-system.md) distinguishes environment, severity,
status and assignment. In detail the web header shows the group's highest
retained severity. Android shows the selected event's level when available.
Both can be correct if the same group contains warnings and errors.

## Assign an issue to Dot

### Set up email

The [configured owner](examples/intexuraos-home-dev/runbooks/operations.md#configure-dot)
uses one recipient across projects. Google sign-in alone leaves Gmail disconnected.

1. Open **Account menu → Settings → Dot integration** on the web or use
   [Android settings](android.md#connect-gmail).
   Check the sender and choose **Connect Gmail**. From the private console,
   sign in to the public settings page with the same account and choose
   **Connect Gmail** there. Grant separate send access in the browser.
   SentryBox cannot read your mailbox.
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
before confirming again. A [component and operation](specification.md#dot-assignments)
on the second line of a description can be shared. For a multiline report
over 512 characters, the email uses the selected occurrence’s title as the
description. Dot can verify the full occurrence through the assignment ID.
Unsafe titles, unsupported short descriptions and sensitive instructions
can still block the email.

**Dot · Unavailable** means an earlier assignment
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
