package com.sentrybox.mobile

import android.Manifest
import android.app.NotificationManager
import android.os.Build
import android.provider.Settings
import com.getcapacitor.PermissionState
import com.getcapacitor.annotation.Permission
import com.getcapacitor.annotation.PermissionCallback
import android.content.Intent
import android.net.Uri
import android.util.Base64
import com.getcapacitor.JSObject
import com.getcapacitor.Plugin
import com.getcapacitor.PluginCall
import com.getcapacitor.PluginMethod
import com.getcapacitor.annotation.CapacitorPlugin
import org.json.JSONObject
import java.io.ByteArrayOutputStream
import java.net.URI
import java.nio.charset.StandardCharsets
import java.security.MessageDigest
import java.security.SecureRandom
import java.util.concurrent.Executors
import java.util.concurrent.RejectedExecutionException
import java.util.concurrent.atomic.AtomicLong
import javax.net.ssl.HttpsURLConnection

private const val MAX_REPLY_BYTES = 16 * 1024 * 1024
private const val MAX_REQUEST_BYTES = 128 * 1024
private const val LOGIN_TTL_MS = 600_000L

@CapacitorPlugin(name = "SentryboxOperator",permissions=[Permission(alias="notifications",strings=[Manifest.permission.POST_NOTIFICATIONS])])
class OperatorPlugin : Plugin() {
    private val network = Executors.newSingleThreadExecutor()
    private val updateNetwork=Executors.newSingleThreadExecutor()
    private lateinit var updates:UpdateManager
    private val lifecycle = AtomicLong(0)
    @Volatile private var foreground = false
    @Volatile private var verified: Pair<Long, String>? = null
    private lateinit var sessions: SessionStore
    private val origin: String get() = BuildConfig.OPERATOR_ORIGIN

    override fun load() { sessions = SessionStore(context);updates=UpdateManager(context.applicationContext,::liveSession) }

    private data class Reply(val status: Int, val body: String?, val headers: JSObject)
    private class BridgeError(val reason: String) : Exception()

    internal fun deliverBack() { notifyListeners("back", JSObject()) }

    @PluginMethod
    fun exitToBackground(call: PluginCall) {
        activity.runOnUiThread { activity.moveTaskToBack(true); call.resolve() }
    }

    @PluginMethod
    fun openDotmailSettings(call: PluginCall) {
        // OAuth runs only in the public web console. No URL or token comes from the WebView.
        val epoch = lifecycle.get()
        activity.runOnUiThread {
            if (!foreground || lifecycle.get() != epoch || verified?.first != epoch || origin.isEmpty()) {
                call.reject("Session no longer available", "SUSPENDED")
                return@runOnUiThread
            }
            try {
                val uri = Uri.Builder().scheme("https").authority("sentrybox.intexuraos.cloud")
                    .path("/").appendQueryParameter("settings", "dot").build()
                activity.startActivity(Intent(Intent.ACTION_VIEW, uri).addCategory(Intent.CATEGORY_BROWSABLE))
                call.resolve()
            } catch (_: Exception) { call.reject("Could not open the console", "UNREACHABLE") }
        }
    }

    @PluginMethod
    fun openWeb(call: PluginCall) {
        val project = call.getString("project") ?: ""
        val issueId = call.getInt("issueId")?.toLong() ?: call.getLong("issueId") ?: 0L
        val eventId = call.getString("eventId")
        if (origin.isEmpty() || !Regex("[a-zA-Z0-9._-]{1,128}").matches(project) || issueId !in 1..9007199254740991L ||
            (eventId != null && (eventId.isBlank() || eventId.length > 1024 || eventId.any { Character.isISOControl(it) }))) {
            call.reject("Cannot form the private console link", "INVALID_REQUEST")
            return
        }
        val uri = Uri.parse("$origin/").buildUpon().appendQueryParameter("project",project).appendQueryParameter("issue",issueId.toString())
        eventId?.let { uri.appendQueryParameter("event",it) }
        activity.runOnUiThread {
            try {
                activity.startActivity(Intent(Intent.ACTION_VIEW,uri.build()).addCategory(Intent.CATEGORY_BROWSABLE)); call.resolve()
            } catch (_:Exception) { call.reject("Could not open the console", "UNREACHABLE") }
        }
    }

    @PluginMethod
    fun pushStatus(call:PluginCall)=work(call) {
        val store=AlertStore(context)
        val state=liveSession()
        call.resolve(JSObject().put("configured",BuildConfig.PUSH_ENABLED).put("supported",PushRegistration.supported(context))
            .put("allowed",BuildConfig.PUSH_ENABLED && PushRegistration.allowed(context))
            .put("optedIn",state!=null && store.optedIn(state.accountKey))
            .put("registered",state!=null && store.binding(state)!=null))
    }

    @PluginMethod
    fun configurePush(call:PluginCall)=work(call) {
        val session=liveSession() ?: throw BridgeError("SIGN_IN_FAILED")
        val enabled=call.getBoolean("enabled",false)==true
        if(enabled && !PushRegistration.supported(context))throw BridgeError("PUSH_UNAVAILABLE")
        AlertStore(context).optIn(session.accountKey,enabled)
        if(enabled && Build.VERSION.SDK_INT>=33 && getPermissionState("notifications")!=PermissionState.GRANTED) {
            activity.runOnUiThread { requestPermissionForAlias("notifications",call,"pushPermission") }
        } else PushRegistration.sync(context){ registered -> call.resolve(JSObject().put("registered",registered)) }
    }

    @PermissionCallback
    fun pushPermission(call:PluginCall) { PushRegistration.sync(context){ registered -> call.resolve(JSObject().put("registered",registered)) } }

    @PluginMethod
    fun notificationSettings(call:PluginCall) {
        activity.runOnUiThread {
            try {
                activity.startActivity(Intent(Settings.ACTION_APP_NOTIFICATION_SETTINGS).putExtra(Settings.EXTRA_APP_PACKAGE,context.packageName));call.resolve()
            } catch (_:Exception) {call.reject("Cannot open notification settings","UNREACHABLE")}
        }
    }

    @PluginMethod
    fun pendingAlert(call:PluginCall)=work(call) {
        val state=liveSession()
        val alert=if(state!=null && verified?.first==lifecycle.get()) AlertStore(context).pending(state.accountKey) else null
        call.resolve(JSObject().put("id",alert?.id ?: JSONObject.NULL))
    }

    @PluginMethod
    fun finishAlert(call:PluginCall)=work(call) {
        val state=liveSession()
        val id=call.getString("id")
        if(state!=null && id!=null)AlertStore(context).finish(state.accountKey,id)
        call.resolve()
    }

    @PluginMethod
    fun checkUpdate(call:PluginCall)=updateWork(call) {call.resolve(updates.checkForUpdates(call.getBoolean("manual",false)==true))}

    @PluginMethod
    fun downloadUpdate(call:PluginCall) {
        val ticket=updates.downloadTicket()
        updateWork(call) {
            updates.download(ticket) {transferred,total->notifyListeners("updateProgress",JSObject().put("transferred",transferred).put("total",total))}
            call.resolve()
        }
    }

    @PluginMethod
    fun cancelUpdate(call:PluginCall) {updates.cancel();call.resolve()}

    @PluginMethod
    fun installUpdate(call:PluginCall)=updateWork(call) {
        val epoch=lifecycle.get()
        if (!foreground)throw BridgeError("SUSPENDED")
        val active = liveSession() ?: throw BridgeError("SIGN_IN_FAILED")
        val file=updates.verifiedApk()
        activity.runOnUiThread {
            if (!foreground || lifecycle.get()!=epoch || verified?.first != epoch || liveSession()?.token != active.token) {call.reject("Open SentryBox and retry installation","SUSPENDED");return@runOnUiThread}
            try {call.resolve(JSObject().put("permissionNeeded",!InstallationSession.request(activity,file)))}
            catch(_:Exception){call.reject("Could not open Android installer","UPDATE_UNAVAILABLE")}
        }
    }

    private fun updateWork(call:PluginCall,block:()->Unit) {
        try {
            updateNetwork.execute {try {block()} catch(_:Exception){call.reject("Update could not be verified or was canceled","UPDATE_UNAVAILABLE")}}
        } catch (_:RejectedExecutionException) {call.reject("Update unavailable","SUSPENDED")}
    }

    // A public HTML landing page may succeed even while the mobile API is offline.
    // Expect the session endpoint's explicit anonymous response, never a redirect.
    private fun checkMobileService() {
        val result = exchange("/auth/mobile/session", "GET", limit = 8192)
        val code = if (result.status == 401) runCatching {
            JSONObject(result.body.orEmpty()).optJSONObject("error")?.optString("code")
        }.getOrNull() else null
        if (!isAnonymousSessionReply(result.status, code)) throw BridgeError(serviceFailure(result.status))
    }

    @PluginMethod
    fun probe(call: PluginCall) = work(call) {
        checkMobileService()
        call.resolve()
    }

    @PluginMethod
    fun signIn(call: PluginCall) = work(call) {
        if (origin.isEmpty()) throw BridgeError("NOT_CONFIGURED")
        if (sessions.session() != null) throw BridgeError("SIGN_OUT_FIRST")
        val pending = PendingLogin(generate(), generate(), System.currentTimeMillis() + LOGIN_TTL_MS)
        sessions.savePending(pending)
        val challenge = encode(MessageDigest.getInstance("SHA-256").digest(pending.verifier.toByteArray(StandardCharsets.US_ASCII)))
        val url = Uri.parse("$origin/auth/mobile/start").buildUpon()
            .appendQueryParameter("challenge", challenge).appendQueryParameter("state", pending.state).build()
        activity.runOnUiThread {
            try {
                activity.startActivity(Intent(Intent.ACTION_VIEW, url).addCategory(Intent.CATEGORY_BROWSABLE))
                call.resolve()
            } catch (_: Exception) {
                work(call) { sessions.cancelPending(); call.reject("Cannot start sign-in", "UNREACHABLE") }
            }
        }
    }

    @PluginMethod
    fun cancelLogin(call: PluginCall) = work(call) {
        sessions.cancelPending()
        (activity as MainActivity).loginCallback.set(null)
        call.resolve()
    }

    @PluginMethod
    fun getSession(call: PluginCall) = work(call) {
        if (!foreground) throw BridgeError("SUSPENDED")
        val epoch = lifecycle.get()
        verified = null
        val pending = sessions.pending()?.takeIf { it.expiresAt > System.currentTimeMillis() }
        val callbackUri = (activity as MainActivity).loginCallback.getAndSet(null)
        val callback = callbackUri?.let { parseLoginCallback(it, pending, System.currentTimeMillis()) }
        if (callback != null) {
            sessions.cancelPending()
            if (callback == LoginCallback.Denied) throw BridgeError("ACCESS_DENIED")
            if (callback !is LoginCallback.Code) throw BridgeError("SIGN_IN_FAILED")
            val result = exchange("/auth/mobile/exchange", "POST", body = JSONObject()
                .put("code", callback.value).put("verifier", pending!!.verifier).toString())
            if (result.status != 200) throw BridgeError(if (result.status == 401) "SIGN_IN_FAILED" else serviceFailure(result.status))
            val response = JSONObject(result.body!!)
            val profile = response.getJSONObject("profile")
            sessions.save(response.getString("token"), profile.getString("expiresAt"),profile.getString("accountKey"))
        }
        val session = liveSession()
        if (session == null) {
            checkMobileService()
            call.resolve(JSObject().put("profile", JSONObject.NULL).put("pending", pending != null && callback == null))
            return@work
        }
        val result = exchange("/auth/mobile/session", "GET", session.token)
        if (result.status == 401) {
            clearSession()
            call.resolve(JSObject().put("profile", JSONObject.NULL).put("pending", false))
            return@work
        }
        if (result.status != 200) throw BridgeError(serviceFailure(result.status))
        val profile = JSONObject(result.body!!)
        sessions.save(session.token, profile.getString("expiresAt"),profile.getString("accountKey"))
        if (!foreground || lifecycle.get() != epoch) throw BridgeError("SUSPENDED")
        val view = generate()
        verified = epoch to view
        AlertStore(context).pending(profile.getString("accountKey"))
        PushRegistration.sync(context)
        // Settings describes the installed APK, independent of any available update.
        profile.put("instanceHost", URI.create(origin).host)
            .put("versionName", BuildConfig.VERSION_NAME)
            .put("versionCode", BuildConfig.VERSION_CODE)
        call.resolve(JSObject().put("profile", profile).put("pending", false).put("view", view))
    }

    @PluginMethod
    fun request(call: PluginCall) = work(call) {
        val method = call.getString("method") ?: ""
        val path = call.getString("path") ?: ""
        val route = validApiRoute(path, method) ?: throw BridgeError("INVALID_REQUEST")
        val epoch = lifecycle.get()
        val session = liveSession()
        if (session == null || verified != (epoch to call.getString("view"))) {
            respond(call, Reply(401, null, JSObject()))
            return@work
        }
        val headers = call.getObject("headers")
        val match = headers?.optString("if-match")?.takeIf { it.isNotEmpty() }
        val body = call.getString("body")
        if (method == "GET" && body != null) throw BridgeError("INVALID_REQUEST")
        if (route in mailCommands && body == null) throw BridgeError("INVALID_REQUEST")
        if (route.endsWith("/dot") && (body == null || match == null)) throw BridgeError("INVALID_REQUEST")
        val result = exchange(path, method, session.token, body, match)
        if (result.status == 401) clearSession()
        if (route == "/auth/mobile/activity" && result.status == 204) refreshExpiry(session)
        if (!foreground || lifecycle.get() != epoch) throw BridgeError("SUSPENDED")
        respond(call, result)
    }

    @PluginMethod
    fun signOut(call: PluginCall) = work(call) {
        val session = liveSession()
        val all = call.getBoolean("all", false) == true
        verified = null
        sessions.cancelPending()
        if (session == null) { clearSession(); call.resolve(); return@work }
        val route = if (all) "logout-all" else "logout"
        try {
            val result = exchange("/auth/mobile/$route", "POST", session.token, "{}")
            if (result.status != 204 && result.status != 401) throw BridgeError("LOGOUT_UNCONFIRMED")
        } catch (_: Exception) {
            throw BridgeError("LOGOUT_UNCONFIRMED")
        } finally {
            clearSession()
        }
        call.resolve()
    }

    private fun liveSession(): NativeSession? {
        val state = sessions.session() ?: return null
        if (state.expiresAt > System.currentTimeMillis()) return state
        clearSession()
        return null
    }

    private fun refreshExpiry(session: NativeSession) {
        try {
            val checked = exchange("/auth/mobile/session", "GET", session.token)
            if (checked.status == 401) clearSession()
            if (checked.status == 200) sessions.save(session.token, JSONObject(checked.body!!).getString("expiresAt"),session.accountKey)
        } catch (_: Exception) { /* Keep the last confirmed expiry. */ }
    }

    private fun clearSession() {
        updates.cancel()
        verified = null
        sessions.clear()
        AlertStore(context).deactivate()
        context.getSystemService(NotificationManager::class.java)?.cancelAll()
    }

    private fun respond(call: PluginCall, result: Reply) {
        call.resolve(JSObject().put("status", result.status).put("body", result.body ?: JSONObject.NULL).put("headers", result.headers))
    }

    private fun exchange(path: String, method: String, token: String? = null, body: String? = null,
                         match: String? = null, limit: Int = MAX_REPLY_BYTES): Reply {
        if (origin.isEmpty()) throw BridgeError("NOT_CONFIGURED")
        if (body != null && body.toByteArray(Charsets.UTF_8).size > MAX_REQUEST_BYTES) throw BridgeError("INVALID_REQUEST")
        val connection = URI.create(origin + path).toURL().openConnection() as HttpsURLConnection
        try {
            connection.instanceFollowRedirects = false
            connection.connectTimeout = 5_000
            connection.readTimeout = if (path.endsWith("/dot")) 20_000 else 6_000
            connection.useCaches = false
            connection.requestMethod = method
            connection.setRequestProperty("Accept", "application/json")
            token?.let { connection.setRequestProperty("Authorization", "SentryBox-Mobile $it") }
            match?.let {
                if (!Regex("\"[a-zA-Z0-9_-]{43}\"").matches(it)) throw BridgeError("INVALID_REQUEST")
                connection.setRequestProperty("If-Match", it)
            }
            if (body != null) {
                connection.setRequestProperty("Content-Type", "application/json")
                connection.doOutput = true
                connection.outputStream.use { it.write(body.toByteArray(Charsets.UTF_8)) }
            }
            val status = connection.responseCode
            if (status in 300..399) throw BridgeError("REDIRECT")
            val responseHeaders = JSObject()
            for (name in listOf("content-type", "etag", "retry-after")) {
                connection.getHeaderField(name)?.let { responseHeaders.put(name, it) }
            }
            val payload = if (limit == 0 || status == 204 || status == 205) null else {
                val stream = if (status >= 400) connection.errorStream else connection.inputStream
                stream?.use {
                    val buffer = ByteArray(8192)
                    val result = ByteArrayOutputStream()
                    while (true) {
                        val count = it.read(buffer)
                        if (count < 0) break
                        if (result.size() + count > limit) throw BridgeError("RESPONSE_TOO_LARGE")
                        result.write(buffer,0,count)
                    }
                    result.toString("UTF-8")
                }
            }
            return Reply(status, payload, responseHeaders)
        } finally { connection.disconnect() }
    }

    private fun work(call: PluginCall, block: () -> Unit) {
        try {
            network.execute {
                try { block() }
                catch (error: BridgeError) { call.reject("SentryBox request unsuccessful", error.reason) }
                catch (error: Exception) { call.reject("SentryBox request unavailable", transportFailure(error)) }
            }
        } catch (_: RejectedExecutionException) { call.reject("SentryBox closed", "SUSPENDED") }
    }

    override fun handleOnPause() {
        foreground = false
        lifecycle.incrementAndGet()
        verified = null
        notifyListeners("suspended", JSObject())
    }
    override fun handleOnResume() {
        foreground = true
        notifyListeners("resumed", JSObject())
    }
    override fun handleOnNewIntent(intent: Intent) {
        val screen=activity as MainActivity
        if (foreground && (screen.loginCallback.get()!=null || screen.alertReceived)) {
            screen.alertReceived=false
            notifyListeners("resumed", JSObject())
        }
    }
    override fun handleOnDestroy() { network.shutdownNow(); updates.cancel(); updateNetwork.shutdownNow() }

    companion object {
        private val random = SecureRandom()
        private fun generate() = encode(ByteArray(32).also { random.nextBytes(it) })
        private fun encode(bytes: ByteArray): String = Base64.encodeToString(bytes, Base64.URL_SAFE or Base64.NO_WRAP or Base64.NO_PADDING)
    }
}

private const val DOTMAIL = "/api/operator/dotmail"
private val assignment = Regex("/api/issues/([1-9][0-9]*)/dot")
private val mailCommands = setOf("$DOTMAIL/settings", "$DOTMAIL/disconnect")
private val readRoutes = setOf("/auth/library", "/api/mobile/subscriptions", "/api/projects", "/api/operator/issues", "/api/operator/dashboard", "/api/operator/project-counts", "/api/facets", "/api/system/status")
private val readRoute = Regex("/api/(?:mobile/alerts/[0-9a-fA-F-]{36}|issues/[1-9][0-9]*(?:/events(?:/by-id)?)?|events/[1-9][0-9]*|operator/(?:projects/[1-9][0-9]*/ingest-state|issues/[1-9][0-9]*/history))")
private val writeRoute = Regex("/api/issues/[1-9][0-9]*/(?:resolve|reopen)")
internal fun validApiRoute(path: String, method: String): String? {
    if (!path.startsWith('/') || path.startsWith("//") || path.length > 8192) return null
    val uri = runCatching { URI.create(path) }.getOrNull() ?: return null
    if (uri.rawAuthority != null || uri.rawFragment != null || uri.isAbsolute) return null
    val route = uri.rawPath
    if (route.startsWith(DOTMAIL)) {
        if (uri.rawQuery != null) return null
        return route.takeIf { route == DOTMAIL && method == "GET" || route in mailCommands && method == "POST" }
    }
    if (route.endsWith("/dot")) {
        if (method != "POST" || uri.rawQuery != null) return null
        val id = assignment.matchEntire(route)?.groupValues?.get(1)?.toLongOrNull() ?: return null
        return route.takeIf { id <= 9007199254740991L }
    }
    return when {
        method == "GET" && (route in readRoutes || readRoute.matches(route)) -> route
        method == "PUT" && route in setOf("/auth/library","/api/mobile/subscriptions") && uri.rawQuery == null -> route
        method == "POST" && (route == "/auth/mobile/activity" || writeRoute.matches(route)) && uri.rawQuery == null -> route
        else -> null
    }
}
