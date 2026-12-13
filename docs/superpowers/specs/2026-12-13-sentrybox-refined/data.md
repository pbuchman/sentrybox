# Data and compatibility contract

[Design](../2026-12-13-sentrybox-refined-design.md) · [Interface](interface.md) · [Acceptance](acceptance.md) · [Delivery](delivery.md)

## 1. Preserve existing consumers

Keep the native private API, public ingestion, redaction, retained data, project credentials, grouping algorithm, worker compatibility reads and signed notifications compatible with the [existing specification](../../../specification.md). Keep [Sentry compatibility limits](../../../reference/sentry-compatibility.md) explicit. The new operator read surface lives only on the private listener. Existing routes keep their response shapes, filters, cursor formats, status codes and protections for existing callers.

The code already stores project IDs, global issue numbers, generation, occurrence timestamps, service, level, exception type and culprit. Inspect [the initial schema](../../../../apps/server/src/storage/migrations/001_initial.sql), [query parser](../../../../apps/server/src/api/query.ts), [current projections](../../../../apps/server/src/api/read-model.ts) and [lifecycle rules](../../../../packages/domain/src/lifecycle.ts). The current UI fetches additional pages for non-default sorting and the current list does not return the service of the matching event. Address these together.

Target the existing schema, version 10 at the design baseline. No new issue states, tables, payload reprocessing or re-fingerprinting are needed. Preserve retained counts, receipt-time eviction, time ordering and the existing transactional delivery path. If measurements require a migration, return to design review with the measured reason, populated upgrade proof and a compatible recovery path before shipping it. Never change a recorded migration in place.

## 2. Scope and URL

Treat these as independent concepts.

| Concept | Meaning |
| --- | --- |
| Project scope | One known slug, a deliberate set of 2–20 distinct known slugs, or explicit All. All covers the readable catalogue, including disabled projects with retained evidence. Disabled projects are read-only in the UI. |
| Group | One existing issue within its project. Display the immutable project slug followed by `#` and the decimal issue number. Keep the integer ID in old links. |
| Matching event | A retained occurrence satisfying all event conditions under that group. The same event must qualify on every dimension. |
| Selected event | A concrete issue-scoped event ID. A deep link may intentionally point outside the current match set. |
| Loaded / visible / selected | Rows fetched so far, those remaining after local presentation filters, and the explicit subset chosen for an operation. None implies all results on the server. |

Continue to accept `/?project=shop-api&status=unresolved` and links with `issue` and `event`. New multi-project URLs require `scope=set` plus repeated `project` or `scope=all` with no project values. A stale, contradictory, malformed or repeated single-project parameter must never grant write scope. For ambiguous legacy duplicates, show the first valid project in read-only mode with an explicit reselect action. Reject invalid new combinations visibly. Do not recover from a failed lookup by showing everything.

A detail opened from a set keeps that list context and resolves the owning project from the returned issue. Check membership and the event's issue and project before rendering any evidence. A copied detail link names the exact project, issue and selected event. Omit the list query and local state. Preserve the Sentry-shaped paths `/organizations/{org}/issues/{id}/` and `/organizations/{org}/issues/{id}/events/{event}/`. With an issue-only or Sentry-shaped link, show validated ownership and require explicit project selection to write.

The URL carries applied structured filters, search text, sort and range. Use current status values `unresolved`, `resolved` and `all`. Omit status for the native API's unfiltered status predicate. An explicit local archive view is labelled device-specific. Never put archived IDs, credentials, data dumps, cursors or batch selections in shared links. Preserve the existing treatment of search text as URL-visible. Do not include raw search terms in telemetry or audit evidence.

## 3. Read contract for the operator

Add these private GET resources under the existing private host and origin guards. Final code-level types belong to the implementation plan. Use validated, bounded inputs, parameterized queries, consistent read transactions per response and `Cache-Control: no-store`. Keep the strict existing project catalogue contract intact.

| Resource | Required semantics |
| --- | --- |
| `/api/operator/issues` | Explicit project scope, applied predicates, sort, limit and cursor. Return one page, next cursor, effective time bounds, server time, filter counts on the initial page and a revision for visible change detection. |
| `/api/operator/project-counts` | One aggregate read for retained unresolved groups by project, independent of filters. Fetch on opening the chooser and invalidate after a write. Do not attach this work to the catalogue's foreground polling loop. |
| `/api/operator/issues/:id/history` | Owning project, occurrence filters, mode (matching or all), optional selected event anchor, paging direction and cursor. Return bounded event summaries, cursors in both directions, earliest and latest eligible IDs, selected membership, adjacent IDs, matching and retained counts. Support jumping directly to any retained anchor without walking earlier pages. |
| Existing detail, event and download routes | Keep whole-group detail, delivery and export semantics. Use `/api/issues/:id/events/by-id?eventId=…` for one redacted payload. Resolve the numeric event row locator from that validated response for downloads. Never look up an event across projects by SDK ID alone. |

A row contains the existing issue identity, title, status, generation, creation time, group totals, retained first/last and highest level plus the following additions.

| Value | Rule |
| --- | --- |
| `matchingCount`, `firstMatchingAt`, `lastMatchingAt`, `matchingLevel` | Count, minimum and maximum occurrence time and highest severity among matching events, before paging. |
| `matchingEventId` and source | Choose greatest `(occurred_at, event_id)` within the matches. Return its service, environment, release, exception type, concise title and culprit from the same row. The issue link opens that ID. A missing value stays unknown. |
| Activity | A fixed 24-bin series for that row with shared UTC bounds across pages. Bins contain only matching events. Include a text equivalent with count and period. |
| Mutation validator | An opaque per-group value tied to project, issue, lifecycle generation, status, update time, retained count and latest retained insertion ID. History supplies the same validator for direct detail links. |

Bind a relative range to one server instant for the displayed list when it is opened or explicitly refreshed. Carry the absolute bounds through paging, detail and Back. A fresh visit to a relative saved view computes fresh bounds. Use inclusive `from` and `to` on occurrence time. For All retained, omit time filtering and chart the last 30 days ending at the evaluation instant. For custom ranges chart the requested span. Divide it evenly into left-inclusive, right-exclusive bins, including the final endpoint in the last bin. A zero-width interval places exact matches in the last bin. If totals include events outside the chart, label the difference. Disclose retention limits. Do not infer outages or full coverage from empty bins.

Compute page results as a set, then aggregate chart counts for the page in bounded queries. Never decompress all payloads, download all groups for sorting, or issue one request per row. Only load a preview payload after deliberate hover, focus or tap. Cancel superseded work and reuse already validated evidence when appropriate. Keep the request independent of the number of visible rows.

## 4. Search, order and history

- Preserve the existing escaped plain-text match over issue title or event title, message, exception type or culprit. Keep the 1,024-character query limit and existing nullable facet encoding. Match release, environment, service, level and time on a single event. Reuse the server's normalized values and distinguish unknown from a literal label. Each facet count is an event count under the other filters, omitting only that facet. Label event counts separately from issue counts.
- Recognize completed `field:value` tokens from the interface allowlist, including quoted values with spaces. Supported status shortcuts are `is:open`, `is:unresolved`, `is:resolved` and `is:all`. Accept `issue:41` for a positive numeric group ID. Convert chips to the same canonical parameters as visual filters. Unknown field names remain literal text. Invalid recognized values or conflicting statuses show an inline correction and suspend writes until the draft is resolved. A slug-qualified ID outside the scope requires a deliberate project switch.
- Preserve the seven existing sort keys. Map `last-desc/asc` and `first-desc/asc` to matching times, `events-desc/asc` to matching count and `severity-desc` to fatal, error, warn. For counts and severity, break ties by latest matching time descending. Finish every order with issue ID descending. Sort the entire eligible result before paging. Show the key and direction in the UI.
- Use default pages of 50 and a maximum of 100. A versioned keyset cursor carries the complete ordering tuple and a binding to the effective filters, project scope, sort and time bounds. Validate it as untrusted input. Never silently reinterpret an old cursor. An expired or invalid cursor gives a visible restart option. Static pages must have no duplicates or omissions. For concurrent changes deduplicate IDs, offer refresh and never silently substitute a selected target. A cursor is not a permanent snapshot.
- History orders events by occurred time then event ID. Matching mode reuses occurrence predicates, independent of subsequent changes to group status. All mode preserves the original filter for membership labels. A direct out-of-filter anchor opens All with an explicit notice. An expired ID shows a retained-evidence explanation and a deliberate jump to the latest retained event. A missing group returns a safe path to the list. Never silently replace a requested event with another.
- For a relative window, poll a **fresh** interval of the same duration ending at the new server time. For absolute ranges keep both endpoints unchanged. For All retained keep the time predicate absent. Compare first-page identities, order, matching IDs, counts, levels and issue state with the displayed revision. Exclude timestamps of the poll, rolling chart boundaries and cursor churn from that comparison. Arrivals and departures can both trigger Updates available. Keep the displayed window, paging and detail unchanged until the user applies refresh. A first-page poll does not guarantee discovery of every update below that page. Explicit refresh reconciles the loaded depth. Back restores the last anchor and offset using history state, re-reading up to the previously loaded depth as needed. Discard old responses on every scope change.

## 5. Lifecycle, local state and writes

Keep only unresolved and resolved on the server. **New** means unresolved, generation one, created in the last 24 hours according to server time. **Regressed** means unresolved with a generation above one. Explain that this issue has recurred after resolution. It does not assert that a manual reopen was a fresh event. Manual reopen keeps the generation. The first subsequent event after resolution advances it under the existing domain rules.

Store versioned preferences per browser origin and data source, isolating fixture mode. Allow theme, rail, shortcuts, refresh interval, recent and favourite slugs, last selection, named views and archive markers. Do not store raw event content, credentials, log queries or live selections. Saving free text requires explicit opt-in for that view. Inaccessible storage falls back to in-memory display defaults. Never claim a view or archive was persisted when saving failed. Provide a clear-local-preferences action and warn that other users of that browser profile share the state.

Archive markers use project, issue ID, creation time and generation. Apply after paging, independent of server counters. Report visible and locally hidden counts among loaded groups. Keep Load more available even if a page is entirely hidden. Archived here filters the loaded Open rows and explains when more remain. All reveals archived rows. Expire markers on observed resolution, changed identity or generation, or confirmed removal. Do not expire a marker just because a filter excluded a row. Archiving never changes retention, eligibility for automation or delivery history.

**Scope before mutation.** Validate a single enabled project against the live catalogue, display its name and check issue ownership. Explicit, sole and remembered single-project entries have identical safeguards. Require deliberate narrowing from a set, All, an ambiguous URL or an unscoped link. Missing, disabled, stale or unavailable catalogue state disables writes. Cancel confirmation and clear selection on a conflicting catalogue update. Keep project provisioning separate from the issue scope rules.

**Issue mutations.** Preserve [the existing batch rules](../2026-12-10-batch-issue-actions.md) for identity, response validation, cancellation and reconciliation. Extend them to Reopen with inverted status eligibility. Local archive operations use the same explicit selection boundaries but perform no lifecycle write.

1. For Resolve, Reopen and Delete, require one enabled project, a validated target in that project, settled query and the current group validator. Include an optional `If-Match` on the existing per-issue endpoints, mandatory for the Refined UI. Validate it in the same SQLite write transaction as the mutation, before changing anything. Return 412 on stale state and require a reread and deliberate action. Preserve requests from legacy clients without that header. Never silently remove the condition or retry on failure.
2. Freeze deduplicated targets at submission and invalidate stale confirmation dialogs. Keep at most three in-flight writes per tab, as in the current batch implementation. This protects the application independently of the number of Dot agents. Prevent double submission for both single and batch actions. On scope exit stop undispatched work and drain in-flight requests without leaking results into a new scope.
3. Require a matching validated 200 for Resolve or Reopen and a non-redirected 204 for Delete. Separate confirmed, skipped, missing, stale, rejected, unknown and unsubmitted results. A network failure cannot prove a write failed. Do not replay ambiguous operations. Reconcile from a fresh read, keep unknown outcomes ineligible until reread and require deliberate reselection. Preserve per-item feedback if refresh fails.
4. After a confirmed lifecycle change refetch the current group validator before another write. Keep local read-only development guards and project capability checks. Reject unsupported API versions visibly. Never fall back to a broader search or unrestricted writes. Update the synthetic fixture implementation and real client together.

**External delivery.** Preserve the [delivery API](../../../../apps/server/src/api/system.ts) and its existing server eligibility checks. Redrive operates on the original outbox ID, separately from issue validators. Before confirming, reread the owning issue and require the same eligible dead-letter entry with no pending retry. Invalidate the prompt if context, entry or retry history changes. Lock submission to one in-flight request. Accept a matching 202 as queued, reconcile 404, 409 and uncertain outcomes by rereading, and never replay a request automatically. Keep dispatcher retry policy, receiver configuration and signed content unchanged.
