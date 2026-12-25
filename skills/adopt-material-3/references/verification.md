# Evidence for an existing product

[Sequence](../SKILL.md) · [WCAG 2.2](https://www.w3.org/TR/WCAG22/) · [Android accessibility](https://developer.android.com/guide/topics/ui/accessibility/apps)

## Establish the baseline

Trace the most important workflow from the product guide and code. List
the other reachable workflows from actual route registrations, app entry
points, overlays and navigation. Include disabled or gated routes the
operator can reach. Correlate source search, runtime exploration and tests.
A file scan alone misses fragments shared by several destinations.

For each state record the revision, build and rendering engine, device or
viewport, text scale, locale, scheme, data seed and clock, entry path,
action sequence, selected record, expected result and return path.
Capture the full image and accessibility tree. Record targets, visible row
count or other task-specific density measure, and actions needed to reach
the result. Record existing failures separately. Keep originals for comparison.

Choose the pilot by task frequency, consequence of an error, breadth of
components and reproducibility. Use observed evidence where available. If
usage is unknown, declare that assumption and use the core documented task.
For example, select a job, filter the queue, inspect one record, start and
cancel a change, fail a save, recover, then return to the same selection.
Use the same starting data on both clients.

## Agree on measurable gates

Use these as starting criteria unless the product requires a stricter or
different measure. Declare a justified product-specific density threshold
before comparisons. Distinguish project decisions from platform requirements.

| Gate          | Pass condition                                                                                                                                                                            |
| ------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Behavior      | All existing workflow assertions pass. Selected ID, scope, permission, draft and recovery survive the change. Dismissal causes no write. Repeated input causes at most one intended write |
| Efficiency    | No extra steps for the same primary task without a documented reason. Preserve the agreed visible items and row height or equivalent measure at the same viewport                         |
| Appearance    | Every changed state reviewed in both themes. Zero unexplained visual differences. Intentional baselines updated by a human or authorized reviewer outside CI                              |
| Readability   | At least 4.5 to 1 ordinary text contrast, 3 to 1 large text and essential active control boundaries. Verify visible focus and meaning without color                                       |
| Target size   | Android at least 48 × 48 dp effective touch area. For web follow WCAG 2.2 target-size criteria and record the product minimum. A CSS pixel check cannot certify Android dp                |
| Navigation    | Keyboard and platform Back reach, dismiss and restore correctly. No horizontal page overflow or clipped essential action at narrow width and 200% text. Test long content and IME         |
| Accessibility | No serious or critical automated findings. Inspect lower-impact results and manually review names, traversal, status announcements and required screen-reader behavior                    |
| Coverage      | Every discovered view mapped to an owner, template, journey, recovery path and focused test. No unreviewed exclusions, unregistered features or new unmanaged visual values               |
| Handoff       | Fresh implementation and edit agree on the specified design choices and behavior. No decision depends on chat history                                                                     |
| Packaging     | Production assets exclude fixtures and test entry points. Project docs, screenshots and review evidence reflect the final build. Mark unexercised hardware or service checks explicitly   |

## Fresh-agent test

Use isolated copies of the final candidate. Give the same product-only
brief to two agents without conversation history, previous implementations,
the migration package or the answer. Follow the target's delegation
rules. If independent agents are unavailable, record that gap. Do not
substitute a second pass in the original conversation.

Example brief to adapt to a different domain, including the second step only
after the first result is captured.

> Add an isolated Dispatch settings view. In Driver alerts show Late arrivals
> switched on and Route changes switched off. Each change applies immediately
> and resets when the view is recreated. Do not connect real services.
>
> Rename Route changes to Schedule changes. Append a read-only region
> named North. Explain where to modify a real deletion warning, and how
> to proceed if the needed control is missing.

Pick a value whose role is governed by the target domain. Avoid an exercise
already present verbatim in the target catalog. Ask contributors to list the
files they relied on and any unresolved decision. Require runnable results
in isolated locations. Keep the unmounted examples outside the production
source patterns. Use a test-only import or temporary harness to execute them
against the real shared components. If production guards require registration,
run the real application checks on the untouched candidate and apply the same
component rules separately to the examples. Do not weaken the production
checks or add a route to make an exercise pass.

1. Compare root, slot order, components, role mappings, hierarchy, labels,
   initial state, accessible names, change behavior, keyboard or Back,
   and reset. Verify the proposed edit against actual source and tests.
2. Render both attempts with identical engine, fonts, size, data, theme and
   animation settings. Compare pixels and semantic tree for each stage.
   For a deterministic fixture on the same renderer expect zero unexplained
   differences. For different renderers compare the agreed roles, hierarchy,
   behaviors and physical measurements. Do not demand identical rasterization.
3. Treat divergent output as evidence. Trace the first differing decision
   to a missing rule, conflicting example, unowned default, faulty test or
   genuine product ambiguity. Fix the smallest shared owner and add a focused
   test. Use fresh readers to establish whether the fix worked.

## During review and delivery

Include the original and new captures, observed counts, actual commands,
versions, explicit failures, approved changes, remaining exceptions and
their removal criteria. Have someone else review the actual diff and the
fixes. Verify the release revision again if it changes. Retain the previous
deployable artifact and use the project's rollback process. When authorized,
verify each distribution channel, public metadata, deployed revision and
running health independently. Never infer a device upgrade from a published
binary or infer owner acceptance from test results.
