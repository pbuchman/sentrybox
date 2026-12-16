# SentryBox Refined Operator API Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Find the right matching occurrence across projects and reject stale writes without changing legacy clients.

**Architecture:** Add three opt-in private reads over SQLite and a conditional header on the three current lifecycle operations. Use one read transaction per response and a write transaction for each compare-and-mutate operation.

**Tech Stack:** TypeScript, Fastify, the existing SQLite adapter, Vitest and the Node.js acceptance harness.

**Spec:** [Approved design](../specs/2026-12-13-sentrybox-refined-design.md) · [Interface](../specs/2026-12-13-sentrybox-refined/interface.md) · [Data contract](../specs/2026-12-13-sentrybox-refined/data.md) · [Acceptance](../specs/2026-12-13-sentrybox-refined/acceptance.md) · [Delivery](../specs/2026-12-13-sentrybox-refined/delivery.md) · [Execution order](2026-12-13-sentrybox-refined.md)

## Global Constraints

- Use the approved design at `249b66a317e4a09c33955ed5768b8107c72537ff` and the [shared constraints](2026-12-13-sentrybox-refined.md#shared-constraints). Dot coordinates assignments. Use executing-plans within each assigned thread. No undeclared nested workers.
- Node.js 22.23.2 and pnpm 10.29.3 for development. Keep the pinned shipping runtime separate. Synthetic data only for writes and evidence.
- Keep schema version 10 at the approved baseline. Preserve migrations, grouping, receipt-time eviction, redaction, event ingestion, worker responses, exports, delivery and the strict project catalogue.
- Register new reads on the full private listener only. Keep host and origin guards, bounded parameters and `Cache-Control: no-store`. Never widen an invalid scope.
- No extra database, payload reprocessing or server-side preference store. A migration requires measured need, upgrade and recovery proof and a separate decision.

## Review Focus

- **AR1** A cursor replayed after a sort or scope change fails visibly. Duplicate scalars cannot widen the result.
- **AR2** A newly received but backdated occurrence invalidates the displayed group even when last-seen time is unchanged.
- **AR3** Equal counts and timestamps at a page boundary retain a complete, stable order in a static dataset.
- **AR4** A literal null token and an unknown facet remain distinct. A final-boundary occurrence counts exactly once.
- **AR5** An SDK event ID reused in another project never selects that event. Expiry never substitutes evidence.

---

## Wire vocabulary for A and B

The following field names are the handoff between server and UI. In server code derive the base types from `read-model.ts`, in the browser extend `apps/web/src/api/client.ts`. Check actual serialized examples across the boundary in A6 and B2. Keep the packages independent.

- `OperatorQuery` has `filters: PrivateFilters`, `scope: "single" | "set" | "all"`, `issueId: number | null`, `sort: SortKey`, `limit: number`, `cursor: string | null`, `window: WindowKey` and `asOf: string`. Transport filter keys flat. One exact slug with no scope means single. Use `scope=set` plus 2–20 distinct repeated slugs or `scope=all` without any. Validate exact membership against projects, including disabled ones for reads. Reject ambiguous combinations before normalizing. `issueId` is the group predicate. Reserve `issue` for opening details in the UI.
- Keep the existing facet tokens including `~v1:n` for null and encoding of literal reserved values. Within a field use OR. Across fields use AND on the same event. One status value `unresolved` or `resolved`, omitted for both. One literal `query` of at most 1,024 characters. No SQL evaluation of tokens. Reject unknown sort, time or scope instead of defaulting on malformed input.
- `SortKey` admits `last-desc` (default), `last-asc`, `first-desc`, `first-asc`, `events-desc`, `events-asc` and `severity-desc`. Seek on matching time for date orders, or matching count or severity (fatal > error > warn) followed by last matching time descending. Append numeric issue ID descending to all. History uses event time then SDK ID descending. Limit 50 by default, 100 maximum. Use a separate bounded, versioned cursor (2,048 characters maximum). For the history binding pass the complete HistoryQuery into the shared cursor functions, including the direction the returned cursor is meant to follow. Reject an API-supplied scope other than the allowed forms.
- `WindowKey` admits `15m`, `1h`, `6h`, `12h`, `24h`, `48h`, `7d`, `14d`, `30d`, `all` (default) and `custom`. New custom ranges require explicit UTC `from` and `to`. For old URLs with no `window` and one or both valid bounds, retain the exact predicate. Normalize both bounds to custom, or one bound to an internal `legacy` case with the other filter bound null. Do not infer a rolling range from a timestamp. For an open end chart up to `max(asOf, from)` and for an open start chart the 30 days ending at `to`. Label the chart period separately. Derive relative bounds from one server `asOf`. Reuse this ISO instant on subsequent pages, history and Back. Omit it on a fresh opening or poll. All retains null filter bounds and charts only the last 30 days. `serverTime` always reflects the request clock.
- `GET /api/operator/issues` returns `IssuePage`. Base fields are `v: 1`, `items: OperatorRowBase[]`, `nextCursor: string | null`, UTC strings `serverTime, asOf, chartFrom, chartTo`, nullable UTC `from, to` and `revision: string`. A3 names this shape `IssuePageBase`. Its revision covers ordered page identity, matching IDs, counts, levels, times and lifecycle facts. Compare like pages only. Exclude polling time, cursors and chart motion.
- `OperatorRowBase` extends `IssueListItem` with mandatory `matchingEventId: string`, matching count, `firstMatchingAt, lastMatchingAt: string`, `matchingLevel: "warn" | "error" | "fatal"`, `validator: string` and `source` with exactly the service, environment, release, exceptionType, title and culprit fields of `EventSummary` including their nullability. `ValidatorFacts` contains projectId, id, generation, status, updatedAt, occurrenceCount and maxEventRowId. IDs and counts are integers here. The digest covers all seven.
- A4 adds `bins: number[]` of length 24 to each row to form `OperatorRow`, and `facets: Facets | null` to the page (null on continuation). `OperatorAggregates` contains `binsById: Map<number, number[]>` and the page facets. Use the existing facet response vocabulary, always preserving the project scope. `GET /api/operator/project-counts` returns `{v: 1, counts: Record<string, number>}` for unresolved groups in the catalogue.
- `GET /api/operator/issues/:id/history` uses `HistoryQuery` extending the operator query with the route issue ID, exactly one owning project, `anchor: string | null` (SDK ID), `mode: "matching" | "all"` and `direction: "older" | "newer" | null`. Use direction only with a cursor. Bind continuation to the issue, initial anchor, direction, mode and effective event predicates. Explicitly ignore status in matching. Never convert an unrelated group filter to a matching group.
- `HistoryPage` contains `v: 1`, `items: EventSummary[]`, nullable strings `olderCursor, newerCursor, olderId, newerId, firstId, latestId, selectedId`, `membership: "matching" | "outside" | "missing" | "empty"`, numeric `matchingCount, retainedCount`, `mode`, `asOf` and `validator`. Neighbours describe the selection. Page cursors describe list edges. With no anchor select the latest eligible event. For an outside anchor return All with the same selection and a notice. A missing anchor has no selected evidence. A missing group returns 404.

## Test setup

Use the temporary migrated SQLite and injected Fastify patterns in `apps/server/src/api/private-api.test.ts`. Set `now = new Date("2026-07-30T12:00:00.000Z")` and inject it. Populate the [five acceptance inputs](../specs/2026-12-13-sentrybox-refined/acceptance.md#reproducible-inputs). Derive `SeedFacts` from input events before querying, with project slugs, webhookId, lastStagingId and per-group ordered event facts. Preserve service within each real group. One synthetic browser fixture may use different services. A4 uses a separate three-event boundary group. Test excerpts show required assertions. Create setup and local helpers in the named test files.

## File map

Paths are relative to the repository root. The test files belong to the same task as the production files. Respect the shared-file order in the execution index.

### A1 Query scope and clock

- Create `apps/server/src/api/operator-query.ts`, `apps/server/src/api/operator-cursor.ts`.
- Test `apps/server/src/api/operator-query.test.ts`.

### A2 Conditional lifecycle writes

- Create `apps/server/src/api/issue-validator.ts`.
- Modify `apps/server/src/api/issues.ts`.
- Test `apps/server/src/api/issue-validator.test.ts`, `apps/server/src/api/private-api.test.ts`.

### A3 Issue pages and matching sources

- Create `apps/server/src/api/operator-list.ts`, `apps/server/test/operator-seed.fixture.ts`.
- Modify `apps/server/src/api/read-model.ts`.
- Test `apps/server/src/api/operator-list.test.ts`.

### A4 Activity and aggregate counts

- Create `apps/server/src/api/operator-aggregates.ts`.
- Modify `apps/server/src/api/operator-list.ts`.
- Test `apps/server/src/api/operator-aggregates.test.ts`.

### A5 Anchored event history

- Create `apps/server/src/api/operator-history.ts`.
- Modify `apps/server/src/api/read-model.ts`.
- Test `apps/server/src/api/operator-history.test.ts`.

### A6 Private routes and workload proof

- Create `apps/server/src/api/operator-routes.ts`, `scripts/acceptance/refined-read-load.mjs`.
- Modify `apps/server/src/private-app.ts`.
- Test `apps/server/src/api/operator-routes.test.ts`.

## Work packages

### Task A1 — Query scope and clock

**Files:** [A1 file map](#a1-query-scope-and-clock).

**Interfaces:**
- Consumes: `parseFilters`, `canonicalTimestamp`, `positiveId` and `parsePageLimit` from `apps/server/src/api/query.ts`. Clock supplied by `PrivateAppOptions.now`.
- Produces: `parseOperatorQuery(raw: unknown, now: Date): OperatorQuery`, `encodeOperatorCursor(q: OperatorQuery, tuple: readonly (string | number)[]): string`, `decodeOperatorCursor(q: OperatorQuery, value: string): readonly (string | number)[]`. Export OperatorQuery from operator-query.ts and the cursor functions from operator-cursor.ts.

- [ ] **Step 1: Write the failing test** — Exercise scope ambiguity, repeated scalars, unknown project scope, nullable values, quoted search text transported literally, reversed ranges, old one-sided links and context reuse (AR1).

```ts
it("binds the cursor to scope and time", () => {
  const q = parseOperatorQuery({project:"shop-api", window:"24h"}, now)
  expect(q.filters.from).toBe("2026-07-29T12:00:00.000Z")
  expect(q.limit).toBe(50)
  const from = "2026-07-29T11:00:00.000Z"
  const legacy = parseOperatorQuery({project:"shop-api",from},now)
  expect([legacy.filters.from,legacy.filters.to]).toEqual([from,null])
  const c = encodeOperatorCursor(q, ["2026-07-30T11:00:00.000Z", 41])
  expect(() => decodeOperatorCursor({...q, sort:"first-asc"}, c)).toThrow()
  expect(() => parseOperatorQuery({project:["a","b"]}, now)).toThrow()
  expect(() => parseOperatorQuery({scope:"all", project:"a"}, now)).toThrow()
})
```

- [ ] **Step 2: Confirm RED** — run `pnpm exec vitest run --config vitest.workspace.ts --project @sentrybox/server apps/server/src/api/operator-query.test.ts`. Expect the operator parser or cursor functions are missing.
- [ ] **Step 3: Implement** — Validate raw cardinality before using the existing helpers, reject invalid scalar types and combinations, enforce limits and canonicalize filters. Compute the window once. Bind a cursor to a deterministic hash of normalized scope, predicates, endpoint, effective bounds, clock anchor, order and history mode. Check tuple arity, types, finite values, canonical encoding and length. Return the existing 400 error envelope on invalid input.
- [ ] **Step 4: Verify GREEN** — rerun `pnpm exec vitest run --config vitest.workspace.ts --project @sentrybox/server apps/server/src/api/operator-query.test.ts` and `pnpm --filter @sentrybox/server test`. Expect valid canonical round trips, rejected cross-context cursors and unchanged v1 parser tests.
- [ ] **Step 5: Commit** — use the [path-only procedure](2026-12-13-sentrybox-refined.md#committing-one-task) with the A1 files and `Validate operator scopes and bind paging to the active query`. Record the commit and evidence for independent review.

### Task A2 — Conditional lifecycle writes

**Files:** [A2 file map](#a2-conditional-lifecycle-writes).

**Interfaces:**
- Consumes: Existing `IssueRepository`, the private Fastify app and the temporary database pattern from `private-api.test.ts`.
- Produces: `issueValidator(db: ErrorHubDatabase, id: number): string | null` and `withIssueMatch<T>(db: ErrorHubDatabase, id: number, header: string | undefined, change: () => T): T` in `issue-validator.ts`. The wire value includes strong entity-tag quotes. Export `validatorFromFacts(facts: ValidatorFacts): string` for A3. The fields below are the complete input.

- [ ] **Step 1: Write the failing test** — Use two file-backed connections in addition to the in-memory fixture. Read a validator, commit a later insertion with an earlier event time on the second connection, then send the old header (AR2). Repeat across Resolve, Reopen and Delete.

```ts
it("rejects a stale delete even for a backdated arrival", async () => {
  const tag = issueValidator(db, id)!
  await insertBackdatedOccurrence()
  const res = await app.inject({method:"DELETE", url:"/api/issues/"+id,
    headers:{...privateJsonHeaders,"if-match":tag}, payload:{}})
  expect(res.statusCode).toBe(412)
  expect(repository.getById(id)?.occurrenceCount).toBe(before + 1)
})
```

- [ ] **Step 2: Confirm RED** — run `pnpm exec vitest run --config vitest.workspace.ts --project @sentrybox/server apps/server/src/api/issue-validator.test.ts`. Expect the missing validator or an unguarded write.
- [ ] **Step 3: Implement** — Compute an opaque digest of the ordered fields in Data §3, including maximum retained insertion ID. For a supplied tag compare and mutate within one immediate SQLite transaction. Preserve repository transactions as nested savepoints. Reject weak, wildcard, duplicate or malformed conditions. Return typed 412 `stale_issue` on a mismatch and existing typed 404 if missing. Never wrap asynchronous work in the transaction.
- [ ] **Step 4: Integrate** — Wrap all three handlers. Leave no-header callers and host, origin and JSON checks intact. Test a valid tag once, a stale replay, a missing issue, a failure before commit and no webhook change from an unsuccessful write.
- [ ] **Step 5: Verify GREEN** — rerun `pnpm exec vitest run --config vitest.workspace.ts --project @sentrybox/server apps/server/src/api/issue-validator.test.ts` and `pnpm --filter @sentrybox/server test`. Expect conditional and legacy paths pass and failed writes leave evidence intact.
- [ ] **Step 6: Commit** — use the [path-only procedure](2026-12-13-sentrybox-refined.md#committing-one-task) with the A2 files and `Guard operator changes with transactionally checked group validators`. Record the commit and evidence for independent review.

### Task A3 — Issue pages and matching sources

**Files:** [A3 file map](#a3-issue-pages-and-matching-sources).

**Interfaces:**
- Consumes: A1 `OperatorQuery`, A2 `issueValidator`, `eventFilterPredicate` and existing issue row mapping.
- Produces: `readOperatorPage(db: ErrorHubDatabase, q: OperatorQuery): IssuePageBase` in `operator-list.ts`. `seedOperatorDatabase(db: ErrorHubDatabase, now: Date, size: "queue" | "large"): SeedFacts` in the fixture, returning independent expected IDs and event facts. A4 extends this page with aggregates.

- [ ] **Step 1: Write the failing test** — Build the acceptance datasets with controlled ties, a null facet, literal `~v1:n` and a group whose newest event fails the filter. Independently sort seeded facts across at least 101 groups, all seven orders and three pages (AR3).

```ts
it("keeps the filtered source and order together", () => {
  const row = readOperatorPage(db, stagingQuery).items.find(x => x.id === facts.webhookId)!
  expect([row.matchingCount,row.occurrenceCount]).toEqual([48,143])
  expect(row.matchingEventId).toBe(facts.lastStagingId)
  expect(row.source.environment).toBe("staging")
  expect(row.validator).toBe(issueValidator(db,row.id))
  expect(allPageIds).toEqual(independentlySortedIds)
})
```

- [ ] **Step 2: Confirm RED** — run `pnpm exec vitest run --config vitest.workspace.ts --project @sentrybox/server apps/server/src/api/operator-list.test.ts`. Expect no operator page or missing matching source.
- [ ] **Step 3: Implement** — Create a single matching event relation with bound predicates and exact catalogue slug membership. Retain the escaped text and facet semantics of `eventFilterPredicate`. Apply project membership by slug only, avoiding the legacy alternative numeric lookup. Validate every selected slug. Group before paging, use a fixed SQL expression per allowed order, then a lexicographic seek and limit plus one. Pick the latest matching event by descending occurrence time and event ID. Read the validator inputs for the page as a set and reuse the pure encoding from A2. Factor the old row mapping without changing its wire output.
- [ ] **Step 4: Integrate** — Expose the page fields described above with a revision of stable row facts. Preserve group and source titles independently. Include the synthetic 13-group and large constructors in the test fixture, using server grouping rules and synthetic timestamps. Keep fixture imports out of the runtime dependency graph.
- [ ] **Step 5: Verify GREEN** — rerun `pnpm exec vitest run --config vitest.workspace.ts --project @sentrybox/server apps/server/src/api/operator-list.test.ts` and `pnpm --filter @sentrybox/server test`. Expect static pagination matches the independent oracle, even on ties. No compressed payload reads or per-row SQL/API calls.
- [ ] **Step 6: Commit** — use the [path-only procedure](2026-12-13-sentrybox-refined.md#committing-one-task) with the A3 files and `Page complete issue matches and return the exact occurrence source`. Record the commit and evidence for independent review.

### Task A4 — Activity and aggregate counts

**Files:** [A4 file map](#a4-activity-and-aggregate-counts).

**Interfaces:**
- Consumes: A3 page IDs, `SeedFacts`, same canonical predicates and time anchor. Existing nullable facet encoders.
- Produces: `readOperatorAggregates(db: ErrorHubDatabase, q: OperatorQuery, ids: readonly number[]): OperatorAggregates` and `readProjectCounts(db: ErrorHubDatabase): Record<string, number>` keyed by slug. Narrow the A3 return type to `IssuePage` by adding bins and facets.

- [ ] **Step 1: Write the failing test** — Use a one-day range with events at the lower boundary, first hourly boundary, last endpoint, and an excluded outside event. Test coincident endpoints and null versus literal facets (AR4).

```ts
it("counts boundaries exactly once", () => {
  const bins = readOperatorPage(db, day).items[0]!.bins
  expect(bins).toHaveLength(24)
  expect([bins[0],bins[1],bins[23]]).toEqual([1,1,1])
  expect(bins.reduce((sum,n) => sum+n,0)).toBe(3)
  expect(readProjectCounts(db)["empty"]).toBe(0)
})
```

- [ ] **Step 2: Confirm RED** — run `pnpm exec vitest run --config vitest.workspace.ts --project @sentrybox/server apps/server/src/api/operator-aggregates.test.ts`. Expect the chart, counts or context-sensitive facets are absent.
- [ ] **Step 3: Implement** — Count in-window occurrences grouped by page ID and bin in one set query. Use integer UTC milliseconds, clamp only the exact upper endpoint to bin 23 and handle a zero-duration interval explicitly. Use the same range on all pages. Compute each initial-page facet against all other filters, using event counts. Compute project counts separately from unresolved retained groups including disabled projects and zeroes.
- [ ] **Step 4: Integrate** — Compose all page reads in one short database read transaction. Use no payload columns. Test that querying later pages does not invalidate the first page. Poll that first page with a later clock but identical facts and verify the same revision. Then exchange one arrival and one departure at equal count and verify a different revision.
- [ ] **Step 5: Verify GREEN** — rerun `pnpm exec vitest run --config vitest.workspace.ts --project @sentrybox/server apps/server/src/api/operator-aggregates.test.ts`. Expect 24 non-negative integers per row, totals explained, facet labels round trip and counts remain scoped.
- [ ] **Step 6: Commit** — use the [path-only procedure](2026-12-13-sentrybox-refined.md#committing-one-task) with the A4 files and `Return bounded hourly or proportional activity and independent project counts`. Record the commit and evidence for independent review.

### Task A5 — Anchored event history

**Files:** [A5 file map](#a5-anchored-event-history).

**Interfaces:**
- Consumes: A1 query normalization, A2 validator, A3 fixture and the existing `EventSummary` mapping.
- Produces: `readOperatorHistory(db: ErrorHubDatabase, issueId: number, q: HistoryQuery): HistoryPage` and `parseHistoryQuery(raw: unknown, now: Date, issueId: number): HistoryQuery` in `operator-history.ts`.

- [ ] **Step 1: Write the failing test** — Use 143 events, 48 matches, one equal-time tie and a second project sharing a synthetic SDK event ID. For at75 take the 75th event of the descending All order. Exercise matching, all, missing, expired and foreign anchors (AR5).

```ts
it("opens the deep anchor without walking earlier pages", () => {
  const h = readOperatorHistory(db,id,at75)
  expect(h.items.some(e => e.id === at75.anchor)).toBe(true)
  expect(h.items.length).toBeLessThanOrEqual(50)
  expect(h.olderId).toBe(orderedIds[75])
  expect(h.newerId).toBe(orderedIds[73])
  expect([h.matchingCount,h.retainedCount]).toEqual([48,143])
})
```

- [ ] **Step 2: Confirm RED** — run `pnpm exec vitest run --config vitest.workspace.ts --project @sentrybox/server apps/server/src/api/operator-history.test.ts`. Expect history cannot seek directly to the anchor.
- [ ] **Step 3: Implement** — Check owning project and issue together. Compute neighbours, first and last with ordered seeks on occurrence time and event ID. Apply occurrence predicates even after group status changes. Centre a bounded page on the anchor, issue direction-bound cursors, and return out-of-filter or missing state explicitly. Scope SDK IDs to the issue. Keep row locators separate.
- [ ] **Step 4: Integrate** — Test older and newer paging without duplicates, short boundary pages, an expired anchor never replaced, and direct access to an out-of-filter event in All. No payload decompression on this route.
- [ ] **Step 5: Verify GREEN** — rerun `pnpm exec vitest run --config vitest.workspace.ts --project @sentrybox/server apps/server/src/api/operator-history.test.ts`. Expect history directions, membership, counts, cursors and validator agree in a single read transaction.
- [ ] **Step 6: Commit** — use the [path-only procedure](2026-12-13-sentrybox-refined.md#committing-one-task) with the A5 files and `Seek directly to retained evidence and adjacent matching events`. Record the commit and evidence for independent review.

### Task A6 — Private routes and workload proof

**Files:** [A6 file map](#a6-private-routes-and-workload-proof).

**Interfaces:**
- Consumes: A1–A5 read functions. `createPrivateApp`, `createOperationsContext`, `openDatabase` and the private API test setup.
- Produces: `registerOperatorRoutes(app: FastifyInstance, db: ErrorHubDatabase, now: () => Date): void`. Serve the three GETs in the contract above. The local benchmark takes `--base <built-base-root> --candidate <built-candidate-root>` and uses disposable stores only.

- [ ] **Step 1: Write the failing test** — Inject the new routes into full private, worker and public test apps. Compare the project catalogue and legacy response schema before and after registration. Test invalid scopes, cache headers, IDs, origin checks and query validation.

```ts
it("keeps the operator projection private", async () => {
  const path = "/api/operator/issues?project=shop-api"
  const res = await privateGet(path)
  expect(res.statusCode).toBe(200)
  expect(res.headers["cache-control"]).toContain("no-store")
  expect(res.json().v).toBe(1)
  expect((await workerGet(path)).statusCode).toBe(404)
  expect((await publicGet(path)).statusCode).toBe(404)
})
```

- [ ] **Step 2: Confirm RED** — run `pnpm exec vitest run --config vitest.workspace.ts --project @sentrybox/server apps/server/src/api/operator-routes.test.ts`. Expect a valid private request gets 404 or lacks the agreed fields.
- [ ] **Step 3: Implement** — Register after the `workerScope` early return under the existing private guards. Set cache and error semantics for all responses. Map client input failures to typed 400 and scoped misses to 404. Keep old routes unmodified except the A2 optional header. Compare fixture evidence with an independent injected request.
- [ ] **Step 4: Integrate** — Adapt the workload patterns in `scripts/acceptance/storage-read-load.mjs`. Build base and candidate separately. Measure the existing `/api/issues` on base and the equivalent `/api/operator/issues` on candidate, including the response aggregates. Benchmark 30 warm default reads for both on the same host and seeded facts, 1,000 groups and 10,000 events minimum for large. Report query counts, p95, non-default orders and concurrent ingestion. Never point it at Home Dev.
- [ ] **Step 5: Verify GREEN** — rerun `pnpm exec vitest run --config vitest.workspace.ts --project @sentrybox/server apps/server/src/api/operator-routes.test.ts` and `pnpm build && pnpm test:integration && pnpm --filter @sentrybox/server test`, then `node scripts/acceptance/refined-read-load.mjs --base "$BASE_ROOT" --candidate "$PWD"` with the verified built baseline path. Expect all tests pass, legacy behaviour remains and no repeatable default p95 regression exceeds both 20% and 50 ms.
- [ ] **Step 6: Commit** — use the [path-only procedure](2026-12-13-sentrybox-refined.md#committing-one-task) with the A6 files and `Expose guarded operator reads and verify their performance`. Record the commit and evidence for independent review.
