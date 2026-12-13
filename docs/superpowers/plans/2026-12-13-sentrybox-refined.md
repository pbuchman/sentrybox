# SentryBox Refined execution index

**Owner-approved design** · 13 December 2026 · **Planned work** · No implementation, schedule or release is started by these files.

An operator must be able to pick the right one of two identically titled errors, open its first application frame in one click and return to the same row. The visible event, the query result and the scope of any action must agree. On the reference laptops the first issue starts by y=220 and the first application frame by y=340. The design is complete when these tasks work in both themes and on a phone, including during delayed requests and after a restart.

Start with the [approved design](../specs/2026-12-13-sentrybox-refined-design.md) at `249b66a317e4a09c33955ed5768b8107c72537ff`. Its review label records the original submission. Owner approval followed that commit. The [interface](../specs/2026-12-13-sentrybox-refined/interface.md), [data contract](../specs/2026-12-13-sentrybox-refined/data.md), [acceptance criteria](../specs/2026-12-13-sentrybox-refined/acceptance.md) and [delivery rules](../specs/2026-12-13-sentrybox-refined/delivery.md) travel with all three plans.

| Plan | Deliverable | Independent proof |
| --- | --- | --- |
| [A · Operator API](2026-12-13-sentrybox-refined-api.md) | Six tasks. Bounded queries, protected changes and direct event access | SQLite fixtures, two connections, keyset and clock checks, HTTP boundaries and comparative workload |
| [B · Operator console](2026-12-13-sentrybox-refined-console.md) | Twelve tasks. Compact, recognisable issue triage and diagnosis | Component and browser tests with deterministic timing, measured layouts and preserved context |
| [C · Preview and release](2026-12-13-sentrybox-refined-delivery.md) | Three tasks and four operational gates. Isolated preview, real application proof and English showcase | Independent code review, QA, Chrome audit, verified PR, release and Home Dev identity |

## Shared constraints

- Begin only on a separate owner launch instruction to Dot. Read the packet at the pinned plan revision and reconcile it with verified current main. Product baseline at design time was `bfafb93ced9bdcda20daf7446bab2a44cc4b9734`. Never reset newer work to it. Keep the approved source available while the run is active.
- Use one integration branch and one final implementation PR. Keep authors on disjoint branches and review immutable revisions. Use the host worktree and Git identity rules. Include the approved planning documents in the integration branch if missing, preserving any later index edits. Do not copy private handoff material or create a separate documentation PR.
- Use the pinned toolchain and frozen lockfile. Preserve production data, schema 10 at baseline, project identity, grouping, public ingestion, redaction, worker API, notification scope and protected release. Existing read-only proxy and private host safeguards remain in force. Only isolated synthetic environments may receive acceptance writes. No shared manual exports or live notifications.
- Preserve English project documentation and UI. Keep the design's deferred features out of this release. Engineering changes are allowed within the approved behaviour. Escalate an actual change to visibility, lifecycle, side effects, privileges, recurring cost or data recovery. Resolve routine engineering choices independently.
- Follow the installed Superpowers workflow. Use `superpowers:executing-plans` for the assigned tasks, test first and record outcomes in the private run record. Keep the tracked plans as reference documents. A task may already pass on a newer base. Reproduce and record that fact, then add only missing coverage. Never manufacture a failing test or an empty commit.
- Dot owns every dispatch. Before substantive work verify the actual environment, runtime, mode and an owner-accessible link. Send every new chat link privately on creation, including replacements and rechecks. Use existing threads for follow-ups. No agent-created hidden subtasks. Required roles, schedule recovery and stopping rules are in [delivery](../specs/2026-12-13-sentrybox-refined/delivery.md#who-does-what).

## Execution order and ownership

| Stage | Owner | Start and exit conditions |
| --- | --- | --- |
| Prepare | Dot and lead | Verify one saved schedule and durable record, correct computer, role capabilities, branch rules, baseline checks and existing Home Dev health. Record current main and test inputs. Create a clean integration checkout. |
| A1–A6 | GPT-6.3 Astra Persistent | A1 and A2 are independent. A3 takes both. A4 and A5 take A3. A6 integrates all five. Prove the serialized HTTP contract before freezing it for B. |
| B1–B4 | GPT-6.3 Astra Persistent | B1 can begin alongside A. B2 uses A's wire contract with fixtures until A6 is ready. Integrate and compare samples. B3 takes B1 and B2. B4 follows B3. |
| B5–B8 | GPT-6.3 Astra Persistent | Treat the applied query, page loading, compact rows and return state as ordered changes to the same routes. Run them in sequence. Check delayed responses after each integration. |
| B9–B12 | GPT-6.3 Astra Persistent | Finish anchored history, evidence, guarded actions and manual redrive in order. Never expose a new write path before its guards. |
| C1–C2 | GPT-6.3 Astra Persistent | C1 may be prepared in parallel with A and B. C2 needs the integrated UI, server and launcher. Local rehearsal precedes independent review. |
| Gates 1 and 2 | Independent GPT-6.3 Astra MAX contexts | Code reviewer examines the total change. Release engineer launches only the reviewed preview. QA and UX audit independently. Authors fix defects. Reviewers verify fixes on the corrected candidate. |
| C3 and Gates 3 and 4 | Lead, reviewers, release engineer and Dot | Capture only the corrected product. Validate the final revision and proposed merge tree, then one draft PR, CI, required approvals, merge, confirmed release, read-only Home Dev checks and cleanup. |

Keep a single writer for each of `app.tsx`, shared styles, client contracts, fixtures, route tests and deployment files at any instant. Serialise use of a shared screen, preview or release target. Capacity is discovered before dispatch. The three in-flight writes per browser tab are a product safeguard. They do not limit how many agents Dot may use.

## Assignment and review

Give each new worker the exact repository and worktree, base and candidate revisions, approved document locations, task IDs and dependencies, permitted paths, test environment, required proof, stop conditions and private reporting destination. Start with environment verification only. After actual mode and access are verified, issue the assignment below for the relevant role.

| Role | Assignment and required return |
| --- | --- |
| Lead and authors | Implement only assigned tasks with their RED and GREEN checks. Return commits, files, evidence, deviations and remaining failures. Lead integrates, resolves contract differences, verifies the combined result and owns corrections. |
| Code reviewer | Inspect the actual complete diff against the named base, including SQL, ownership, stale writes, race handling, accessibility, packaging and preview isolation. Give reproducible findings with file and line, then verify every correction and issue a decision on the final revision. No author approval. |
| QA | Reproduce the original cases and all additional checks with independent expected data. Prove persistence, failure outcomes and compatibility. Report each case and retest against the identified build. Never rely solely on an author's report. |
| UX | Exercise the actual preview in Google Chrome. Measure all required tasks against the approved design and dated official references, record active minutes and individual Light and Dark scores, then verify corrections. No interactive mockups. |
| Release engineer | Verify isolation, preview identity, current checks and approvals, PR and merge identity, main release and actual Home Dev state. Take only the stage authorized by Dot. Reconcile timeouts before another action and report cleanup. |

Every return includes actual mode, scope, revision, commands and observed results, unresolved findings, test limitations and a pointer to safe private evidence. An absent, blocked or partial result cannot be counted as a pass. Reviewers return findings to the author and examine the actual corrected revision, including after any base change.

## Audit traceability

These are assignments for future verification. Exact inputs and thresholds live in the [register](../specs/2026-12-13-sentrybox-refined/acceptance.md#regression-register). C2 and Gate 2 cover all rows again on the combined candidate.

| ID | Owner tasks | Observable result |
| --- | --- | --- |
| F01 | B3, B7 | Long project names never intercept row or master checkbox clicks. |
| F02 | B5, B6 | Five filter-opening delays retain the term and correct zero or single match. |
| F03 | B3, B5 | No delayed text crosses a project switch. |
| F04 | B9, B11 | Delete, final removal and Back always show a usable state. |
| F05 | A2, B11 | Double action sends one write. Reopen is deliberate. |
| F06 | B7 | One primary link and independent controls work by mouse, keyboard and touch. |
| U01 | A3, B7 | All 13 links have distinct names. ID and service identify the opened evidence. |
| U02 | B8, B9 | Return to rows 7, 8, 9 and page three restores position and focus. |
| U03 | A3, A5, B9, B11 | 48 of 143 matches, outside-event comparison and full-group impact agree. |
| U04 | A3, B7 | First and Last matching dates track both sort directions. |
| U05 | B10 | Breadcrumbs distinguish five seconds, midnight and missing time. |
| U06 | B3, B6 | Each of the six empty or unavailable states offers the correct action. |
| U07 | B4 | Unicode form limits and focus match the project contract. |
| V01 | B7 | First row by 220 px, 8/9 full rows or 7/8 filtered, stable selection. |
| V02 | B10 | Stack reflows before remaining path width falls below 240 px. |
| V03 | B9, B10 | At most six Tab presses even at occurrences 31, 75 and 140. |
| V04 | B5 | Filter footer and focused controls remain reachable in short windows. |
| V05 | B7 | No clipped sort or page overflow. Four rows at 761 × 800. |
| V06 | B4, B5, B7, B8 | Rotation retains focus, values, active selection and anchor. |
| V07 | B1, B7 | Measured focus and text contrast in both themes with non-colour cues. |
| V08 | B10 | One copy of repeated text and visible first frame by y=340 or y=700 on phone. |
| V09 | A5, B9 | Mobile history keeps ID, release and payload aligned through reload and navigation. |
| V10 | B11 | Cancelling Delete closes the menu and restores focus on small screens. |

## Candidate checks

From a clean checkout use `.node-version` (22.23.2) and the root package manager pin (pnpm 10.29.3). The [Dockerfile](../../../Dockerfile) pins the separate shipping runtime. Capture the baseline on the same host before the first change. Use distinct checkouts for comparative measurements.

```bash
node --version
corepack enable
pnpm --version
pnpm install --frozen-lockfile
pnpm --filter @sentrybox/web exec playwright install chromium
pnpm format:check
pnpm lint
pnpm typecheck
pnpm build
pnpm test
pnpm test:integration
pnpm test:mixed-starter
pnpm test:runtime-projects
pnpm --filter @sentrybox/web e2e
```

Record exit status for each command. A missing dependency or unsupported platform is a blocker for that check. Use the authorized matching environment to complete it. Include A6's workload, C1 and C2's isolated checks and C3's independent clean demo. The [actual CI](../../../.github/workflows/ci.yml) also covers Linux network and deployment contracts, licences, audit, scans, packaged starter and browser smoke. Inspect results for the reviewed tree and required branch rules before merging. See [Gate 1 onward](2026-12-13-sentrybox-refined-delivery.md#gate-1--review-and-establish-the-preview) for full release proof.

## Committing one task

Verify repository, branch and effective author for the intended account before each commit. Use only reviewed paths from that task's file map, including its tests. In the shell below set `files` to an array of the actual changed paths and `message` to the task's commit message. Inspect the diff, exclude unrelated changes and keep private materials outside Git.

```bash
git status --short --branch
git var GIT_AUTHOR_IDENT
git add -- "${files[@]}"
git diff --cached --check -- "${files[@]}"
git diff --cached -- "${files[@]}"
git commit -m "$message" -- "${files[@]}"
git log -1 --format='%H %T %s'
```

Record the resulting commit and tree, then link the evidence to that task in the private record. Only the integrated revision proceeds through the release gates.
