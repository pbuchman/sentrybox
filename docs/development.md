# Developing a change

[Project map](README.md) · [Local setup](../CONTRIBUTING.md) · [Verification](testing.md)

## Before editing

1. Check `git status -sb`, the target branch, base SHA and existing work.
   Isolate your change on a branch. Use a separate worktree when local
   drafts overlap. For installed behavior establish the actual running
   version separately.
2. Describe the observable outcome for an operator, SDK, client or integration.
   Check the [decision record](decisions.md) and current contract. Trace the
   relevant path through [the components](architecture.md) and tests.
   State how each significant step will be verified.
3. For a defect, reproduce the smallest failing case. Distinguish the observed
   symptom from the suspected cause. Compare inputs, persisted state and
   the client result before choosing a layer to fix. If reproduction depends
   on unavailable private evidence, identify the gap and test what can be
   demonstrated locally.
4. Work within the request. Analysis ends with findings, planning with an
   executable plan. For implementation, resolve routine details from the
   repository and ask together about choices that materially affect the result.

## Implement and review

Fix the underlying cause and test adjacent behavior. Preserve unrelated work,
compatibility and recovery safeguards. A cleanup should leave observable
behavior intact unless the task explicitly changes it. Keep temporary plans
outside the maintained guides.

For independent work, assign a concrete scope, acceptance evidence and
documentation responsibility. Keep unresolved design choices with the person
or agent doing the investigation. The lead integrates all changes, examines
the complete diff and runs the applicable checks. For consequential changes
obtain an independent review of the actual diff, resolve findings and have
the reviewer check the final revision. When a specialist review is requested,
provide the relevant rendered screens and interaction context.

Use the [local checks](../README.md#development) and the [test selection
guide](testing.md). Verify the commands and links in edited instructions
without causing live effects. Update the documentation again after review fixes.

## Changing the interface

Start at the [design system](design-system.md). Follow the procedure for
[adding a view](design-system/workflow.md#add-a-view),
[changing a view](design-system/workflow.md#change-a-view) or
[extending a shared component](design-system/workflow.md#extend-the-system).
Use the [finish checklist](design-system/workflow.md#finish-the-change).
Include before and after evidence from affected clients and themes in review.
Never let CI accept visual references automatically. A fresh contributor
must be able to apply a changed rule from the repository alone.

### Transfer this process to another application

The [portable Material 3 skill](../skills/adopt-material-3/SKILL.md) includes
the migration sequence, platform adapters, a worked example and a starter
inventory with an optional checker. Give the entire directory to a contributor
in the target project. Start with its product and platform constraints.
SentryBox uses its own [screen registry](design-system/screens.md) and
source checks. Keep the example inventory out of this project's runtime.
When changing the skill, exercise it in an isolated target without access
to chat history and run the [skill checks](testing.md#select-checks).

## Documentation impact

Use the [area matrix](README.md#change-matrix) for code, tests, process and
tool changes. Update each passage that would otherwise become false. For
example, changing the Dot assignment ID affects the API contract, the
email format, the skill's verification instructions and their tests.
For a durable decision, record the date, reason, consequences, supporting
evidence and any previous decision it replaces. Update the current contract
in the same change.

Stage intended new files so the offline check can distinguish them from
local drafts. From the repository root run

```sh
pnpm docs:check
pnpm test:docs
```

The first command checks required documents, navigation and local link
targets, including anchors and images. The second runs the checker tests.
To reproduce the PR impact check locally, commit the candidate change,
ensure the target ref is current and put the proposed PR description in a
file outside the checkout. For a PR targeting main, run

```sh
pnpm docs:check --base origin/main --pr-body-file /tmp/sentrybox-pr-body.md
```

The checker compares the PR head to its merge base. For **each** affected
area, change a relevant guide or explain why its documented guarantees still
hold. Use the exact area keys from the matrix and the
[PR template](../.github/pull_request_template.md). For example:

```markdown
## Documentation impact

- `domain` — `docs/specification.md` — Updated the grouping contract.
- `web` — `docs/product.md` — Updated the investigation workflow.
- `server` — `unchanged` — The query batches lookups while preserving the API response, ordering and transaction boundary.
```

A matching file change satisfies the mechanical check. Reviewers check
whether the explanation covers the actual change, including effects on
other surfaces. Generic claims such as “no impact” are insufficient.
Documentation-only PRs still need valid links. Eligible Dependabot updates
limited to dependency changes retain structural checks without a manual
explanation. Mixed changes follow the ordinary rules.

## Pull requests and delivery

Summarize behavior, verification, compatibility, migrations and remaining
risks. The [quality job](../.github/workflows/ci.yml) checks documentation
on PR creation, updates, reopening and description edits. Application
checks run on the PR. Keep the single `quality` job required by the
[dependency merge policy](../scripts/ci/dependabot-merge.mjs). Consult
[contributing](../CONTRIBUTING.md#pull-request-checks) for eligible updates.
[Android verification](../.github/workflows/android.yml) runs separately
for matching paths.

Check the tested revision and required results before an authorized merge.
A main push publishes an image and can cause a configured installation to
deploy, even for documentation changes. Review [operations](operations.md)
first. Do not infer permission for a manual deployment, protected control
installation, Android publication or configuration snapshot from a merge
request. For explicit end-to-end delivery, follow the authorized steps
through independent verification of the requested target. A failed or
uncertain submission requires reconciliation before another attempt.

Report the result as soon as it is verified. Include the revision, checks,
affected guides or specific exclusions, and outstanding acceptance or
monitoring. State separately what was merged, published, installed and
observed. Leave final visual approval open when the owner reserved it.
