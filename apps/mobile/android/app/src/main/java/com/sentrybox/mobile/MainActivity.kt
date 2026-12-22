package com.sentrybox.mobile

import android.os.Bundle
import com.getcapacitor.BridgeActivity

class MainActivity : BridgeActivity() {
    override fun onCreate(savedInstanceState: Bundle?) {
        registerPlugin(OperatorPlugin::class.java)
        super.onCreate(savedInstanceState)
    }
}
