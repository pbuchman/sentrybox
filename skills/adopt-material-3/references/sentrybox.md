# Worked migration in SentryBox

[Sequence](../SKILL.md) · [Real client captures](https://github.com/pbuchman/sentrybox/blob/main/README.md#screenshots)

SentryBox is an error tracker with a dense browser console and a React
client inside an Android shell. Selecting the right project, environment,
issue and occurrence before acting matters more than a uniform arrangement
of pixels. The desktop table and phone cards serve different tasks. Both
clients can use the same component implementation. A native Compose app
would share the decisions through theme roles and behavior contracts.

## What happened and what to take from it

| Stage                        | Concrete evidence                                                                                                                                                                                                                                                                                                                          | Equivalent work in another product                                                                                         |
| ---------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ | -------------------------------------------------------------------------------------------------------------------------- |
| Establish the starting point | The [baseline audit](https://github.com/pbuchman/sentrybox/blob/main/docs/design-audit.md) at `6a2e00c` measured 150 synthetic captures in two themes. Serious axe findings affected 68. Seven desktop rows were visible at 62 CSS px each                                                                                                 | Count states and record the actual task cost. Fix the data seed, clock and renderer                                        |
| Run a vertical pilot         | Issues covered the project scope, list, filters, occurrence, stack, actions and Back. The owner accepted this direction and reserved final visual review until after this deployment                                                                                                                                                       | Choose a similarly consequential loop. Apply the target's own acceptance points                                            |
| Decide once                  | The [design system](https://github.com/pbuchman/sentrybox/blob/main/docs/design-system.md) owns fixed teal roles, Inter, JetBrains Mono and a licensed symbol set. A build check compares 136 tokens and six derived files                                                                                                                 | Keep the target identity. Generate any copies required outside the normal bundle                                           |
| Transfer structure           | [Ten typed templates](https://github.com/pbuchman/sentrybox/blob/main/docs/design-system/templates.md) and a [screen inventory](https://github.com/pbuchman/sentrybox/blob/main/docs/design-system/screens.md) cover new and existing work. The migration checked 60 production UI files outside the shared layer                          | Map destinations, shell parts and special behavior separately. Limit exceptions to current owners                          |
| Verify implementation        | The [rendered suite](https://github.com/pbuchman/sentrybox/blob/main/scripts/ui/README.md) exercised 56 runs with 132 primary states. A separate Chrome review examined 498 captures, 454 axe scans, 44 Issues paths and 8 saved-view paths. No axe violations were reported in that review. The seven 62 px desktop rows remained visible | Run a fixed CI subset and inspect the broader matrix. Report each denominator separately                                   |
| Check the native boundary    | A QA APK displayed synthetic records on Android 16 API 36. README uses full emulator frames with system bars. The normal build excludes the fixture bundle                                                                                                                                                                                 | Record the build and execution environment. Distinguish an emulator screenshot from a production account or device upgrade |

The baseline and the expanded review have different coverage. Do not divide
their findings by one another. The fixed palette, type scale, row count and
post-release owner review are project choices. They are not Material 3 mandates.

## Failures that improved the rules

- **An example contradicted the catalog.** Two contributors without prior
  context produced identical initial settings screens. Adding a read-only
  environment resulted in ordinary text from one and a badge from the other.
  The written example allowed text while the working catalog used a badge.
  The team aligned the instructions and examples and protected the role in
  a structural test. A new pair produced 16 identical pairs of renders across
  both versions, two themes, both client layouts and two text sizes.
  [The exercise](https://github.com/pbuchman/sentrybox/blob/main/docs/design-system/workflow.md#fresh-contributor-exercise)
  verifies this particular task. Repeat it with another domain.
- **A shared action differed in consequence.** The web client removed saved
  views immediately while Android asked first. Both now open a shared
  confirmation with the actual storage scope. The controller rejects a retry
  against a same-name replacement. Cancel restores the original trigger.
  A successful removal returns to the persistent editor on web or an adjacent
  row or empty heading on Android. Compare the real callers before sharing UI.
- **Automated checks missed a clipped prompt.** At 320 × 640 and 200% text
  an 80-character name scrolled the heading and confirm button off screen.
  The shared dialog now puts the consequence first and lets only the message
  scroll. A keyboard test checks the heading, both actions, initial Cancel
  focus and reachability of the full text. Review images as well as scores.
- **The server rendered a separate sign-in page.** The normal CSS build
  handled older engines. Login needed generated scheme-specific fallback
  colors. Trace standalone documents and startup surfaces before declaring
  shared coverage.

## Concrete source material

The linked paths are maintained examples from the source project. Apply
the corresponding implementation in the target's language.

- [Control intent mapping](https://github.com/pbuchman/sentrybox/blob/main/apps/web/src/design-system/controls.tsx),
  [typed templates](https://github.com/pbuchman/sentrybox/blob/main/apps/web/src/design-system/templates.tsx)
  and [runnable examples](https://github.com/pbuchman/sentrybox/blob/main/apps/web/src/design-system/template-examples.tsx).
- [Generated assets](https://github.com/pbuchman/sentrybox/blob/main/scripts/design/sync.mjs),
  [source guard](https://github.com/pbuchman/sentrybox/blob/main/scripts/design/structure.mjs)
  and [real browser checks](https://github.com/pbuchman/sentrybox/blob/main/scripts/ui/check.mjs).
- [Operator guide](https://github.com/pbuchman/sentrybox/blob/main/docs/product.md),
  [agent entry point](https://github.com/pbuchman/sentrybox/blob/main/AGENTS.md)
  and [reproducing screenshots](https://github.com/pbuchman/sentrybox/blob/main/docs/testing.md#refresh-readme-screenshots).
