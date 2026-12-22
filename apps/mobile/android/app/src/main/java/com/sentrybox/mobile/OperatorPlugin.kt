package com.sentrybox.mobile

import com.getcapacitor.Plugin
import com.getcapacitor.PluginCall
import com.getcapacitor.PluginMethod
import com.getcapacitor.annotation.CapacitorPlugin
import java.net.URI
import java.util.concurrent.Executors
import javax.net.ssl.HttpsURLConnection

@CapacitorPlugin(name = "SentryboxOperator")
class OperatorPlugin : Plugin() {
    private val network = Executors.newSingleThreadExecutor()

    @PluginMethod
    fun probe(call: PluginCall) {
        val origin = BuildConfig.OPERATOR_ORIGIN
        if (origin.isEmpty()) {
            call.reject("Private server origin is not configured", "NOT_CONFIGURED")
            return
        }
        network.execute {
            try {
                val connection = URI.create("$origin/login").toURL().openConnection() as HttpsURLConnection
                try {
                    connection.instanceFollowRedirects = false
                    connection.connectTimeout = 5_000
                    connection.readTimeout = 5_000
                    connection.useCaches = false
                    connection.requestMethod = "GET"
                    if (connection.responseCode in 200..299) call.resolve()
                    else call.reject("Private server unavailable", "UNREACHABLE")
                } finally {
                    connection.disconnect()
                }
            } catch (_: Exception) {
                call.reject("Private server unavailable", "UNREACHABLE")
            }
        }
    }

    override fun handleOnDestroy() {
        network.shutdownNow()
    }
}
