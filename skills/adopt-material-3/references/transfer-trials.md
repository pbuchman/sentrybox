# Two offline migrations beyond SentryBox

[Process](../SKILL.md) · [SentryBox example](sentrybox.md) · [Verification](verification.md)

These small synthetic products had working code before migration. One
independent agent per product received this method, its isolated project
and product constraints. Neither saw the SentryBox conversation. Each had
to capture the original behavior, choose a pilot, implement the rules in
the existing technology and leave the next contributor a working guide.
The sample measurements below describe the trials. Select the target's
own workflows and thresholds before implementing a real migration.

## Quay, a browser queue without a framework

1. **Start.** Two destinations shared one controller. Preserve cobalt,
   job IDs, displayed order, hash URLs, in-memory resolution and reload
   behavior. Keep the browser runtime dependency-free. Record Live and All,
   open item 8, resolve it, return, resolve the other live item, check the
   empty queue, switch scope and reload.
2. **Change.** Keep state and history in the controller. Extract shared
   `Collection` and `Detail` templates with explicit data and event slots.
   Use one stylesheet and semantic HTML. Put each destination in its own
   file. Bind both imports to the inventory. Test invalid calls, including a
   local style, a new stylesheet, arbitrary markup and an extra prop.
3. **Verify.** Google Chrome 159 produced 48 original and 48 candidate
   states across light and dark, 1280 × 720 and 360 × 740. The repeat
   matched all candidate images and accessibility trees. The All journey
   still took four activations, with two Live and three All jobs visible.
   Minimum control height increased from 16 to 44 CSS px.
4. **Transfer again.** Two fresh contributors used the Quay project alone
   to implement a queue called Dock arrivals and rename it Port arrivals.
   Their two modules matched byte for byte. An independent browser harness
   loaded each implementation into the original board. Both scopes, both
   schemes and three sizes including 320 × 640 at 200% yielded 24 matching
   image and tree pairs. Keyboard scope changes kept focus. No axe violations
   appeared in those 48 renders.

Both readers found a conflict between unmounted examples and production
coverage. One changed the checker in an isolated copy, the other reported
a failure. Keep exercises outside discovery globs. Run the original
checks on the unchanged application and use a test-only import for examples.
Never weaken production registration. Use a supported parser as a development
dependency. The [web adapter](web.md) shows a small binding check.

## Cedar, an offline Java and XML checklist

1. **Start.** The product had a single launcher, one amber and brown
   checklist, three reversible tasks and a derived count. Use the complete
   task as the pilot. No save request, second screen or permission state
   existed. Record those as inapplicable. Build and verify locally.
2. **Change.** Keep the launcher, framework Views, minimum API 26, initial
   selection and absence of persistence. One `Checklist` owns a scroll
   container, title, count and ordered native checkbox rows. Centralize
   styles, night resources and version-specific overrides. Bind the
   manifest, activity, layout, style and a negative override test to Gradle.
3. **Verify.** On API 36 at 420 dpi all eight combinations passed, as did
   tapping twice to complete, rotation, Home, Back, a fresh launch, Tab
   and Space. Three rows remained visible at 320 × 640 dp and 200% text.
   The standard target height grew from 32 to 56 dp. The count contrast
   rose from 2.23 to 9.75 against its background.
4. **Transfer again.** Two other contributors used Cedar alone to create
   a different two-item crate and then rename one task and append a third.
   Each changed only two XML files. Four separate debug builds passed
   assembly, lint and structural checks. Before and after tapping the
   remaining tasks, compare both versions in both schemes at 411 × 914 dp
   and 320 × 640 dp with enlarged text on the narrow device. All 16 pairs
   matched on app pixels, bounds, accessible names, selection and counts.
   The two authors chose different local resource names. Verify stable IDs
   across each edit before normalizing them for comparison. Retain the
   original frames and exclude the changing OS status area from app pixel
   comparisons.

A first test confused background return with a fresh start. Running the
original and migrated build with the same launcher flags established that
Home retained selection and Back followed by relaunch reset it on this
device. Do not generalize that result. Follow the [Android adapter](android.md)
and verify each action against the actual target.

## Limits

These exercises validate the handoff on small web and framework Views
projects. They did not exercise a Compose migration, physical device,
TalkBack, hosted services or public release for either sample. Neither
project defines the visual identity, test count or release policy of
another application.
