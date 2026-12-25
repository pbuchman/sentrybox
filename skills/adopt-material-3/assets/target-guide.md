# Target project UI guide

Use this as a writing template. Replace every instruction with the project's
verified answer and executable examples. Merge with existing docs where
possible. Remove unused rows. Keep this page discoverable from the project's
agent instructions, contributor guide and review template.

## Before editing

Name the supported clients and renderers, source of product decisions,
critical task and identity to preserve. Link to the actual catalog, owner
inventory, baseline, test entry points and release instructions. Include the
exact commands to install dependencies and open local synthetic data. State
the required toolchain, fixture limits and where ordinary builds exclude it.

## Choose a path

| Request          | First action                                                                                             | Finish condition                                                                                                                                         |
| ---------------- | -------------------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Add a view       | Identify entry, object, task, commands, persistence and return path. Use the first matching template     | Named slots in order. Register route, owner, synthetic state and tests. Verify both themes and every affected client                                     |
| Edit a view      | Locate its owner, callers, other clients, tests and before capture. Write a failing example for a defect | Preserve root and interaction contract. Add the field after the last peer in its group unless specified. Recheck error, cancel, success and return paths |
| Remove a control | Trace feature flags, deep links, shortcut, pending operations and saved state                            | No stale link, lost draft, focus trap or dead override. Cover the empty state                                                                            |
| Change a default | Find the smallest shared owner and enumerate consumers                                                   | Update implementation, sample, guide and focused test. Inspect every changed consumer                                                                    |
| No rule fits     | Define missing behavior. Choose a shared extension or record the unresolved product decision             | No feature-only visual exception. Add the rule, working example and test before reuse                                                                    |

## Publish the actual contract

- Give the **exact file**, component, imports, layout slots in order, compact
  and wide behavior, entry, navigation and exit for each template. Include
  one compilable new view and the diff for one edit to it.
- Map each intent to a real control, enabled and disabled states, icon,
  visible and accessible names, action order, confirmation and feedback.
  Resolve overlapping cases with a first-match rule. Define the fallback
  for missing and unknown domain values.
- Link to one authoritative theme. Document paired color roles, the complete
  typography and spacing scales, shapes, elevation, focus, motion, theme
  precedence, insets and hit areas. Name the files in which values may be
  changed. Give the exact regeneration and verification commands.
- For each view list applicable empty, loading, stale, offline, denied,
  pending, uncertain, retry and success states. Define what happens to
  the draft, selected ID, focus, scroll and prior action on each transition.
- List special cases with a source path, limiting condition, reason, test
  and removal condition. Existing specialized controls are not templates.

## Optional inventory check

When the target lacks a stronger tool, adapt the example [inventory](inventory.json)
and the [Python 3.9+ checker](../scripts/check_inventory.py). Copy the checker
into the target's scripts and the JSON into the target's documentation.
Remove unused clients. The example paths illustrate a dispatch app.
Replace them with files in the target before running these commands.

```sh
python3 -B scripts/check_inventory.py docs/inventory.json
python3 -B scripts/check_inventory.py docs/inventory.json --complete
```

Paths and discovery globs are relative to the project root. Choose the root
with `--root` if necessary. Use independent globs covering all screen owners
for each client. Review changes that shrink discovery. Register template
names against their actual source files. Give each destination a unique
client and ID pair, entry path, source, applicable template, recovery rule,
test file and a literal test or scenario identifier present in that file.

Use `mapped` for an inventoried destination. If there is no shared layout
yet, omit `template` on that row. A client may start with `"templates": {}`.
If its test is missing, omit `test` and `journey`. Describe every missing
piece in a nonempty `gap`. Keep any existing test in the map. Close the gap,
register the actual template and test, then remove `gap` before advancing.
Use `migrated` for implementation with a test, and `verified` only after gathering the rendered
and functional evidence. Run the first command in every batch. Require
`--complete` for completion. In a mature project keep that check in CI.

The checker compares files to the declared glob scope and checks whether
the specified test text is present. It cannot discover omitted route
registries, infer actual template use or prove that a test passed. Pair it
with route inspection, the compiler, execution and independent review.
Prefer an existing stronger native guard if available.

## Review evidence

Record actual values for each release or pull request. Never prefill a pass.

| Field                    | Record                                                                                                                         |
| ------------------------ | ------------------------------------------------------------------------------------------------------------------------------ |
| Scope                    | Requirement, affected clients, revision, owner files, unchanged behavior and rationale for exclusions                          |
| Before and after         | Scenario, seed, viewport or device, renderer version, scheme, scale, screenshots, action count and density                     |
| Functional result        | Exact target, scope, error, cancel, retry and success. State which operations were simulated                                   |
| Accessibility            | Contrast, traversal, keyboard and Back, assistive technology, target size with units, overflow and known limits                |
| Enforcement              | Exact commands, actual test counts, intentional image differences, exception count and failing negative test                   |
| Independent verification | Two independent attempts, first unresolved choice, resolution and repeat result. Independent review of final changes           |
| Delivery                 | Updated product, agent and workflow guides, README image sources, release authority, observed deployment and outstanding gates |
