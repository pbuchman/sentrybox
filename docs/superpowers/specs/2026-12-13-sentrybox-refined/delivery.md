# Delivery and independent review

[Design](../2026-12-13-sentrybox-refined-design.md) · [Interface](interface.md) · [Data contract](data.md) · [Acceptance](acceptance.md)

This is the operating specification for **future** work. A separate owner-approved handoff starts execution. A checkout of this document grants no access. Keep the actual scheduler ID, task URLs, local paths, private deployment addresses and operational evidence outside the public repository.

## Who does what

| Role | Required runtime | Output |
| --- | --- | --- |
| Coordinator | OpenAI Dot | Verified schedule, task links, private progress record, routing, escalation and closure |
| Lead implementer and integrator | GPT-6.3 Astra Persistent | Integrated candidate, tests, proposed fixes, documentation and evidence of the exact source revision |
| Code reviewer | Independent GPT-6.3 Astra MAX | Actual diff review, findings and verification of the final revision |
| UX auditor | Independent GPT-6.3 Astra MAX | Hands-on Chrome report for both themes and eight scores per theme |
| QA engineer | Independent GPT-6.3 Astra MAX | Reproductions, regression matrix, real persistence and failure-path evidence |
| Release engineer | GPT-6.3 Astra MAX | Preview proof, required checks, PR and merge identity, release digest, Home Dev verification and cleanup |

Use an independent context for each reviewer. Assign corrections to the author and return the actual revision to the appropriate reviewer. Anyone who authors a fix cannot approve it. Keep independent agents on disjoint writable branches. Reviewers inspect an immutable candidate. Additional coding tasks use the implementer profile. The lead can own a single change directly. Avoid spinning up a worker merely to duplicate an existing assignment.

At dispatch Dot checks current slots, active owners and dependencies, including which agent can use a shared screen or preview. Never assume a fixed number of parallel agents. Serialise conflicting work, browser interaction on the same screen and shared release activity. Queue work when slots are full. No user-imposed cost, time or agent budget. A tool limit remains a real limit.

**Verify the runtime.** Check the target computer, app connection, project, effective model and actual mode from the created task's available metadata or visible controls before work starts. Persistent and MAX are distinct. A prompt asking for a mode is insufficient evidence. Use an initialization-only instruction until verified. If Dot cannot select or prove a required mode, suspend that assignment and request the smallest necessary user action. Do not silently downgrade or mark work done under an unknown runtime.

**Every new chat requires a link.** Use visible tasks that expose a genuine, owner-accessible link. On creation immediately send the link in the owner's private Dot conversation with role, purpose, revision or scope and verified mode or pending verification. Include retries in a fresh thread, replacements, support tasks and rechecks. Follow-ups within the existing task reuse its link. Do not construct guessed URLs or create public shares. If a link cannot be obtained, report the limitation and pause new dispatch until the owner can access it. All workers must route further delegation through Dot.

## The saved schedule

Use Dot's ongoing task for immediate follow-through and **one saved recurring check** for recovery. The [Dot task guide](https://learn.chatgpt.com/docs/dots/tasks-and-memory) describes scheduled work, follow-ups and separate task context. The [computer guide](https://learn.chatgpt.com/docs/dots/computers-and-apps) describes local access. Local skills, the repo and Chrome require a connected computer with the app available. [Persistent mode](https://learn.chatgpt.com/docs/long-running-work) applies to the implementation task. It does not replace the required schedule.

1. Before opening work, locate the unique run by repository, design revision and integration branch. Reconcile any existing schedule and tasks. Create the control schedule only if absent. Aim for every 15 minutes in Europe/Warsaw while active. Use the closest supported recurring interval if necessary and disclose it. Confirm the saved name, cadence, timezone, next check, destination and cancellation conditions by reading it back. If scheduling or access to the record cannot be verified, report a blocker before starting implementation.
2. Maintain a private, durable record reachable from the schedule and the main conversation. The schedule carries the run key, record locator, approved document revision, current objective, escalation rules, reporting destination and stop condition. The record carries the changing state. Keep instructions short enough for recovery without the original chat.
3. On each wake, read the record first. Compare the actual task activity, last verified outputs, branch, PR, checks and deployment with the recorded state. A scheduled wake asks the coordinator to reconcile. It never independently starts another delivery pipeline.
4. Serialize decisions through one coordinator. Claim a stage before dispatch using a unique run, stage, scope and revision key. Record this intent before an external operation. Check for an existing task or effect with that key after any interruption. With uncertain ownership or an unavailable record, wait and reconcile before retrying. Never duplicate a PR, write, deployment or merge on timeout.
5. If work is progressing, leave it alone. When an agent is idle without the required evidence, ask for the missing result in its original thread. After two checks without evidence of progress, inspect the cause. Replace only a confirmed stopped worker, release its ownership and link the replacement. Wait on legitimate long tests. Three failed attempts at the same underlying problem trigger a concise escalation with evidence and the decision needed. This is separate from the number of successful review rounds.
6. On a human decision, park the affected action. Continue independent safe work. Send one notification per distinct blocker. On owner cancellation, stop new dispatch, handle delegated tasks individually, reconcile any active operation and disable the schedule. On verified completion disable the schedule and confirm it is inactive. [Dot controls](https://learn.chatgpt.com/docs/dots/controls) distinguish stopping a task, pausing Dot and cancelling a schedule.

### Minimum recovery record

| Section | Required facts |
| --- | --- |
| Identity | Run key, repository, approved spec and plan revisions, source base, integration branch, expected target and granted limits |
| Work | Current stage, active owner per scope, dispatch keys, links, effective runtimes, worktrees, latest verified progress, last check and next action |
| Candidate | Reviewed source SHA, source tree, preview digest, seed version, independent results, unresolved findings, owner and attempt count per finding |
| Delivery | PR, head and base, tested merge result, required checks, actual main commit, release run, approved index digest, observed runtime identity and rollback reference |
| Control | Schedule identifier and effective cadence, blockers, notification receipts, cancellation request and final cleanup verification |

Give each new agent the approved packet and plan locations, the exact revision and working directory, its read/write boundaries, dependencies, required proof, stop conditions and reporting destination. Do not forward secrets or private incident data. A completed chat is a prompt to inspect its output. It does not satisfy a gate by itself.

## Sequence and reset rules

| Stage | Required evidence before moving forward |
| --- | --- |
| 1. Prepare | Verify user authorization, actual tools, repo identity, branch protection, host policies, baseline checks, current deployment and schedule. Record which baseline failures already exist. |
| 2. Integrate | Use scoped work branches and one integration branch from a verified main base. Reconcile all work into one candidate. Test behaviours before and after each fix. No intermediate merge to main. |
| 3. Review code | Independent reviewer examines the total change against base and verifies fixes. Review data scope, race handling, migration impact, UI, tests, packaging and preview isolation. Block preview of an unreviewed deployment mechanism. |
| 4. Deploy preview | Release engineer builds the exact reviewed candidate, verifies isolation and records its immutable identity and health. Only synthetic data may be written. |
| 5. Exercise the product | QA and UX inspect that build independently. Use separate synthetic datasets or reset between runs. Return findings to the implementer. Repeat code review, preview and affected tests after fixes. |
| 6. Document | Capture the finished UI, verify the English README walkthrough and update the project documentation. Reconcile the exact candidate including documentation with all independent reviewers. |
| 7. Final PR | Open or update the single implementation PR as a draft. Verify actual CI and required approvals, clear review findings, verify the candidate against the current base and mark ready only when gates pass. |
| 8. Merge and release | Under the future approved handoff, merge through repository controls. Confirm the actual main revision, release workflow, approved digest and shared deployment. |
| 9. Close | Verify the live result read-only, remove the isolated preview safely, report proof and residual limits, retire the control schedule and confirm its state. |

A changed source or base invalidates checks it can affect. Before merge compare the final PR head, base and proposed merge tree to the reviewed candidate. Bring in a changed base and retest any changed tree. Re-run independent diff review on the final revision. For documentation-only updates, carry forward behavioural evidence only with a recorded comparison proving unchanged build inputs and runtime content. Otherwise rebuild and rerun. Use the same rule for preview evidence. Require explicit final reviewer conclusions for the exact revision. Never manufacture a passing score, bypass repository controls or accept a stale green check.

## Pre-merge deployment and rollback

**Add a separate preview path.** The [current CI](../../../../.github/workflows/ci.yml) builds without publishing on a PR. The [release workflow](../../../../.github/workflows/release-image.yml), [delivery listener](../../../../deploy/home-dev/deploy-webhook.mjs), [approval check](../../../../deploy/home-dev/approved-release.sh) and [deployment script](../../../../deploy/home-dev/deploy.sh) protect the shared main service. Change the capability to deploy a reviewed branch by adding an isolated target. Keep the shared service's main, digest and control checks intact.

- For the first preview, build from a clean reviewed Git archive of the exact integration commit on an authorized isolated builder. Build the packaged Linux amd64 runtime, run the existing scan and packaging checks and record source revision, image identity and transfer checksum. A reviewed operator-run launcher can transfer an immutable image archive to a separate, unprivileged Home Dev preview runtime without waiting for a workflow on main. Verify the received bytes and running image. Use the same procedure for later previews. Never pass a branch image to the shared deployment webhook.
- Run a private, uniquely named instance with a fresh disposable database, synthetic projects and synthetic credentials. Use a separate port, isolated storage, private browser access and denied external delivery. No shared volume, live database copy, host control socket, public route, production keys, forwarding, real webhook receiver or persistent change to the installed control release. Never run privileged code supplied by a PR. If an authorized isolated target or routing is unavailable, stop before the preview gate. A fixture-only result cannot substitute for it.
- Rehearse wrong SHA, digest mismatch, failed scan, occupied port, stale candidate, failed readiness, process restart, duplicate launch, cleanup after failure and unchanged shared service. Remove only resources owned by the run after verifying their identities. Test scheduler restart after a dispatch and a lost acknowledgment after an external action. Show no duplicate side effect.
- After merge derive the new release identity from the actual successful main push run. Verify its approved OCI index and the runtime digest as distinct values. A fresh main build may differ from the preview. Verify source equivalence, release checks, provenance and the running deployment rather than claiming the preview digest was promoted. If main advances, reconcile the superseding release without forcing an older version through.
- Verify readiness, expected routing, storage and delivery health against the baseline. Read Issues and a safe detail on Home Dev, check the deployed assets and record the identity. Never resolve, delete, provision, export real evidence or initiate a live external notification for this check.
- Preserve the existing automatic failure handling. If intervention is needed, follow the [rollback and recovery runbook](../../../examples/intexuraos-home-dev/runbooks/backup-and-recovery.md) with a verified previous digest and compatible live database. Verify recovered health and report failure of the candidate. A rollback is not delivery success. An incompatible database, ambiguous release or risk of losing newer writes requires operator intervention. No automatic snapshot rewind. [Protected control installation](../../../examples/intexuraos-home-dev/runbooks/protected-control.md) is a separate operation.

## README as a working product demonstration

Write for the developer evaluating a private error console. Show a true result before setup details. Lead with the specific advantage of grouping repeated SDK errors, retaining redacted evidence on the operator's infrastructure and reaching a useful application frame. Show the supported scope and the cost of operating storage and private access.

1. Open with a clear product statement and the refined mark. Use a wide, legible list screenshot showing matching error titles, the service, issue number and activity that distinguish them.
2. Walk through a synthetic webhook failure. Identify the affected release and environment, show the selected occurrence and point to the exact function, file and line. Explain what the evidence establishes. Show the matching log query and distinguish it from actually reading logs.
3. Include a Dark example and a compact mobile example. Use accurate alt text and short captions. Capture rendered product pixels at a declared viewport. Use safe synthetic data, no recreated UI, private domains, credentials or misleading text overlays. Replace outdated captures and check image size and readability in the rendered README.
4. Offer a reproducible local demo with the pinned toolchain and a separate path to a first real installation. Keep English setup, limits, supported SDKs, export scope, local-only preferences and operational responsibilities easy to find. Update the documentation index, product contract, compatibility notes and preview runbook where behaviour changes.
5. Have someone other than the author repeat the steps from a clean checkout, match the visible IDs, counts and file location to the screenshots and verify links and documentation tests. Capture these materials only after the actual UI exists.

## Reporting to the owner

Send a private link at every chat creation and concise updates on meaningful stage completion, a required decision, a material failure or verified completion. No routine poll messages. The closing report includes PR, source and merge commits, CI and release links, digest and runtime proof, QA and UX results, limitations, documentation links, cleanup and disabled schedule status. Never include secret values or third-party incident details.
