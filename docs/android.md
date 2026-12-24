# SentryBox Android Preview

The Android app embeds the shared React build in an APK. It uses the device
browser for Workspace sign-in. On a deployment with the
[Internet operator listener](examples/intexuraos-home-dev/runbooks/network-exposure.md#optional-internet-operator)
enabled, users on Wi-Fi and mobile data can sign in without Tailscale. The
installer and Preview catalog are publicly downloadable. Project access
requires an authorized session. The app omits issue deletion, bulk actions,
provisioning and machine credentials. Screenshots and screen recording are
allowed. Use synthetic data for shareable captures.

Open **Agent queue** from the menu to see the shared queue. Within one enabled project, choose **Send to agent** from the issue list or select an exact occurrence in the issue first. The issue shows the saved instructions and the latest response. You can edit queued or blocked requests, retry a blocked task, or cancel an active one. Writes require a connection. After an uncertain response, check the current task before trying again. See [agent queue](specification.md#agent-queue).

## Connect Gmail

For the configured owner, **Account and settings → Django → Connect Gmail**
opens the fixed public settings page in the system browser. Sign in there
with the same account and complete the separate consent. The app passes
neither addresses nor credentials to the browser. The server handles the
Gmail callback. Return to the app to recheck the session. Django settings
reopen once for the same verified account. After a cold start, open the
menu again and check the connection.

Follow the [shared notification workflow](product.md#notify-django-by-email)
for tests, settings and individual assignments. HTTPS task links in mail
open a read-only browser view. They carry no login or claim credential.

## Build and evidence

1. With Node 22.23.2 and pnpm 10.29.3, run `pnpm install --frozen-lockfile`, `pnpm build`, and `pnpm --filter @sentrybox/web build:mobile` from the root.
2. With Node 24.23.0 and JDK 21, run `pnpm install --frozen-lockfile`, `pnpm run check:licenses`, `pnpm audit --audit-level=high`, `node scripts/sync.mjs`, and `pnpm exec cap sync android` from `apps/mobile`. From `android` run `./gradlew assembleDebug testDebugUnitTest lintDebug`. Use Android SDK platform 37 and build-tools 36.0.0. Without a configured origin the app opens its offline recovery screen. Preserve the operator origin when upgrading a signed app.
3. Run device checks on synthetic data. Report emulator/API, exact application and server revision, debug or release signature class, APK SHA-256, and expected versus observed result. A test passing in Node, SQLite, or an emulator is not acceptance of Workspace, Tailscale, FCM, or installation on the operator's phone.

## Approved configuration only

The build reads the HTTPS `SENTRYBOX_ANDROID_ORIGIN` and the distinct `SENTRYBOX_ANDROID_PREVIEW_CATALOG`. Release builds require both non-secret selectors. The FCM client is off unless `SENTRYBOX_FCM_ENABLED=true` and a matching authorized Firebase client configuration is provisioned. The server defaults to push off. The protected runtime environment may specify one non-secret `ERROR_HUB_FCM_PROJECT_ID` (in addition to the required HMAC references and optional Grafana URL). Enable it only with an existing owner-approved keyless FCM token provider. The provider must expose the fixed local Unix socket on the read-only app auth mount, owned by the runtime user, mode 0600. It serves only GET `/v1/fcm-token` as JSON with exactly `projectId`, the Firebase Messaging `scope`, `accessToken` and integer `expiresIn` (seconds, at most 3600). This contract grants no identity, IAM, or bootstrap access. If the socket is missing or unsafe at startup SentryBox leaves push disabled. An unavailable provider after startup makes delivery retry without sending. There is no ambient ADC, copied service account key or change to the two-entry HMAC credential file. Do not copy any server key into the Android build, reuse another app's Firebase settings or create credentials for this workflow. The app uses a private notification channel and requests Android permission only when an operator enables it. Firebase accepting a message is not proof of phone delivery.

## Install and update

For a first installation or an upgrade from 0.1.4, download the approved APK from [GitHub Releases](https://github.com/pbuchman/sentrybox/releases) and install it over the existing package. Preserve the app data. Version 0.1.4 only reads the legacy operator catalog and cannot discover GitHub releases itself.

The signed-in app checks the [Preview catalog](https://pbuchman.github.io/sentrybox/preview/index.json) on startup, every six hours during use, and on return to the foreground if the interval elapsed. Check immediately from Settings. Checking only reads metadata. Choose **Download and install** to download the version shown in the banner. Android requests permission to install from this source if necessary. Return to SentryBox and choose Install again after granting it. Confirm or cancel in the Android installer. A download completed in the background waits for a new foreground action.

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
2. Increase both `SENTRYBOX_ANDROID_VERSION_NAME` and `SENTRYBOX_ANDROID_VERSION_CODE` beyond the previously distributed versions, including withdrawn builds. Use three numeric components for the name and a positive integer for the code (see [UpdatePolicy](../apps/mobile/android/app/src/main/java/com/sentrybox/mobile/UpdatePolicy.kt)). Set `SENTRYBOX_ANDROID_PREVIEW_CATALOG` to `https://pbuchman.github.io/sentrybox/preview/index.json` and `SENTRYBOX_ANDROID_CERT_SHA256` to the approved public certificate fingerprint. For FCM set `SENTRYBOX_ANDROID_FIREBASE_PROJECT_ID`, then temporarily stage the matching Firebase Android client configuration in the ignored app input with owner-only permissions. Remove the staged copy when verification finishes.
3. Run `node apps/mobile/scripts/release-guards.mjs check-config`, the build checks above and `node --test scripts/updates/*.test.mjs`. Build with `./gradlew --no-daemon assembleRelease` from `apps/mobile/android`. Run `node apps/mobile/scripts/release-guards.mjs verify-apk <apk> <metadata-output>` from the root. Independently verify the signature, version, SHA-256, embedded assets and absence of private material before publication.
4. After release approval, create a public **prerelease** at tag `vX.Y.Z` targeting the verified main commit, with exactly one uploaded asset named `SentryBox-X.Y.Z-android.apk`. Publishing a release alone leaves the catalog unchanged. Stable releases remain separate.
5. Verify the repository uses GitHub Actions for Pages. A settings change requires separate authority. Run [Publish Android Preview](../.github/workflows/update-feed.yml) on main with the release `tag`, verified APK `sha256` and public signing certificate `certificate` (both lowercase SHA-256 hex). The workflow checks the tag, main ancestry and successful main release run, anonymously downloads the APK and repeats package verification. Only the generated catalog and a Pages marker are deployed.
6. Confirm the live catalog matches the local metadata and independently verify the public download. On the physical phone, update from a version that already supports Pages to a newer authorized release through the banner, without ADB. Test both Wi-Fi and mobile data with Tailscale off. Verify cancellation, signature and integrity failures, retained session and project preferences, and receipt of both new and regressed error notifications. Report the first manual install separately from channel acceptance.

## Device acceptance

Keep separate results for the build, emulator, physical installation,
device behavior, public update channel and phone notification receipt.
Mark untested cases explicitly. Check the following behavior where relevant.

- Real Workspace login, unauthorized account rejection, restart, session
  revocation and reconnection after an offline failure.
- Correct project, issue and selected occurrence. Check cross-client changes
  against the [shared and local actions](specification.md#local-and-shared-actions).
- Test a signed upgrade from Preview 0.1.9 through the banner. With synthetic
  data verify that 0.1.9 only queues, even with the owner's notification
  default enabled. After updating, check the selected occurrence in a
  single-issue preview, **Queue only**, and separate task and mail status.
  Edit instructions after acceptance and check the revision warning in
  the queue and issue. Open an issue from a full queue while delivery
  checks are slow. Verify that navigation can proceed before all checks finish.
  On a test installation with a fake provider, cancel consent, return as the
  same account, then switch accounts. Check that the previous addresses and
  approval cannot carry over. Verify sign-in and reload of a task link in the
  browser. Keep any [live trials](examples/intexuraos-home-dev/runbooks/operations.md#configure-dotmail)
  separate.
- On an opted-in phone with an authorized synthetic project and environment,
  observe one alert on creation, none for a repeat, none for manual reopen
  and one for a regression after resolution. Include a closed-app check
  and open the notification to verify its destination. Provider acceptance
  alone does not establish receipt.

Agree the extent of repeat device testing for the release. Claim channel
acceptance only after observing the banner upgrade above.

## Compatibility and recovery

Deploy a compatible server first. Preserve and verify a restorable backup
before any deployment. Review [migrations 013–015](specification.md#6-grouping-and-issue-lifecycle)
for alerts, the queue and assignment email. An image without schema 015
support cannot open the migrated event database. Repair forward. Older
clients can still use the existing queue routes without sending email.

For an update incident, run the same workflow with `tag=withdraw` and both fingerprints omitted. Verify that the published Preview index has `android: null`. A withdrawal takes effect on the next successful check. It leaves the GitHub release and installed copies intact. The installed version remains usable if a download, signature check, or Android approval fails. Deliver fixes as a newly reviewed version with a higher code signed by the same SentryBox identity. Never ship a downgrade. Never claim a published release or accepted device update from a build log alone.
