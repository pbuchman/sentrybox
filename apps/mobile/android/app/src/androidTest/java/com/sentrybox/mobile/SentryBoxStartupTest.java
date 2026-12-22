package com.sentrybox.mobile;

import static org.junit.Assert.assertEquals;
import static org.junit.Assert.assertFalse;
import static org.junit.Assert.assertNotNull;
import static org.junit.Assert.assertTrue;

import android.content.ComponentName;
import android.content.Context;
import android.content.Intent;
import androidx.lifecycle.Lifecycle;
import androidx.test.core.app.ActivityScenario;
import androidx.test.ext.junit.runners.AndroidJUnit4;
import androidx.test.platform.app.InstrumentationRegistry;
import org.junit.Test;
import org.junit.runner.RunWith;

@RunWith(AndroidJUnit4.class)
public class SentryBoxStartupTest {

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
