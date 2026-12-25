# Decisions to settle before editing views

[Migration sequence](../SKILL.md) · [Material 3](https://m3.material.io/)

Use the product requirement, existing working behavior and platform constraints.
A stale screenshot cannot decide behavior. Record a conflict before changing
an intentional interaction. If a target lacks a design decision, choose one
default during the pilot, verify it, and publish its mapping. The names and
values below are starting points for that decision.

## Classify the task

Keep an existing root when editing unless the purpose changes. For a new
surface use the first matching row. A template owns one screen title,
status and recovery placement, reading order, adaptive layout and scroll
ownership. Expose data, behavior and named slots. Feature code cannot set the
palette, corner radius, control size, font, shadow or action emphasis.

| Task                                | Shared root     | Reading order after the title                                        |
| ----------------------------------- | --------------- | -------------------------------------------------------------------- |
| Authorize one consequential action  | Confirmation    | Scope, object identity, consequences, feedback, cancel and confirm   |
| Stage a choice temporarily          | Selection sheet | Existing value, choices, reset if supported, Apply                   |
| Pick an immediate phone action      | Action sheet    | Object identity, commands in priority order, destructive last        |
| Enter the product or recover access | Authentication  | Explanation, provider action or single recovery path                 |
| Set independent preferences         | Settings        | Ordered sections, named rows, current values, per-row feedback       |
| Submit one record                   | Form            | Instructions, related fields, validation by field, cancel and submit |
| Compare aggregate counts            | Dashboard       | Period and scope, metrics, drill-downs to matching records           |
| Compare or find items               | Collection      | Scope, search and filters, result count, rows, paging                |
| Inspect technical evidence          | Diagnostic      | Record identity, evidence selector, structured content, raw evidence |
| Inspect one object                  | Detail          | Identity and state, primary action, main content, supporting content |

Keep shell, inline parts and specialized overlays separate from destinations.
An inline row belongs in its parent. A task combining a collection and detail
on a wide display uses those same owners and one selected ID. Preserve both
when returning from the compact detail view. Avoid additional tab or route
hierarchies unless the information architecture requires them.

## Choose a control

| Requirement                             | Component and behavior                                                                                               |
| --------------------------------------- | -------------------------------------------------------------------------------------------------------------------- |
| Real URL or destination                 | Link or platform navigation item with a selected state                                                               |
| Independent immediate on/off setting    | One labeled switch with one hit target and a stable name                                                             |
| Check off an independent completed task | A single named checkbox. Update the count immediately. Preserve whether unchecking reverses completion.              |
| Changes committed together              | Checkboxes for independent choices, radio group for one of many, labeled fields and one submit                       |
| Read-only setting                       | Text row with label then value. For a defined domain state use its named status component in the value slot          |
| Identical actionable peers              | One shared row per record, primary action separate from any options affordance                                       |
| Primary command                         | Filled for Save, Apply, Retry or Confirm. One primary per action group                                               |
| Secondary actions                       | Outlined for opening a chooser, tonal for a reversible utility, text for cancel or reset                             |
| Permanent change                        | Explicit object and scope. Least destructive initial focus. Require deliberate confirmation for irreversible actions |
| Short actions on web                    | Labeled disclosure with keyboard traversal and Escape return                                                         |
| Status and selection                    | Status badge for a value, selectable chip for a filter. Encode meaning in text, selection semantics and color        |

For each domain enum publish an exhaustive table from raw value to label,
component, icon, tone and unknown fallback. Distinguish a real value from
a name that merely resembles one. Document intent and exact copy at _both_
the entry and confirmation. Choose an icon only from the licensed set. Use
a decorative icon beside text and an accessible name on icon-only commands.
Retain approved provider controls, platform permission UI and specialized
editors when their behavior requires it.

## Publish foundations

1. Decide fixed brand or supported dynamic color. Prefer the approved scheme.
   Where none exists, start from the platform Material 3 scheme. Generate the
   light and dark values once per client from a canonical source. Test system,
   explicit schemes and fallback on the oldest supported engine. Document
   which root owns scheme selection. Do not fork a theme inside a feature.
2. Check [paired color roles](https://m3.material.io/styles/color/roles).
   Publish surface/on-surface for content, surface-container/on-surface for
   groups, primary/on-primary for commands, primary-container/on-primary-container
   for selection, error/on-error and error-container/on-error-container for
   destructive commands and feedback, outline for boundaries and primary for
   focus. Define separate status pairs only for actual domain meanings.
3. Give each type role one family, fallback, size, line height, tracking and
   weight in the target theme. Derive roles from the product's actual density.
   For an unstyled data console, a tested pilot starting point is 24/32 bold
   screen title, 18/24 semibold section, 16/22 semibold row title, 14/20
   regular body, 12/16 medium supporting text, 14/20 semibold action and
   13/20 monospace code. Resolve to scalable units. Check long translated
   labels, accented characters and real font loading.
4. Name distances by purpose. Start with a 4-unit grid, title to description
   4, icon to label 8, row gap 12, panel inset 16, section gap 24 and group
   gap 32. Map to the target theme. Assign shape by container, elevation
   by stacking role, state layers by interaction and duration by transition.
   Keep rows flat, place overlay shadows above content and honor reduced motion.
   Record the exact values, including disabled, selected, focused, pressed and
   error combinations.
5. Declare behavior when available width runs out. Wrap actions, stack secondary
   content, retain object identity and make technical data scroll internally.
   Choose breakpoints at observed layout failures. Keep primary tasks reachable
   in landscape, split view and with a keyboard. Preserve existing locale order.

## Specify transitions

Write a short table for each type of stateful task in the target guide.

| State or event                      | Required outcome                                                                                                                                                       |
| ----------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| First read, stale refresh           | Distinguish progress from no results. Keep usable data visible during refresh                                                                                          |
| Empty result, filters, read failure | Explain which condition applies. Offer only the valid next action, such as reset or retry                                                                              |
| Invalid input or denied permission  | Keep the draft and identify the affected control. Explain the permitted recovery                                                                                       |
| Save in flight                      | Prevent duplicate submission. Do not infer completion from closing a surface                                                                                           |
| Conflict or uncertain result        | Preserve the draft, refresh identity and revision and reconcile before retry. Never retarget by display name                                                           |
| Cancel, Escape or Back              | Dismiss only the top layer without writing. Return to its trigger, preserving selection and scroll                                                                     |
| Successful deletion                 | Focus the next row at the removed position, then a remaining neighbor or the empty heading. In a persistent editor use the first field. Respect intervening user focus |
| Confirmed save                      | Render returned state. Announce success once and retire the accepted draft                                                                                             |

Document screen-specific departures and regression tests in the inventory.
A complete template example must agree with the prose, component API and
validation rules.
