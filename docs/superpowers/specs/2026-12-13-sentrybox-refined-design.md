# SentryBox Refined

**Design for review · 13 December 2026 · English operator console**

An operator sees two identical exceptions. One affects the billing worker in staging. The other started after a production webhook release. Within the first screen they can tell which service is failing, see whether the error is recurring and open the relevant application frame in one click. After checking the request they return to the exact row they left.

That is the test of this redesign. The existing console already gets from an issue to a useful frame quickly. Preserve that advantage while making the right issue easier to pick and the consequences of an action harder to misunderstand.

| Read for | Document | Main decision |
| --- | --- | --- |
| Product behaviour | [Interface and workflows](2026-12-13-sentrybox-refined/interface.md) | Compact list, one full detail view and direct event navigation |
| Engineering constraints | [Data and compatibility](2026-12-13-sentrybox-refined/data.md) | A project-aware private read model with consistent matching and stable order |
| Proof of completion | [Acceptance and regression checks](2026-12-13-sentrybox-refined/acceptance.md) | All 23 findings, real backend tests, both themes, independent scoring |
| Future execution | [Delivery and review](2026-12-13-sentrybox-refined/delivery.md) | Dot coordinates one integration branch, isolated preview, one final PR and verified Home Dev rollout |

This package describes a proposed release. The [current product contract](../../specification.md) and [compatibility matrix](../../reference/sentry-compatibility.md) describe what ships today. This document does not start a schedule, authorize an agent to start coding or report a deployment. The implementation plans and private launch handoff follow design approval.

## Why this scope

The 12 December audit covered 63 scenarios. At 1280 × 800 the first issue started at y=457, leaving four full rows. At 1440 × 900 there were five. Thirteen links had only ten distinct accessible names. One deep link required 106 Tab presses to reach the library frames control. With a long project name, navigation intercepted a checkbox click. Changing filters quickly could turn zero results into thirteen. On the shared deployment the audit was read-only. The blank page after deletion was observed in the synthetic demo. Treat those observations as reproduction inputs, never as proof of today's deployed version.

**Release goals**

- Make a pair of identical titles distinguishable before navigation. Show at least eight complete rows on the smaller laptop and nine on the larger one for the reference data.
- Keep source, count, time, activity and the opened event consistent with the search. Make project, issue and occurrence scopes explicit before any write.
- Reach an application frame in one click on laptop and at most six Tab presses to the evidence controls, even after choosing a distant occurrence.
- Make the result feel familiar to a Sentry user in both Light and Dark. Earn the visual score through measured work with real data shapes.
- Demonstrate a reproducible investigation in the English README. A reader should be able to repeat the example without an external account or a live incident.

## Approaches considered

| Approach | Benefit | Cost and decision |
| --- | --- | --- |
| Sentry Classic | Strong familiarity for existing Sentry users | Copies more navigation and hierarchy than this smaller product needs. Use it as the reference for equivalent tasks. |
| SentryBox Compact | More rows and shorter travel between actions | Density alone risks hiding the differences between incidents. Keep its disciplined sizing. |
| **SentryBox Refined** | Familiar task flow, compact proportions and a restrained identity | Requires coordinated changes to the query, list, detail and evidence views. Selected by the owner. |

A stylesheet-only pass would leave the missing service data, races and inaccessible event history. Building a new monitoring suite would dilute this work. The chosen design keeps the React console, Fastify private API and SQLite store and extends the smallest surfaces that can deliver the operator journey.

## Decision record

**Confirmed by the owner.** Cover all 23 findings and selected useful additions. Backend, API and data changes are allowed with compatibility and data preservation. Use the approved visual system, one compact density and complete mobile workflows. Deliver through independent work branches where useful, a shared integration branch, independent reviews and one final implementation PR. Support a pre-merge deployment with the real backend and synthetic data. Dot owns follow-through and the saved schedule. Every new chat needs a direct link. Successful completion includes verification on Home Dev.

**Design choices made under delegation.** The following defaults keep the release small and are open to correction in this review.

| Choice | Reason |
| --- | --- |
| Start with last valid projects, Open, all retained time and latest matching activity | Avoid hiding an old unresolved incident or making the reproducible demo depend on today's date. |
| Read across projects, modify issues only in an explicit single-project context | A broad search must never become a broad write. |
| Use the existing issue number with a visible project slug | Stable, searchable and unambiguous without assigning new codes or migrating old links. |
| Save views and archive in this browser only | No accounts, new shared state or notification rules. A new generation resurfaces. |
| Use small activity charts, keyboard-accessible previews and one destination for full diagnosis | Preserve scan speed without a second detail implementation or another dashboard. |
| Opt in to server-side operator queries and reuse existing evidence and lifecycle routes | Keep old URLs, clients and automation working. No schema change is required by this design. |
| Deploy a separate candidate on Home Dev and keep the shared service on verified releases from main | Test real persistence before merge without replacing a service that can receive real events. |

**Deferred.** Escalation detection, trend ranking, scheduled or threshold muting, server-synced views, a command palette, a second detail drawer and an interactive aggregate chart. Keep the existing identity model. Exclude new roles, public sharing, ingestion changes, source fetching, source maps, tracing, AI diagnosis, new notification destinations and production rollout. No direct writes to the shared incident dataset during acceptance.

## What the builder can decide

Component boundaries, SQL structure, icon library, final accessible colour values, small optical adjustments within the sizing ranges and the preview packaging mechanism are engineering choices. Demonstrate the stated behaviours and measurements. A change to data visibility, lifecycle or external side effects, a destructive recovery, wider infrastructure access or a new recurring cost requires a separate owner decision. An unavailable check remains blocked.

The baseline for this design is `bfafb93ced9bdcda20daf7446bab2a44cc4b9734`. Reconcile later changes with the requirements before building. All acceptance scenarios are described here so reviewers do not need a private audit checkout, screenshots of real incidents or this conversation.

## Reference views

Use [Sentry Issues](https://docs.sentry.io/product/issues/) for scanning, filtering and preview, and [Sentry Issue Details](https://docs.sentry.io/product/issues/issue-details/) for the separation between issue totals and individual events. Compare corresponding tasks and visual rhythm. Distinguish documentation imagery from a live session. Capture the date, theme and evidence used in the review. Preserve SentryBox branding and its own grouping and retention semantics.
