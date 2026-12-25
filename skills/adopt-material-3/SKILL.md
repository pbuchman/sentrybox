---
name: adopt-material-3
description: Migrate an existing web, native Android or hybrid application to an enforceable Material 3 design system. Use for a product-wide audit, representative pilot, rollout, and contributor instructions that make new views and edits reproducible without chat history.
---

# Adopt Material 3 in an existing product

Leave the target repository able to answer four questions from a clean checkout.
Which component owns this view? Which template, controls and states implement a
new task? Where do I change a shared default? Which checks prove the result?
Preserve the product's workflows, identity, accessibility and platform behavior.

## Give this to a contributor

Copy this whole directory, including `references`, `assets` and `scripts`.
The receiving agent can open this file without a skill installer. For an
authorized implementation, give it the target project and this brief.

> Apply the process in `adopt-material-3/SKILL.md` to this existing project.
> Preserve its product behavior, brand and technology. Establish a measured
> baseline, implement and validate a representative pilot, then migrate
> every remaining applicable surface. Leave working shared defaults,
> local instructions for adding and editing views, runnable examples and
> enforced checks. Have fresh readers test the instructions. Return the
> original and final measurements, actual screenshots, decisions and
> unverified cases. Do not publish from this brief.

For an audit only, request steps 1 and 2 as a read-only assessment. For
publication follow the target project's separate instructions and authority.

## Start in the target

Read its project rules, product decisions, supported platforms, build scripts
and tests. Check revision and local work. Locate routes, UI entry points,
themes, shared libraries, overlays, error pages, settings, sign-in, permissions
and external handoffs. Name each actual rendering engine. A native shell with
web content needs two forms of verification.

Establish whether the request covers analysis, implementation, or publication.
For an audit or plan, report the findings and proposed stages without modifying
the project. With implementation authority carry the work through the agreed
scope and local verification. Preserve the target's review and release process.
Neither this package nor a past project's approvals authorize a live action.
Use synthetic records and isolated debug builds. Keep real accounts, payloads,
keys, private captures and installation settings out of examples and commits.

## Execute in order

1. **Baseline.** Follow [measurement and acceptance](references/verification.md).
   Map every reachable view, overlay, recovery branch and client-specific
   action to its owner and a reproducible state. Save the original renders
   and behavior before changing styles. Count visible records and steps to
   complete the critical task. State what could not be exercised.
2. **Choose the pilot.** Select the most used complete task with representative
   risk and strong evidence. Cover navigation, a stateful edit, an error and
   return where they exist.
   For a one-screen offline product, exercise the entire task, reversal,
   reset and recreation. Record inapplicable states with a reason. Do not
   invent errors, permissions or routes. Explain the scope. Pilot every
   affected rendering engine. Agree on measurable gates before the first
   comparison. Respect any explicit owner review point.
3. **Design once.** Apply [decision tables](references/decisions.md) in order.
   Resolve values against the target's approved theme and its real content.
   Write down the choices in the target and implement typed shared defaults
   before editing feature files. Use the [web adapter](references/web.md)
   for DOM clients, [Android adapter](references/android.md) for native UI,
   and both for hybrid apps. Keep existing frameworks unless replacement
   is expressly in scope.
4. **Prove the pilot.** Migrate its full path with real components and
   synthetic data. Compare the same states at the same sizes. Exercise failure,
   Cancel, repeated input, refresh and return. Fix regressions in the shared
   owner. Do not spread an unresolved design choice across more screens.
5. **Roll out.** Migrate the common shell, then complete related journeys
   in batches. Include secondary routes, destructive prompts, first-run,
   offline and platform-specific states. Retire each obsolete override and
   exception with its last use.
6. **Make it repeatable.** Complete the [target guide](assets/target-guide.md)
   using real target names, exact commands and relative links. Put a short
   pointer in the project's agent entry point, contributor guide
   and review template where present. If the project has none, provide one
   discoverable guide linked from the README. Add runnable examples
   and an executable local check.
   Run it in the target's CI when available. Adapt
   [the inventory](assets/inventory.json) and [its checker](scripts/check_inventory.py)
   if the target has no stronger coverage check. Maintain one authoritative
   inventory. Never run two manually synchronized lists.
7. **Test the instructions.** Give two fresh contributors separate copies
   of the same candidate and a two-step product brief only. Compare the
   implementation, actual rendering and behavior as described in [the fresh-agent test](references/verification.md#fresh-agent-test).
   The lead runs this step if workers cannot delegate. If independent
   contributors are unavailable, record the missing evidence. Repair
   ambiguity at its source, then repeat with fresh context.
8. **Close the change.** Verify product and agent docs against the final code.
   Refresh real screenshots, run the target's regression and accessibility
   checks, obtain independent review of the diff and resolve findings.
   Report baseline, final measurements, actual test environments, exceptions,
   unverified items and any remaining owner acceptance. If delivery was
   authorized, reconcile the running revision with the reviewed artifact
   and verify client distribution independently.

For concrete starting measurements, decision failures and fixes, read the
[SentryBox worked example](references/sentrybox.md) and
[transfer trials](references/transfer-trials.md). The package works offline.
Its example links to the source project are optional. Carry over the method.
Choose names, palette, breakpoints, density and publication channel from the
target's requirements.

## Handoff rule

A future agent must be able to edit a screen from the target repository alone.
Keep values, interaction behavior and naming in shared code with tested defaults.
On a missing choice, extend the smallest reusable unit, update its example,
decision table and test together, then resume the feature. Resolve a real
product conflict with the owner when the existing contract cannot settle it.
Never make a local visual exception just to complete the task.
