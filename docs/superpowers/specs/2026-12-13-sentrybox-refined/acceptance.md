# Evidence required for SentryBox Refined

[Design](../2026-12-13-sentrybox-refined-design.md) · [Interface](interface.md) · [Data contract](data.md) · [Delivery](delivery.md)

These are future checks. The recorded baseline comes from the 12 December 2026 audit, with six P1, fifteen P2 and two P3 findings. Reproduce against the chosen base, record corrections that already exist, and verify every case on the final candidate. All checks below require evidence. A failed, blocked, partial or untested mandatory check prevents automatic merge.

## Reproducible inputs

| Set | Preparation | Purpose |
| --- | --- | --- |
| Queue | One project with 13 open issues, ten distinct titles including three duplicate pairs with different services, 11 short and two wrapping messages. Include two counts of 74 and 76 with the same relative time. Provide a second project with one open issue, a resolved-only project, a disabled project and an empty one. Include 30- and 95-character project names. | Compare rows without opening them. Reproduce timing and project selection failures. |
| Filtered queue | Arrange the first eight groups to match one of three releases, one environment, one of two services, one level and the last 30 days. The others fail at least one test. Freeze the clock. | Eight active filter values, eight results and enough information to test overflow. |
| Event history | Keep the local demo's group 41 with 143 occurrences, 48 staging matches and a later production event. Include a resolved seven-event group. Reproduce the 48/143 split on the real server using the same service within an issue and changing environment and release. | The fixture varies service inside one group. Real grouping uses service. Do not change production grouping to mimic the demo. |
| Larger catalogue | More than 100 groups with ties across page boundaries, at least 143 events in one group, equal timestamps, missing service and release, literal values resembling null tokens, backdated arrivals and a repeated SDK event ID in another project. | Exercise actual group pagination, history navigation, lookup scoping and ordering. |
| Exceptions | Missing payload fields, missing application frames, long Unicode file paths and identifiers, nine breadcrumbs five seconds apart across midnight, absent timestamps, truncated payload, an expired occurrence and a local delivery failure. | Verify truthful diagnostics and narrow layouts. |

Use deterministic synthetic input, a controllable clock and disabled outbound integrations. Keep a reproducible reference dataset with the tested revision. Use the fixture for fast checks and the packaged private application with temporary SQLite for server claims. Verify persistence in a second session and after a server restart. On shared Home Dev restrict manual verification to safe reads. The standard release mechanism retains its own approved health checks.

## Regression register

| ID | Priority | Reproduction and required outcome |
| --- | --- | --- |
| F01 | P1 | With both long names, test the actual centre of the master and row checkboxes at scroll offsets 0, 120 and 240 px where reachable. Test 761, 768, 1280, 1440, 1462, 1463 and 1920 px. Pointer hit-testing and Space affect selection only. No project hit area escapes its rail. |
| F02 | P1 | Type a no-match term and open Filters after 0, 300, 349, 351 and 600 ms. Apply 30 days. Always zero results, never 13. Repeat a one-match demo search. Compare URL, text, count and IDs. Include Enter, Escape, remove one and Clear all. |
| F03 | P1 | Switch from A to B 70 ms after typing and repeat after the debounce. After twice the debounce interval B still shows its single result. No delayed request carries A's text. Back only restores A's committed query. |
| F04 | P1 | In demo cancel Delete, then delete a reopened 143-event group, a resolved seven-event group and the last group in separate runs. Repeat on isolated server. Confirm live list or correct empty state, counts, focus, safe missing-object handling on Back and no blank render or uncaught exception. |
| F05 | P2 | Double-click Resolve with immediate and delayed responses. Repeat with key repeat. One write, one announcement, final Resolved. A separate deliberate Reopen succeeds. |
| F06 | P2 | Mouse, touch and Enter navigate to one target with one primary link. Remove dead disclosure glyphs. Checkbox, copy and preview controls never navigate. |
| U01 | P2 | All 13 issue links have distinct accessible names. Identify the two services from the list on desktop and phone. Source and ID match the opened event. Missing values are explicit. No per-row requests on list load. |
| U02 | P2 | Visit rows 7, 8 and 9 in sequence. Return via Issues, Back, Issues. All three restore position and focus without searching. Repeat on page three, after removal and with Forward. Never restore batch selection. |
| U03 | P2 | Filter to 48 of 143. Open the latest match, switch to the later non-match and back. Verify both times, match label, source and group totals. Resolve and Delete reveal whole-group impact before submission. |
| U04 | P2 | Switch First seen in both directions. Check the first three visible dates, header and actual order. Repeat for Last seen and a subset with different matching times. Exact UTC is keyboard accessible. |
| U05 | P2 | Read five-second differences and the midnight boundary without nine hovers. Unknown timestamps stay unknown. Keep full UTC information accessible. |
| U06 | P2 | Distinguish no projects, no retained events, only resolved, no matches, locally hidden results and failed load. Offer the correct action in each state. Never assert a project has never received data based on retention alone. |
| U07 | P3 | Validate the trimmed NFC-normalized name by Unicode code points at 0, 1, 100 and 101. Include Polish characters, non-BMP letters, combining marks, forbidden controls and surrounding spaces. Match the slug contract and show field-specific feedback before submission. |
| V01 | P2 | At 100% zoom the first result starts by y=220. At 1280 × 800 and 1440 × 900 show at least 8 and 9 full rows respectively, or 7 and 8 with the eight filter values. Selection does not displace rows. On 390 × 844 with eight filters and selection keep at least one full result visible. |
| V02 | P1 | At 759, 760, 761, 768, 805, 831, 832 and 980 px vary function and path length. Stack frames reflow before the path gets less than 240 px in the split layout. Never present one character per line. Keep filename and line readable. |
| V03 | P1 | Select occurrences 1, 31, 75 and 140 and open direct links. On laptop see the selected identity and first frame together without scrolling back. From the focused issue heading reach the evidence or its first control within six Tab presses regardless of history length. Verify real keystrokes, including the 75th event. |
| V04 | P2 | Open Filters at 1280 × 800, 390 × 844 and in short landscape. The footer stays fully visible while content scrolls. Tab and Shift+Tab reveal controls. Escape returns focus without applying drafts. |
| V05 | P2 | Test 320, 390, 759–805, 831, 832 and 980 px with long terms and sort labels. No page overflow or clipped sort. At 761 × 800 show at least four complete reference rows. |
| V06 | P2 | Rotate and resize in both directions while filtering, provisioning and selecting. Preserve values, selection, semantic focus and visible anchor. The next Tab follows the correct control. |
| V07 | P2 | In both themes verify focus contrast at least 3:1 against adjacent surfaces and normal text at least 4.5:1. Distinguish focus, selection, warning, error, fatal and disabled without hue alone. |
| V08 | P2 | Exact duplicates render once. Distinct event and group messages remain available. On both reference laptops the first application frame starts by y=340 with two complete frames and the next section beginning on screen. On 390 × 844 the first begins by y=700. Use the reference webhook message. |
| V09 | P2 | On mobile open an older event, load two history pages, refresh, go Back and Forward and rotate. ID, release and evidence always agree. Reopen history on the active choice. No horizontal strip thousands of pixels wide. |
| V10 | P3 | At 320 and 390 px open More, choose Delete and cancel with Escape. No menu remains over the page. Return focus to the trigger. Escape and outside dismissal work independently. Back link has no trailing separator. |

## Additional release checks

| Area | Evidence required |
| --- | --- |
| Query correctness | Independently calculate event IDs and counts from seed data. Compare typed search, visual controls, saved view and URL. Include invalid tokens, escaped wildcard text, unknown versus literal values, old URLs, duplicates, disabled projects, mixed scopes and an unavailable catalogue. Auto-open, restored single scope and explicit single links become writable only with a fresh enabled catalogue match and visible identity. Set, All, unscoped Sentry links and stale or ambiguous scope cannot write until narrowed. |
| Results and charts | Check all seven orders over three pages against an independent sort including ties. Reject wrong-query cursors. Test boundary timestamps, zero-duration windows and backdated events. Bin sums agree with in-window matches. Change filters mid-request and confirm the last valid intent wins. |
| History and evidence | Compare first, last, neighbours, matching versus all, duplicate SDK IDs, link reload, stale responses, missing data and retention. Verify matching LogQL and confidence without sending a query. Check library expansion, raw redacted data, context, breadcrumbs and delivery state after each change. |
| Local state | Verify isolation between demo, real and separate browser profiles. Test a corrupt or unavailable store, deletion of a saved view, visible archive scope, a fully hidden first page and a real regression. No remote write or delivery change from local archiving. |
| Refresh | Run manual, Off and each interval with controlled time. Check background, offline, busy and resumed states. Move the clock past one event while another arrives. A rolling window signals updates while the displayed page stays fixed. A fixed interval excludes the later event. No overlapping polls, silent reorder, cursor churn alert or automatic selection of new rows. |
| Writes | Test mixed statuses, single and range selection, a changed project, stale validators and an arrival between confirmation and server transaction. Confirm only eligible IDs changed. Inject success, 404, 412, failed validation, lost response and scope exit in the isolated harness. Show individual outcomes, no automatic retries, no more than three writes at once and no resurrection by a late read. |
| Manual redrive | Use a fake receiver in isolation. Test pending, suppressed, eligible, cancelled, cross-scope and concurrent cases. A confirmed manual action queues at most once per gesture. Simulate 202, 404, 409 and a lost acknowledgment. No automatic replay, no real destination and no live test. |
| Persistence | Create a synthetic project with test-only provisioning, verify receipt handling, cancellation, conflict and retry. Exercise actual writes and downloads on the isolated server. Compare single JSON and entire group gzip contents to expected redacted IDs and counts. Check reload, independent session and restart. Disable trace, video and screenshots for credential-bearing steps. |
| Compatibility | Run existing domain, protocol, API, worker, lifecycle, migration, delivery, project, export, deployment and browser suites. Compare before and after on a populated temporary database. Simulate notifications with an isolated receiver. Verify unchanged event grouping, manual reopen, real regression and deduplication. No public operator reads. |
| Workload | Record hardware, versions, seed and latency distributions for a small and a large dataset. Use at least 1,000 groups and 10,000 events in the large set. Compare 30 warm reads of the default list to the base on the same host. Investigate and correct a repeatable p95 regression over 20% and 50 ms absolute. Report non-default sorts and concurrent ingest separately. Prove bounded page requests and no list payload decompression. |
| Delivery | Rehearse preview rejection, isolation, restart, cleanup, scheduler recovery and release failure as described in [delivery](delivery.md). Verify the README from a clean checkout. |

## Independent visual and usability decision

Use Google Chrome through Computer Use for the independent walkthrough. Run automated Chromium coverage alongside it. Spend at least 30 active minutes investigating the combined candidate, excluding setup, waits, references and reporting. Exercise both themes, keyboard-only operation, touch emulation, 100%, 150% and 200% browser zoom, reduced motion and system theme changes. Report the exact viewport, zoom, browser and whether a device was emulated. Include 320 × 640, 390 × 844, 768 × 1024, 1280 × 800, 1440 × 900 and 1920 × 1080 plus the transition widths above. Count only complete rows. Measure CSS pixels from the content viewport. Do not meet density targets by reducing zoom, hiding the cause or shrinking targets.

Score each row independently for Light and Dark. Score 10 for consistently clear operation across the matrix, 9 for only minor polish with no task impact and 8 or lower for any material obstacle. **Each score must be at least 9/10.** Compare like tasks using dated official references, distinguish known differences from assumptions and avoid precise claims from unscaled images. If a matching theme reference is unavailable, assess shared structure from the available reference and document the limitation.

| Criterion | What the reviewer must show |
| --- | --- |
| Similarity to Sentry | Side-by-side analysis of list, filters, issue header, event navigation and stack against the [reference views](../2026-12-13-sentrybox-refined-design.md#reference-views) |
| Aesthetics | Evidence remains dominant across sparse, busy and error states. The brand is present without decorative blocks. |
| Visual consistency | Repeated components, icons, rhythm, status labels and interactive states match across screens. |
| Information density | Measured V01 and V08 results and a legible pair of duplicate titles. |
| Intuitiveness | A fresh reviewer explains the active scope, selected occurrence and consequences of an action before performing it. |
| Responsiveness | Complete mobile diagnosis, transition widths, rotation and wide use of space. |
| Accessibility | Keyboard paths, contrast readings, focus restoration, names, reduced motion and zoom. This review is not a certification. |
| Task efficiency | One click to a frame, no extra search on three returns and measured Tab counts. |

Record case ID, outcome, revision, environment, test data, expected and actual result, evidence reference, reviewer, open defects and retest result. Provide safe before/after screenshots for visual findings, a measured comparison table and fresh reproduction steps for failures. An automated PASS cannot replace independent UX judgment. A rating cannot waive a failing check. Keep private operational evidence outside Git.
