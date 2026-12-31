# SentryBox Android Preview

The Android app embeds the shared React build in an APK and uses the device
browser for Workspace sign-in. To sign in over Wi-Fi or mobile data without
Tailscale, use an APK built for the public origin on a deployment with the
[Internet operator listener](examples/intexuraos-home-dev/runbooks/network-exposure.md#optional-internet-operator)
enabled. An APK built for a private `.ts.net` origin still needs Tailscale.
The installer and Preview catalog are publicly downloadable. Project access
requires an authorized session. The app omits issue deletion, bulk actions,
provisioning and machine credentials. Screenshots and screen recording are
allowed. Use synthetic data for shareable captures.

## Sign in and reconnect

Use [Android 8.0 (API 26)](../apps/mobile/android/variables.gradle) or newer
with an enabled [WebView provider](../apps/mobile/android/app/src/main/java/com/sentrybox/mobile/MainActivity.kt)
at version 111 or later. If the app asks for a newer browser component,
update or enable Android System WebView or Chrome, then reopen SentryBox.

Choose **Sign in with Google** and finish in the browser with the authorized
Workspace account. If the browser flow was interrupted, choose **Cancel
sign-in** in the app before starting again. On a connection failure, restore
network access and tap **Retry**. Check the last verified response time
before interpreting cached results. Reconnect before sending a shared change.

**Sign out** ends this device's session. **Sign out everywhere** requires
separate confirmation. If the app reports that server sign-out was not
confirmed, verify [session revocation](examples/intexuraos-home-dev/runbooks/backup-and-recovery.md#login-outages-and-revocation)
before assuming the other sessions have ended.

## Triage on the phone

Use the bottom bar for **Dashboard**, **Issues**, **Views** and **Settings**.
Issue detail keeps the project fixed and uses the space for diagnostics.
Back returns to the list and its filters when you opened the issue there.

1. **Choose projects.** Tap the project name or count on Dashboard or Issues.
   In **Single**, tap one project or **All projects** to switch immediately.
   In **Multiple**, select 2–20 available projects and tap **Apply**.
   Closing discards the draft selection. Stars update favorites separately.
   Selecting every current project as a set keeps that list fixed. **All
   projects** also includes projects added later.
2. **Read the dashboard.** **Open issues** covers all time, including issues
   hidden on this device. **New** and **Reopened** show issues still open
   from the last 24 hours. **Events** and **Event trend** open the matching
   issues by receipt time, including resolved groups. Each shortcut uses
   the dashboard's time boundary. A failed refresh can leave the last
   verified figures visible. Check their timestamp and refresh again.
   Expand quiet projects to see those with zero
   open issues. Check **Environments** for receipt information.
3. **Narrow the list.** Choose a time range or use **More ranges** for
   custom UTC bounds. **Filters** offers Open, Resolved, All and Hidden,
   plus environment, level, service, release and text search. **Reset**
   prepares the default open list for the current projects and sort order.
   Tap **Apply filters** to update the list. For all-time open issues, **Include
   hidden issues** uses the dashboard selection. Removing the chip leaves
   local hiding intact.
4. **Inspect an occurrence.** Tap an issue to see **Stack trace** first.
   **In-app** prioritizes recent application frames. **All** restores SDK
   order. Expand a frame for available details. Use the occurrence arrows
   or **View timeline** to compare retained events. Check the UTC timestamp
   in the table and the full ID under **Identifiers & release**. **Raw JSON**
   shows retained diagnostic context, including tags and breadcrumbs. The original SDK
   payload and source files are unavailable.
5. **Choose an action.** Swipe an open issue right to reveal **Resolve**
   or left to reveal **Hide**. Tap the shortcut to open **Issue actions**
   in detail. A swipe alone changes nothing. Choose **Mark as Resolved** or
   **Reopen** and confirm for the entire group. **Hide on this device**
   leaves the shared status unchanged. To undo it, open
   **Settings → Hidden issues on this device**, select the issue and choose
   **Issue actions → Restore on this device**. **Open in web** in the header
   or **Issue actions** opens the selected occurrence in the web console. [Assign to Dot](product.md#confirm-one-issue)
   has its own confirmation from the Issues card or detail.

**Last seen** describes the group. For the selected event, check the
occurrence timestamp and ID. **View timeline** includes retained events
outside the filters. If the selected event expired, explicitly pick another
or use **Open latest retained occurrence** when available. A shared status
change needs a verified occurrence in one environment and an enabled
project. After a conflict, review the refreshed group. If the result
remains uncertain, choose **Check current status** before deciding whether
to try again.

Use **Save** in Issues to name the current view. Include search text only
when you want it stored with the shared view. **Views → New view** starts
in the Issues filters. Open a saved view to load its filters. Its options
sheet offers **Open issues** and **Delete view**. Confirming deletion
removes the shared view from all devices. To keep a different set of
filters, open the view, change the filters and save under a new name.

A view saved from a dashboard shortcut [keeps its time boundary](../apps/web/src/mobile/issues.test.tsx)
across devices. For a fresh 24-hour window, refresh **Dashboard** and open
**New**, **Reopened** or **Events** again. Ordinary time ranges in **Issues**
use occurrence time.

**Settings** shows the signed-in account, connection state and instance
host. **About** identifies the installed APK by version and build code.
The host comes from the configured operator origin and the version from
the installed build, independently of any update offer. The instance and
relative time display are read-only. Scroll for Dot integration when
available, notification preferences, theme and Preview updates. The Dot row
shows the Gmail connection status when closed. Expand the row to see the
same status with the available actions.

The theme setting controls the content inside SentryBox. The status and
navigation bars follow Android appearance, including when you switch
the system theme with the app open. If Android cannot load a supported
WebView, the app shows a native recovery message before sign-in. Update
or enable the browser component and reopen the app.

## Manage alerts

In **Settings → Notifications**, select the project environments to follow.
**Select production only** replaces the draft with the available `prod`
and `production` entries. Tap **Save notification choices** and confirm the
first opt-in. Allow notifications in Android. If preferences were saved but
registration failed, check **Android notification settings**. Registration
requires push support in both the build and the server, plus Google Play
services on the phone.

Environment choices apply across devices on the account, independently
of dashboard filters. **Disable on this device** leaves other devices alone.
To stop alerts across the account, deselect all environments, tap
**Clear all subscriptions** and choose **Confirm removal**.

Tap an alert to open the exact occurrence. If verification fails, reconnect
and choose **Retry alert**. An expired or inaccessible alert cannot open
a substitute event. See the [alert contract](specification.md#7-automation-delivery).

## Connect Gmail

For the configured owner, **Settings → Dot integration → Connect Gmail**
opens the fixed public settings page in the system browser. Sign in there
with the same account and complete the separate consent. The app passes
neither addresses nor credentials to the browser. The server handles the
callback. Return to the app to recheck the session. After a cold start,
open settings again and check the connection.

Follow the [owner workflow](product.md#assign-an-issue-to-dot) to save or
change the recipient and confirm a single assignment. Android Back closes
the confirmation before submission. The email link opens the issue in
the browser. It contains no login credential.

## Appearance and interaction

The embedded shell uses the shared [emphasis and motion rules](design-system.md#emphasis-by-task).
The all-time dashboard action is separate from the three 24-hour actions.
A selected filter changes shape and shows a check while its hit area stays
fixed. System Back still dismisses the active sheet before leaving a screen.
Use the [device protocol](testing.md#native-startup-and-appearance) for the
separate native recovery heading and scrollable instruction. Both read
generated day and night resources without loading the console.

## Build and evidence

1. With Node 22.23.2 and pnpm 10.29.3, run `pnpm install --frozen-lockfile`, `pnpm build`, and `pnpm --filter @sentrybox/web build:mobile` from the root.
2. With Node 24.23.0 and JDK 21, run `pnpm install --frozen-lockfile`, `pnpm run check:licenses`, `pnpm audit --audit-level=high`, `node scripts/sync.mjs`, and `pnpm exec cap sync android` from `apps/mobile`. From `android` run `./gradlew assembleDebug testDebugUnitTest lintDebug`. Use Android SDK platform 37 and build-tools 36.0.0. Without a configured origin the app opens its offline recovery screen. Preserve the operator origin when upgrading a signed app.
3. Run device checks on synthetic data. Report emulator/API, exact application and server revision, debug or release signature class, APK SHA-256, and expected versus observed result. A test passing in Node, SQLite, or an emulator is not acceptance of Workspace, Tailscale, FCM, or installation on the operator's phone.

## Approved configuration only

The build reads the HTTPS `SENTRYBOX_ANDROID_ORIGIN` and the distinct `SENTRYBOX_ANDROID_PREVIEW_CATALOG`. Release builds require both non-secret selectors. The FCM client is off unless `SENTRYBOX_FCM_ENABLED=true` and a matching authorized Firebase client configuration is provisioned. The server defaults to push off. The protected runtime environment may specify one non-secret `ERROR_HUB_FCM_PROJECT_ID` (in addition to the required HMAC references and optional Grafana URL). Enable it only with an existing owner-approved keyless FCM token provider. The provider must expose the fixed local Unix socket on the read-only app auth mount, owned by the runtime user, mode 0600. It serves only GET `/v1/fcm-token` as JSON with exactly `projectId`, the Firebase Messaging `scope`, `accessToken` and integer `expiresIn` (seconds, at most 3600). This contract grants no identity, IAM, or bootstrap access. If the socket is missing or unsafe at startup SentryBox leaves push disabled. An unavailable provider after startup makes delivery retry without sending. There is no ambient ADC, copied service account key or change to the two-entry HMAC credential file. Do not copy any server key into the Android build, reuse another app's Firebase settings or create credentials for this workflow. The app uses a private notification channel and requests Android permission only when an operator enables it. Firebase accepting a message is not proof of phone delivery.

## Install and update

For a first installation or an upgrade from 0.1.4, download the approved APK from [GitHub Releases](https://github.com/pbuchman/sentrybox/releases) and install it over the existing package. Preserve the app data. Version 0.1.4 only reads the legacy operator catalog and cannot discover GitHub releases itself.

The signed-in app checks the [Preview catalog](https://pbuchman.github.io/sentrybox/preview/index.json)
on startup, every six hours during use, and on return to the foreground if
the interval elapsed. **Settings → Updates → Check for an update** reads
only metadata. The update banner shows the version and download size.
On narrower screens the actions move together below that information.
**Later** dismisses the banner while keeping the offer in Settings.

Choose **Download and install** for the displayed version. Use **Cancel
download** to stop a transfer. Android may request permission to install
from this source. After granting it, return to SentryBox and tap **Install**.
A transfer completed in the background waits for a foreground action.
Confirm or cancel in the Android installer. If the update fails, check
the installed version in **About** before trying again.

The updater reads the pinned Pages URL directly and accepts only exact release URLs for this repository. Only the installer may redirect to GitHub's HTTPS release asset hosts. The updater sends neither an operator session nor a GitHub token. The app checks size, SHA-256, package, Android compatibility, version, version code and current signing certificates before handing the file to Android. An account change invalidates the previous offer.

## Sign and publish Preview

Track Android versions independently of server releases. Both use repository
tags, so verify that the proposed `vX.Y.Z` tag is unused. Resolve collisions
with the release owner before publishing. Never move an existing tag.
Verify the [running server](operations.md#release-and-deployment) supports the
client first. The [Android workflow](../.github/workflows/android.yml) verifies
a debug build. Keep release signing, public distribution, catalog promotion
and device installation within the authorized scope for each action.

1. Use a reviewed revision merged to main after successful CI and Android verification. Build privately from that exact revision. Keep the approved SentryBox keystore and build inputs outside the worktree and pass them through the owner-approved protected environment. Keep signing local. Preserve `com.sentrybox.mobile`, the installed signing identity and the approved operator origin. Never publish draft binaries, credentials, signing files or local configuration.
2. Increase both `SENTRYBOX_ANDROID_VERSION_NAME` and `SENTRYBOX_ANDROID_VERSION_CODE` beyond the previously distributed versions, including withdrawn builds. Use three numeric components of up to six digits each, without leading zeros, and an integer code from 1 through 2,100,000,000 (see the [release checks](../apps/mobile/scripts/release-guards.mjs) and [UpdatePolicy](../apps/mobile/android/app/src/main/java/com/sentrybox/mobile/UpdatePolicy.kt)). Set `SENTRYBOX_ANDROID_PREVIEW_CATALOG` to `https://pbuchman.github.io/sentrybox/preview/index.json` and `SENTRYBOX_ANDROID_CERT_SHA256` to the approved public certificate fingerprint. For FCM set `SENTRYBOX_ANDROID_FIREBASE_PROJECT_ID`, then temporarily stage the matching Firebase Android client configuration in the ignored app input with owner-only permissions. Remove the staged copy when verification finishes.
3. Run `node apps/mobile/scripts/release-guards.mjs check-config`, the build checks above and `node --test scripts/updates/*.test.mjs`. Build with `./gradlew --no-daemon assembleRelease` from `apps/mobile/android`. Run `node apps/mobile/scripts/release-guards.mjs verify-apk <apk> <metadata-output>` from the root. Independently verify the signature, version, SHA-256, embedded assets and absence of private material before publication.
4. After release approval, create a public **prerelease** at tag `vX.Y.Z` targeting the verified main commit, with exactly one uploaded asset named `SentryBox-X.Y.Z-android.apk`. Publishing a release alone leaves the catalog unchanged. Stable releases remain separate.
5. Verify the repository uses GitHub Actions for Pages. A settings change requires separate authority. Run [Publish Android Preview](../.github/workflows/update-feed.yml) on main with the release `tag`, verified APK `sha256` and public signing certificate `certificate` (both lowercase SHA-256 hex). The workflow checks the tag, main ancestry and successful main release run, anonymously downloads the APK and repeats package verification. Only the generated catalog and a Pages marker are deployed.
6. Confirm the live catalog matches the local metadata and independently verify the public download. On the physical phone, update from a version that already supports Pages to a newer authorized release through the banner, without ADB. Test Wi-Fi and mobile data with Tailscale off for the public origin or on for a private origin. Verify cancellation, signature and integrity failures, retained session and project preferences, and receipt of both new and regressed error notifications. Report the first manual install separately from channel acceptance.

## Device acceptance

Keep separate results for the build, emulator, physical installation,
device behavior, public update channel and phone notification receipt.
Mark untested cases explicitly. Check the following behavior where relevant.

- For [interface changes](testing.md#compare-android-screens), check touch
  targets, TalkBack order and labels, large text, keyboard clearance and
  system Back on Android. Identify any fixture-only build separately from
  the APK intended for distribution.
- Real Workspace login, unauthorized account rejection, restart, session
  revocation and reconnection after an offline failure.
- Correct project, issue and selected occurrence. Check cross-client changes
  against the [shared and local actions](specification.md#local-and-shared-actions).
- Upgrade from the previous signed Preview through the banner. With synthetic
  data verify that obsolete clients cannot create or modify assignments.
  Use the [Dot checks](testing.md#check-a-dot-assignment) with a fake provider.
  Cancel consent, return as the same account, then switch accounts. Check
  that addresses and approval cannot carry over. Verify an assignment from
  All projects, keyboard and rotation behavior, cancellation, an uncertain
  response, and restart without resubmission. During address changes, check
  that the keyboard and sticky header leave the input visible. A restored
  block must show **Dot · Unavailable** without an action or instructions.
  Switch Dot Off from the web and check that the phone hides the action,
  status and instructions on refresh.
- On an opted-in phone with an authorized synthetic project and environment,
  observe one alert on creation, none for a repeat, none for manual reopen
  and one for a regression after resolution. Include a closed-app check
  and open the notification to verify its destination. Provider acceptance
  alone does not establish receipt.

Agree the extent of repeat device testing for the release. Claim channel
acceptance only after observing the banner upgrade above.

## Compatibility and recovery

Deploy a compatible server first. Preserve and verify a restorable backup
before any deployment. Review [schema 016](specification.md#6-grouping-and-issue-lifecycle)
and the [restore procedure](examples/intexuraos-home-dev/runbooks/backup-and-recovery.md#restore-event-data-with-a-fresh-session-directory).
Older clients need an update to use Dot. A server unable to open schema 016
requires forward repair.

For an update incident, run the same workflow with `tag=withdraw` and both fingerprints omitted. Verify that the published Preview index has `android: null`. A withdrawal takes effect on the next successful check. It leaves the GitHub release and installed copies intact. The installed version remains usable if a download, signature check, or Android approval fails. Deliver fixes as a newly reviewed version with a higher code signed by the same SentryBox identity. Never ship a downgrade. Never claim a published release or accepted device update from a build log alone.
