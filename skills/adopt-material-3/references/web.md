# Web adapter

[Decisions](decisions.md) · [Verification](verification.md) · [Modal keyboard behavior](https://www.w3.org/WAI/ARIA/apg/patterns/dialog-modal/)

1. Enumerate router entries, server-rendered pages, auth and recovery states,
   portals, dialogs, embedded views and error boundaries. Locate global resets,
   font faces, theme providers and all stylesheet injection paths. Record the
   actual host of each surface. A login document may bypass the client bundle.
2. Keep the existing renderer and framework. Define reference values and
   semantic CSS custom properties or equivalent theme values in one module.
   Use inherited scheme roles, scalable type and container width for nested
   panels. Verify computed styles in both themes and compiled assets against
   the supported browsers. Generate any isolated auth or email-safe subset
   from the canonical values. Preserve CSP, redirects and approved provider
   markup. Do not copy private branding or installation data.
3. Build the first shared controls over semantic HTML. Route actions through
   the existing controller. Make non-submit actions default to `type="button"`.
   Preserve links, field labels, group legends, native form validation,
   keyboard activation, disabled semantics and existing focus owners.
   Use one labeled hit area for a switch. Avoid nested interactive targets.
4. Compose the pilot from named slots. Keep an existing dense comparison table
   at desktop width. At narrower widths reveal supporting columns in each
   row or its detail, without losing the ID or primary action. Keep one
   scroll owner per axis. Explicitly contain only data that requires scrolling.
5. Constrain feature APIs. Use finite intents, owned styles and a typed model
   of domain states. Exclude arbitrary style and appearance parameters from
   public props. Audit existing third-party controls and protect their
   accessibility when adapting them. Publish the exact imports, slots and
   supported behavior in the target.

## Minimal integration example

Given an existing settings screen and a locally persisted preference, the
feature should be able to express only the task. This pseudocode names the
API to provide in the target's framework.

```tsx
<SettingsScreen title="Dispatch">
  <SettingsSection title="Driver alerts">
    <SettingsSwitch
      label="Late departures"
      checked={preferences.late}
      onChange={saveLatePreference}
    />
    <SettingsRow label="Depot">
      <DepotBadge depot={currentDepot} />
    </SettingsRow>
  </SettingsSection>
</SettingsScreen>
```

The controller owns persistence and failure recovery. A plain depot name
uses text unless the domain defines a depot badge. A draft preference
stored with other fields uses a form and submit. Keep selection and scroll
on browser Back, preserve deep-link identity, ignore stale responses and
restore focus on dismissal.

## Enforce and render

- Use the target's parser, linter or compiler to reject unsupported raw controls,
  literal presentation values and feature styles outside documented owners.
  Cover aliases, wrappers, spread props, CSS modules and custom properties.
  Limit any temporary exception to a path, interaction and count.
- Serve a deterministic local scenario with no live API requests. Run the
  project test runner, production build and actual browser checks. Inspect
  computed fonts, foreground/background pairs, focus order and hit rectangles.
  Expose overlays before inspecting them. Check the active topmost dialog.
- Compare a narrow page and a narrow panel inside a wide page. Include
  320 CSS px, primary desktop, keyboard-only operation, focus return,
  enlarged text, forced long values and reduced motion. Verify styles in
  a release-like bundle, including independent auth markup and error pages.
  For embedded clients continue with [Android checks](android.md).

## A static site without a bundler or hosted CI

Keep the runtime dependency-free. Put a local verification command beside
the existing scripts, such as `make check` for the inventory, source guard,
browser journeys and reviewed comparisons. Use an allowlist of public files
to serve a local copy. Verify that only those files are requested, that
test routes and fixtures are absent from the delivery directory and that
a direct request for test assets fails. Serving the entire development
directory is insufficient evidence of isolation.

If a supported parser is available in test tooling, use it through its
public API. For example, a small ES module with one view export can be
checked with Acorn supplied by the development environment.

```js
import { parse } from "acorn";
import assert from "node:assert/strict";

export function checkView(code, template) {
  const { body } = parse(code, { ecmaVersion: 2024, sourceType: "module" });
  const owner = body.find(
    (n) => n.type === "ImportDeclaration" && n.source.value === "../ui.js",
  );
  const binding = owner?.specifiers.find((s) => s.imported?.name === template);
  assert.ok(binding, "Import the registered template");
  const view = body.find((n) => n.type === "ExportNamedDeclaration");
  const calls = view?.declaration?.body?.body ?? [];
  const call = calls[0]?.expression;
  assert.equal(calls.length, 1);
  assert.equal(call?.type, "CallExpression");
  assert.equal(call.callee.name, binding.local.name);
  const props = call.arguments[0];
  assert.equal(props?.type, "ObjectExpression");
  return props.properties;
}
```

Adapt the example to the real export and call structure. Compare the returned
properties with the exact allowed slots. Reject spread, unexpected or computed
keys and duplicate slots. Include tests that fail after replacing the template,
adding a visual property or introducing a hand-built control. Test aliases as
well as direct imports. Check additional statements and nested callbacks with
the target's AST walker. This example verifies the top-level call only.
Avoid private runtime APIs. If no parser is available, use rendered behavioral
assertions and a documented source review until a proper parser is available.
