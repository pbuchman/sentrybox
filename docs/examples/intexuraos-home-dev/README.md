# IntexuraOS on Home Dev

These runbooks assume an [initialized Home Dev database](runbooks/project-configuration.md#database-prerequisite).
An empty host needs a separately reviewed initialization procedure.
For a first local installation, use the [standalone setup](../standalone/README.md).

## Deployment shape

- `errors.intexuraos.cloud` provides public, write-only Envelope ingest.
- The baseline restricts operator access to the tailnet. An optional
  [Internet operator listener](runbooks/network-exposure.md#optional-internet-operator)
  supports authenticated web and Android users. Machine access, readiness
  and metrics stay private. Verify the selected profile on the installation.
- GitHub Actions publishes immutable `ghcr.io/pbuchman/sentrybox:sha-<commit>`
  images. The [approved index digest](runbooks/protected-control.md#identify-the-approved-image)
  selects the runtime. Changes to `deploy/home-dev` take effect only after a
  separate [control installation](runbooks/protected-control.md#install-for-the-first-time-or-update-protected-control).
- Live SQLite data is stored under
  `/var/lib/sentrybox/data`. Checkpoints live under `/var/lib/sentrybox/backups`
  and protected deployment and monitor state under `/var/lib/sentrybox-deploy`.
- A five-minute host monitor checks readiness, live-data thresholds, retention,
  delivery failures, response pressure, backup posture, and restore-test age.
- The reference scripts have no external backup target. Scheduled external backup
  therefore reports `disabled_degraded` instead of claiming success or
  accumulating unbounded root-filesystem snapshots. Pre-deployment rollback
  snapshots and local retained-snapshot scrubs remain bounded and independently
  verified.

See [release and deployment](../../operations.md#release-and-deployment) for
the handoff from image publication to the signed callback, independent host
verification and companion clients.

## Active runbooks

- [Project configuration](runbooks/project-configuration.md)
- [Protected control installation](runbooks/protected-control.md)
- [Network exposure](runbooks/network-exposure.md)
- [Operations and monitoring](runbooks/operations.md)
- [Backup and recovery](runbooks/backup-and-recovery.md)
- [Credential rotation](runbooks/credential-rotation.md)
- [Add an application](runbooks/onboard-application.md)

For product-neutral behavior and compatibility limits, return to the
[documentation index](../../README.md).
