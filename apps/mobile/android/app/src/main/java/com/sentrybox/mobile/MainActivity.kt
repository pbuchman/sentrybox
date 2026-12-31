package com.sentrybox.mobile

import android.content.Intent
import android.content.res.Configuration
import android.os.Bundle
import android.webkit.WebView
import android.widget.ScrollView
import android.widget.TextView
import androidx.activity.OnBackPressedCallback
import androidx.activity.enableEdgeToEdge
import androidx.core.view.ViewCompat
import androidx.core.view.WindowCompat
import androidx.core.view.WindowInsetsCompat
import androidx.core.widget.TextViewCompat
import com.getcapacitor.BridgeActivity
import java.util.concurrent.atomic.AtomicReference

open class MainActivity : BridgeActivity() {
    internal var alertReceived=false
    internal val loginCallback = AtomicReference<String?>(null)

    override fun load() {
        // Vite targets Chromium 111. Do not start the bridge on an incompatible engine.
        val version = WebView.getCurrentWebViewPackage()?.versionName
            ?.substringBefore('.')?.toIntOrNull() ?: return
        if (version >= 111) super.load()
    }

    override fun onCreate(savedInstanceState: Bundle?) {
        registerPlugin(OperatorPlugin::class.java)
        capture(intent)
        super.onCreate(savedInstanceState)
        if (bridge == null) {
            enableEdgeToEdge()
            showWebViewUpdate()
            return
        }
        onBackPressedDispatcher.addCallback(this, object : OnBackPressedCallback(true) {
            override fun handleOnBackPressed() {
                val operator = bridge?.getPlugin("SentryboxOperator")?.instance as? OperatorPlugin
                if (operator == null) moveTaskToBack(true) else operator.deliverBack()
            }
        })
    }

    private fun showWebViewUpdate() {
        window.setBackgroundDrawableResource(R.color.sb_canvas)
        setContentView(R.layout.update_webview)
        ViewCompat.setAccessibilityHeading(findViewById(R.id.webview_title), true)
        // Resolve the line height after inflation so it uses the final scaled text metrics.
        val message = findViewById<TextView>(R.id.webview_message)
        TextViewCompat.setLineHeight(message, resources.getDimensionPixelSize(R.dimen.sb_body_line_height))
        val scroll = findViewById<ScrollView>(R.id.webview_recovery)
        ViewCompat.setOnApplyWindowInsetsListener(scroll) { view, insets ->
            val safe = insets.getInsets(
                WindowInsetsCompat.Type.systemBars() or WindowInsetsCompat.Type.displayCutout()
            )
            view.setPadding(safe.left, safe.top, safe.right, safe.bottom)
            insets
        }
        // A live theme change replaces the content after the window received its insets.
        ViewCompat.requestApplyInsets(scroll)
    }

    override fun onConfigurationChanged(newConfig: Configuration) {
        super.onConfigurationChanged(newConfig)
        if (bridge == null) showWebViewUpdate()
        // Capacitor reapplies the icon style resolved at launch on every configuration change.
        // Both bars use the Android window background, independent of the WebView theme.
        val light = (newConfig.uiMode and Configuration.UI_MODE_NIGHT_MASK) !=
            Configuration.UI_MODE_NIGHT_YES
        WindowCompat.getInsetsController(window, window.decorView).apply {
            isAppearanceLightStatusBars = light
            isAppearanceLightNavigationBars = light
        }
    }

    override fun onNewIntent(intent: Intent) {
        capture(intent)
        super.onNewIntent(intent)
    }

    private fun capture(intent: Intent?) {
        if(intent?.action==ALERT_ACTION && intent.data?.scheme=="sentrybox-alert") {
            val parts=intent.data?.pathSegments
            if(parts?.size==2)AlertStore(this).acceptTap(parts[0],parts[1])
            alertReceived=true
            intent.data=null
        }
        if (intent?.action == Intent.ACTION_VIEW && intent.data?.scheme == "com.sentrybox.mobile") {
            loginCallback.set(intent.dataString)
            intent.data = null
        }
    }
}
