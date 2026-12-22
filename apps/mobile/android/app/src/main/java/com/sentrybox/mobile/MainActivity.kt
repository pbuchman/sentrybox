package com.sentrybox.mobile

import android.content.Intent
import android.os.Bundle
import android.view.WindowManager
import androidx.activity.OnBackPressedCallback
import com.getcapacitor.BridgeActivity
import java.util.concurrent.atomic.AtomicReference

class MainActivity : BridgeActivity() {
    internal var alertReceived=false
    internal val loginCallback = AtomicReference<String?>(null)

    override fun onCreate(savedInstanceState: Bundle?) {
        registerPlugin(OperatorPlugin::class.java)
        capture(intent)
        window.addFlags(WindowManager.LayoutParams.FLAG_SECURE)
        super.onCreate(savedInstanceState)
        onBackPressedDispatcher.addCallback(this, object : OnBackPressedCallback(true) {
            override fun handleOnBackPressed() {
                val operator = bridge?.getPlugin("SentryboxOperator")?.instance as? OperatorPlugin
                if (operator == null) moveTaskToBack(true) else operator.deliverBack()
            }
        })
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
