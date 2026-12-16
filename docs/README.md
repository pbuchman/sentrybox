# SentryBox documentation

This index separates the stable product contract from compatibility reference,
the example deployments, and historical implementation records.

## Product

- [Product overview](../README.md) — the problem SentryBox addresses, the
  operating model, current status, and development entry points.
- [Product and architecture contract](specification.md) — the stable,
  deployment-neutral scope, data model, behavior, and acceptance invariants.

## SentryBox Refined

This checkout includes the console and the [synthetic webhook investigation](../README.md#investigate-a-failing-webhook).
Use the [local demo](../README.md#try-the-local-demo) to repeat it. The links
below record the approved design and delivery process. For the behavior of
an installed version, use the documentation at its release tag.

- [Approved design](superpowers/specs/2026-12-13-sentrybox-refined-design.md) — operator workflows, data contracts, acceptance criteria and delivery rules.
- [Implementation plans and audit coverage](superpowers/plans/2026-12-13-sentrybox-refined.md) — API, console, preview, independent review and release.

## Reference

- [Image build inputs and verification](reference/image-builds.md) — pinned runtime, update procedure and measured clean rebuild results.

- [Normative Sentry compatibility](reference/sentry-compatibility.md) — tested
  SDK and protocol coverage, explicit unsupported capabilities, fidelity gaps,
  API and MCP limits, and storage semantics.

## Example deployment and operations

Start with the [standalone installation and first error](examples/standalone/README.md) to run a backend project, generate a DSN, download an event and rotate its key.

IntexuraOS on Home Dev is the reference deployment. These runbooks
describe that concrete installation; they are not requirements for every
SentryBox deployment.

- [Reference deployment overview](examples/intexuraos-home-dev/README.md)
- [Project configuration](examples/intexuraos-home-dev/runbooks/project-configuration.md)
- [Add an application to an existing installation](examples/intexuraos-home-dev/runbooks/onboard-application.md)
- [Network exposure](examples/intexuraos-home-dev/runbooks/network-exposure.md)
- [Operations and monitoring](examples/intexuraos-home-dev/runbooks/operations.md)
- [Backup and recovery](examples/intexuraos-home-dev/runbooks/backup-and-recovery.md)
- [Credential rotation](examples/intexuraos-home-dev/runbooks/credential-rotation.md)
- [Automation acceptance](examples/intexuraos-home-dev/runbooks/automation-acceptance.md)
- [Isolated preview and cleanup](examples/intexuraos-home-dev/runbooks/refined-preview.md)

## Historical

These records explain completed design and implementation decisions. They are
retained for context and are not current work queues or operating procedures.

- [Documentation redesign decision](archive/design/2026-07-30-documentation-redesign.md)
- [Documentation redesign implementation record](archive/implementation-plans/2026-07-30-documentation-redesign.md)
- [Core implementation plan](archive/implementation-plans/2026-07-28-error-hub-core-implementation.md)
- [Home Dev deployment and cutover plan](archive/implementation-plans/2026-07-28-home-dev-deployment-and-cutover.md)
- [IntexuraOS integration plan](archive/implementation-plans/2026-07-28-intexuraos-integration.md)
- [SentryBox rename plan](archive/implementation-plans/2026-07-29-sentrybox-rename.md)
- [Retired development cutover procedure](archive/cutover/dev-direct-cutover.md)
