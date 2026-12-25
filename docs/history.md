# Historical milestones

[Project map](README.md) · [Current decisions](decisions.md)

Use this timeline to trace a change or recover the reason for a regression.
Follow the current guides for commands. Historical procedures and approvals
apply only to their original context.

| Date | Milestone | What to keep in mind |
| --- | --- | --- |
| July 2026 | [Initial design](https://github.com/pbuchman/sentrybox/commit/7d96192) and [documentation redesign](https://github.com/pbuchman/sentrybox/pull/28) | Early descriptions use the former product name. Some deployment variables retain it for compatibility. |
| November 2026 | [Atomic ingestion](https://github.com/pbuchman/sentrybox/pull/52), [rollback evidence](https://github.com/pbuchman/sentrybox/pull/55) and [worker isolation](https://github.com/pbuchman/sentrybox/pull/61) | Preserve the transaction, recovery and authorization boundaries when simplifying tests. |
| December 12, 2026 | [Production provisioning](https://github.com/pbuchman/sentrybox/pull/82) and [generic intake](https://github.com/pbuchman/sentrybox/pull/84) | Per-project edge changes are obsolete. Separate creation grants remain. |
| December 19–20, 2026 | [Lifecycle transitions](https://github.com/pbuchman/sentrybox/pull/92), [events skill](https://github.com/pbuchman/sentrybox/pull/94) and [environment grouping](https://github.com/pbuchman/sentrybox/pull/95) | Older examples can combine environments. Review [migration 11](specification.md#6-grouping-and-issue-lifecycle) before upgrading. |
| December 21, 2026 | [Operator authentication](https://github.com/pbuchman/sentrybox/pull/96) and [workflow simplification](https://github.com/pbuchman/sentrybox/pull/108) | The latter removed the historical archive, previous documentation checker, disposable preview and duplicate release checks. Its parent contains the retired materials. |
| December 22, 2026 | [Provisioning cleanup](https://github.com/pbuchman/sentrybox/pull/109), [Android](https://github.com/pbuchman/sentrybox/pull/110), [Internet access](https://github.com/pbuchman/sentrybox/pull/111) and [Preview updates](https://github.com/pbuchman/sentrybox/pull/114) | Check the selected installation profile. Android Preview is a signed client distribution channel, distinct from the removed temporary server preview. |
| December 24, 2026 | [Shared assignments](https://github.com/pbuchman/sentrybox/pull/118) and [global discovery](https://github.com/pbuchman/sentrybox/pull/119) | The queue, claims and deferred email were superseded by direct Dot assignments. |
| December 25, 2026 | [Direct Dot assignments](specification.md#dot-assignments) | Schema 016 archives earlier tasks and deliveries. The skill verifies one assignment from an email. |

## Look up retired material

In a checkout with history, inspect the files removed during the December
2026 cleanup and follow the history of the current contract with

```sh
git diff --name-status d3f7f76^ d3f7f76 -- docs scripts/docs
git log --follow -- docs/specification.md
```

Recover durable intent in the [decision record](decisions.md). Leave obsolete
plans, screenshots and one-off acceptance instructions in Git history.
