# Android adapter

[Decisions](decisions.md) · [Verification](verification.md) · [Touch targets](https://developer.android.com/develop/ui/compose/accessibility/api-defaults)

Inspect Gradle modules, minimum and target SDK, launcher and deep-link
activities, navigation graphs, fragments, theme overlays, WebView host,
permissions, notifications and debug source sets. Trace who owns navigation,
saved state, the keyboard and system bars. Follow every applicable row.

| Renderer                                                                                    | Implementation                                                                                                                                                                                                                                  | Checks                                                                                                                                                                 |
| ------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| [Jetpack Compose](https://developer.android.com/develop/ui/compose/designsystems/material3) | Keep the supported Compose and Material versions. Supply one MaterialTheme with ColorScheme, Typography and Shapes. Put named spacing, status and motion roles alongside it. Components resolve roles. Screen composables take state and events | Check [semantics](https://developer.android.com/develop/ui/compose/testing), previews and instrumented behavior. Inspect actual bounds and rendered text               |
| [Views or XML](https://developer.android.com/develop/ui/views/theming/themes)               | Preserve the working theme parent until its compatibility is checked. Centralize attributes, night resources, dimensions, text appearances and component styles. Resolve typed attributes in custom views                                       | Check theme overlays in activities and dialogs, layout variants, resource fallbacks, navigation and Espresso flows                                                     |
| WebView or hybrid                                                                           | Apply the [web adapter](web.md) to embedded content. Keep one bridge for appearance, insets and Back. Keep native splash, startup, permission, error and update surfaces in the inventory                                                       | Inspect bundled web assets and fonts, WebView provider compatibility, focus, insets, bridge callbacks, hardware Back and native error screens on an emulator or device |
| Mixed native and embedded                                                                   | Map the same named roles to both engines. Reuse shared decisions and behavior. Keep the existing renderer for each part                                                                                                                         | Cross the renderer boundary in both directions. Compare real renders, scheme propagation and focus on return                                                           |

Do not introduce a new UI framework or change app identity, signing, SDK
floor or permissions as a shortcut. On mixed screens check that exactly one
layer consumes each inset. Keep IDs, selection and pending operations in
the existing state owner. Verify rotation, recreation, background return and
process recovery as supported by the product.

## Example of a shared Android setting

Here the parent provides a name, value and event handler. Put dimension
and styling decisions in the shared settings row. With Compose, expose
a single switch target and let the screen state drive it.

```kotlin
Row(
    Modifier
        .fillMaxWidth()
        .heightIn(min = AppTheme.sizes.touchTarget)
        .toggleable(value = enabled, role = Role.Switch, onValueChange = onChange)
        .padding(horizontal = AppTheme.spacing.panel),
    verticalAlignment = Alignment.CenterVertically
) {
    Text(label, Modifier.weight(1f), style = MaterialTheme.typography.bodyLarge)
    Switch(checked = enabled, onCheckedChange = null)
}
```

`AppTheme` stands for the target's shared roles. Set the minimum touch target
to at least 48 dp. In Views, expose one accessible named switch and one
change per tap. Check TalkBack traversal and state announcements. Keep
strings in the target localization system. Use dp for physical layout and
sp for scalable text. Check focus and scrolling with the keyboard open.

## Framework Views example without a new dependency

In the Cedar trial the activity calls `Checklist.show(this, R.string.crate_title, R.layout.pack)`.
The shared shell owns one `ScrollView`, the insets, title, polite live count
and a vertical tasks container. It inflates `pack.xml` into that container
with `attachToRoot=true`. One independent completion task looks like this.

```xml
<merge xmlns:android="http://schemas.android.com/apk/res/android">
    <CheckBox style="@style/CedarTask"
        android:id="@+id/seal"
        android:checked="true"
        android:text="@string/inspect_seal"/>
</merge>
```

`CedarTask` owns `match_parent` width, `wrap_content` height, a 56 dp
minimum height, padding, state drawables, focus and text appearance. Verify
a measured width and height of at least 48 dp. Allow the label to wrap.
The whole row is a single named checkbox. Append a sibling for a new task.
Keep the ID on rename and keep order consistent with reading order. Bind
one change listener per task. Derive the count from the current children on
initial binding and change. Verify the count again after state restoration.

Pair base resources with `values-night`. On this API 26 project the base
theme uses a dark navigation bar with light icons. Only the `values-v27`
theme override uses [windowLightNavigationBar](https://developer.android.com/reference/android/R.attr#windowLightNavigationBar).
Check [fallback resources](https://developer.android.com/guide/topics/resources/providing-resources),
lint, both cold starts and live scheme transitions. Compare the foreground
of system icons against the actual window background after each transition.

Bind the inventory to the merged manifest or real navigation graph. Verify
the template call, resource IDs, every layout variant and the style on
each child. Make a temporary local-padding override fail a negative test.
Wire the bound checks into the project's Gradle `check` task when present.
An inventory that only finds the activity file cannot prove these bindings.

## Test a real build

1. Locate project-specific Gradle tasks with the checked-in wrapper. Select
   the existing safe debug variant. Run its unit tests, lint and assembly.
   Run the matching instrumented checks on a designated test device. Record
   the actual commands and results. A successful preview compilation alone
   cannot show a working interaction.
2. Keep fake data confined to tests or an isolated debug variant. Ensure
   generated fixture assets and endpoints are absent from ordinary and release
   packages. Verify package ID and variant before installing anything on a
   dedicated emulator. Never replace the owner's installation for UI QA.
3. Exercise light, dark and system, small and expanded windows, 200% font
   scale, long strings, offline, cancellation, focus, Back and return from
   a system handoff. Inspect the active control area in dp. Check that the
   keyboard leaves the active field and footer reachable.
4. Save genuine full frames with device ID, API, density, font scale, scheme,
   fixture name and source revision in the private evidence record. Publish
   only sanitized synthetic examples. Distinguish emulator checks, TalkBack
   checks, signed artifact inspection, store availability, physical upgrade
   and receipt of a real notification.

## Device checks when no instrumentation suite exists

Use an isolated, named emulator and the target's debug APK. First verify
its application ID and variant. Check the [SDK tools](https://developer.android.com/tools/adb)
against the chosen serial. The following example uses Cedar's launcher.
Set `SERIAL` and `AVD_NAME` to the dedicated test instance and choose a
new private evidence directory. Substitute the target component.

```sh
set -eu
: "${SERIAL:?}" "${AVD_NAME:?}" "${OUT:?}"
test "$(adb -s "$SERIAL" emu avd name | tr -d '\r' | head -n 1)" = "$AVD_NAME"
mkdir -m 700 "$OUT"
adb -s "$SERIAL" shell am start -W -f 0x10200000 \
  -a android.intent.action.MAIN -c android.intent.category.LAUNCHER \
  -n example.routes.cedar/example.routes.MainActivity
adb -s "$SERIAL" exec-out uiautomator dump /dev/stdout > "$OUT/launch.txt"
adb -s "$SERIAL" exec-out screencap -p > "$OUT/launch.png"
```

Wait for the expected activity, state and stable layout before recording.
Parse through `</hierarchy>` and ignore any tool trailer. Check the actual
package, names, order, checkable and checked flags, focus, bounds, counts
and actions. Derive taps from bounds. Convert px to dp using `px × 160 / densityDpi`.
Test touch, then Tab and Space, then deliberately return to touch mode.
Test Home and launcher return, Back and launcher return, recreation, and
a fresh start separately. Only force-stop an authorized disposable test
package. Match the baseline launcher flags. Restore any changed emulator
settings even on failure. A hierarchy dump cannot establish TalkBack speech.
