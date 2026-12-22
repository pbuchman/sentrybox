# SentryBox Android Preview

The Android app embeds the shared React build in an APK. It uses the device browser for Workspace sign-in against the private Tailscale listener. It does not expose issue deletion, bulk actions, provisioning, or agent actions. Nothing in the APK changes the existing SDK ingest, operator web, skill or worker authentication.

## Build and evidence

1. With Node 22.23.2 and pnpm 10.29.3, run `pnpm install --frozen-lockfile`, `pnpm build`, and `pnpm --filter @sentrybox/web build:mobile` from the root.
2. With Node 24.23.0 and JDK 21, run `pnpm install --frozen-lockfile`, `pnpm run check:licenses`, `pnpm audit --audit-level=high`, `node scripts/sync.mjs`, and `pnpm exec cap sync android` from `apps/mobile`. From `android` run `./gradlew assembleDebug testDebugUnitTest lintDebug`. Use Android SDK platform 37 and build-tools 36.0.0. Without a configured origin the app opens its offline recovery screen; do not add a different origin to an existing signed app.
3. Run device checks on synthetic data. Report emulator/API, exact application and server revision, debug or release signature class, APK SHA-256, and expected versus observed result. A test passing in Node, SQLite, or an emulator is not acceptance of Workspace, Tailscale, FCM, or installation on the operator's phone.

## Approved configuration only

The APK only reads the HTTPS `SENTRYBOX_ANDROID_ORIGIN` and optional dedicated `SENTRYBOX_ANDROID_PREVIEW_CATALOG` during build; these are non-secret endpoint selectors. The FCM client is off unless `SENTRYBOX_FCM_ENABLED=true` and a matching authorized Firebase client configuration is provisioned. The server requires both `ERROR_HUB_FCM_PROJECT_ID` and an approved `ERROR_HUB_FCM_CREDENTIAL_REF` in its existing protected configuration. Do not copy any server key into the Android build, reuse another app's Firebase settings or create credentials for this workflow. The app uses a private notification channel and requests Android permission only when an operator enables it. Firebase accepting a message is not proof of phone delivery.

## Candidate vs publication

`Android Preview candidate` is a manually dispatched, protected signing job and only creates an internal artifact. Set the intended version and strictly increasing code; build using the SentryBox signing identity, not a debug or MDC identity. `release-guards.mjs` verifies package, version, certificate, embedded assets and an absence of remote WebView configuration before generating candidate metadata. The job does not publish an APK or update an index. Do not enable the signing environment, FCM configuration, GitHub Pages or a release until authorized.

For an authorized release, independently verify the exact APK, approved signing identity, package metadata and SHA-256. Publish the exact asset in the intended repository and verify its accessibility to the authorized operator **before** independently publishing the Preview index. A private release asset that needs GitHub authentication cannot be fetched anonymously by the app; do not embed a token or widen visibility. Resolve the distribution boundary with the owner before publishing an index. For a first installation, deliver the signed APK through the approved channel. Future updates require an explicit download and explicit Android installer approval; checking a catalog never downloads or starts installation.

## Compatibility and recovery

Migration 013 is additive and records only post-migration transitions. Preserve and verify a restorable backup before any deployment. Do not start a pre-013 image against a migrated event database. Older clients that do not use the Preview catalog, Android account endpoints, or shared library can still call the existing web routes on the new server. For an update incident, withdraw the Preview pointer first. The installed version remains usable if a download, signature check, or Android approval fails. Deliver fixes as a newly reviewed version with a higher code signed by the same SentryBox identity; do not ship a downgrade. Never claim a published release or accepted device update from a build log alone.
