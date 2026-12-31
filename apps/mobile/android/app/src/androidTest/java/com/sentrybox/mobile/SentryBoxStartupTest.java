package com.sentrybox.mobile;

import static org.junit.Assert.assertEquals;
import static org.junit.Assert.assertFalse;
import static org.junit.Assert.assertNotNull;
import static org.junit.Assert.assertNull;
import static org.junit.Assert.assertTrue;

import android.content.ComponentName;
import android.content.Context;
import android.content.Intent;
import android.content.res.Configuration;
import android.content.res.Resources;
import android.graphics.drawable.GradientDrawable;
import android.view.View;
import android.widget.ScrollView;
import android.widget.TextView;
import androidx.core.view.ViewCompat;
import androidx.core.view.WindowCompat;
import androidx.core.view.WindowInsetsControllerCompat;
import androidx.lifecycle.Lifecycle;
import androidx.test.core.app.ActivityScenario;
import androidx.test.ext.junit.runners.AndroidJUnit4;
import androidx.test.platform.app.InstrumentationRegistry;
import androidx.test.runner.MonitoringInstrumentation;
import androidx.test.runner.intercepting.SingleActivityFactory;
import org.junit.Test;
import org.junit.runner.RunWith;

@RunWith(AndroidJUnit4.class)
public class SentryBoxStartupTest {

    @Test
    public void webViewUnavailableShowsNativeRecovery() {
        MonitoringInstrumentation runner =
            (MonitoringInstrumentation) InstrumentationRegistry.getInstrumentation();
        runner.interceptActivityUsing(new SingleActivityFactory<MainActivity>(MainActivity.class) {
            @Override
            protected MainActivity create(Intent intent) {
                return new MainActivity() {
                    @Override
                    protected void load() {
                        // Leave the bridge unavailable without changing the installed WebView.
                    }
                };
            }
        });
        try (ActivityScenario<MainActivity> scenario = ActivityScenario.launch(MainActivity.class)) {
            scenario.onActivity(activity -> {
                assertNull(activity.getBridge());
                ScrollView scroll = activity.findViewById(R.id.webview_recovery);
                TextView title = activity.findViewById(R.id.webview_title);
                TextView message = activity.findViewById(R.id.webview_message);
                Resources resources = activity.getResources();
                assertTrue(scroll.isFillViewport());
                assertTrue(ViewCompat.isAccessibilityHeading(title));
                assertEquals(activity.getString(R.string.update_webview_title), title.getText().toString());
                assertEquals(activity.getColor(R.color.sb_on_primary_container), title.getCurrentTextColor());
                assertEquals(activity.getColor(R.color.sb_primary_container),
                    ((GradientDrawable) title.getBackground()).getColor().getDefaultColor());
                assertEquals(resources.getDimension(R.dimen.sb_title_size), title.getTextSize(), 1f);
                assertTrue(title.getTypeface().isBold());
                assertEquals(activity.getString(R.string.update_webview), message.getText().toString());
                assertEquals(activity.getColor(R.color.sb_on_surface), message.getCurrentTextColor());
                assertEquals(activity.getColor(R.color.sb_panel),
                    ((GradientDrawable) message.getBackground()).getColor().getDefaultColor());
                assertEquals(resources.getDimensionPixelSize(R.dimen.sb_screen_padding),
                    scroll.getChildAt(0).getPaddingStart());
                assertEquals(resources.getDimensionPixelSize(R.dimen.sb_card_padding), message.getPaddingStart());
                assertEquals(resources.getDimension(R.dimen.sb_body_size), message.getTextSize(), 1f);
                assertEquals(resources.getDimensionPixelSize(R.dimen.sb_body_line_height), message.getLineHeight(), 1);
                // Force a short viewport without changing system settings or the installed engine.
                int width = View.MeasureSpec.makeMeasureSpec(resources.getDisplayMetrics().widthPixels,
                    View.MeasureSpec.EXACTLY);
                int height = View.MeasureSpec.makeMeasureSpec(message.getLineHeight() + scroll.getPaddingTop()
                    + scroll.getPaddingBottom(), View.MeasureSpec.EXACTLY);
                scroll.measure(width, height);
                scroll.layout(0, 0, scroll.getMeasuredWidth(), scroll.getMeasuredHeight());
                assertTrue(scroll.canScrollVertically(1));
                scroll.scrollTo(0, scroll.getChildAt(0).getHeight());
                assertFalse(scroll.canScrollVertically(1));
                assertTrue(message.getBottom() - scroll.getScrollY() <= scroll.getHeight()
                    - scroll.getPaddingTop() - scroll.getPaddingBottom());
            });
        } finally {
            runner.useDefaultInterceptingActivityFactory();
        }
    }

    @Test
    public void systemBarIconsFollowNightModeWithoutRestarting() {
        try (ActivityScenario<MainActivity> scenario = ActivityScenario.launch(MainActivity.class)) {
            scenario.onActivity(activity -> {
                WindowInsetsControllerCompat bars = WindowCompat.getInsetsController(
                    activity.getWindow(), activity.getWindow().getDecorView()
                );
                Configuration config = new Configuration(activity.getResources().getConfiguration());
                config.uiMode = Configuration.UI_MODE_TYPE_NORMAL | Configuration.UI_MODE_NIGHT_YES;
                activity.onConfigurationChanged(config);
                assertFalse(bars.isAppearanceLightStatusBars());
                assertFalse(bars.isAppearanceLightNavigationBars());

                config.uiMode = Configuration.UI_MODE_TYPE_NORMAL | Configuration.UI_MODE_NIGHT_NO;
                activity.onConfigurationChanged(config);
                assertTrue(bars.isAppearanceLightStatusBars());
                assertTrue(bars.isAppearanceLightNavigationBars());
            });
        }
    }

    @Test
    public void launcherStartsSentryBoxMainActivity() {
        String packageName = "com.sentrybox.mobile";
        Context appContext = InstrumentationRegistry.getInstrumentation().getTargetContext();
        assertEquals(packageName, appContext.getPackageName());

        Intent launcher = appContext.getPackageManager().getLaunchIntentForPackage(packageName);
        assertNotNull("SentryBox must have a launcher entry", launcher);
        assertEquals(Intent.ACTION_MAIN, launcher.getAction());
        assertTrue(launcher.hasCategory(Intent.CATEGORY_LAUNCHER));
        ComponentName expected = new ComponentName(packageName, MainActivity.class.getName());
        assertEquals(expected, launcher.getComponent());

        try (ActivityScenario<MainActivity> scenario = ActivityScenario.launch(launcher)) {
            assertEquals(Lifecycle.State.RESUMED, scenario.getState());
            scenario.onActivity(activity -> {
                assertEquals(expected, activity.getComponentName());
                assertEquals(packageName, activity.getPackageName());
                assertFalse(activity.isFinishing());
            });
        }
    }
}
