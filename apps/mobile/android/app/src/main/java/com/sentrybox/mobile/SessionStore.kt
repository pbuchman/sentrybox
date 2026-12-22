package com.sentrybox.mobile

import android.content.Context
import android.security.keystore.KeyGenParameterSpec
import android.security.keystore.KeyProperties
import android.util.Base64
import org.json.JSONObject
import java.net.URI
import java.security.KeyStore
import java.security.MessageDigest
import java.time.Instant
import javax.crypto.Cipher
import javax.crypto.KeyGenerator
import javax.crypto.SecretKey
import javax.crypto.spec.GCMParameterSpec

internal val encodedToken = Regex("[a-zA-Z0-9_-]{43}")
internal data class PendingLogin(val state: String, val verifier: String, val expiresAt: Long)
internal data class NativeSession(val token: String, val expiresAt: Long, val accountKey:String)
internal sealed interface LoginCallback {
    data class Code(val value: String) : LoginCallback
    data object Denied : LoginCallback
    data object Error : LoginCallback
}

internal fun parseLoginCallback(value: String, pending: PendingLogin?, now: Long): LoginCallback? {
    if (pending == null || pending.expiresAt <= now || value.length > 512) return null
    val uri = runCatching { URI.create(value) }.getOrNull() ?: return null
    if (uri.scheme != "com.sentrybox.mobile" || uri.rawAuthority != null ||
        uri.rawPath != "/oauth/callback" || uri.rawFragment != null) return null
    val parts = uri.rawQuery?.split('&') ?: return null
    if (parts.size != 2) return null
    val statePart = parts.singleOrNull { it.startsWith("state=") } ?: return null
    val state = statePart.substringAfter('=')
    if (!encodedToken.matches(state) || !MessageDigest.isEqual(state.toByteArray(), pending.state.toByteArray())) return null
    val result = parts.single { it != statePart }
    if (result == "error=denied") return LoginCallback.Denied
    if (result in setOf("error=expired", "error=unavailable")) return LoginCallback.Error
    return if (result.startsWith("code=") && encodedToken.matches(result.substringAfter('='))) {
        LoginCallback.Code(result.substringAfter('='))
    } else null
}

// Include the exact compiled origin in the authenticated data. An upgrade from
// an unbound build or a different host discards both token and pending login.
internal fun sessionContext(slot: String, origin: String): ByteArray =
    "$slot:$origin".toByteArray(Charsets.UTF_8)

internal class SessionStore(context: Context) {
    private val prefs = context.getSharedPreferences("sentrybox.private", Context.MODE_PRIVATE)
    private fun key(): SecretKey {
        val keys = KeyStore.getInstance("AndroidKeyStore").apply { load(null) }
        val old = keys.getKey("sentrybox.operator.v1", null) as? SecretKey
        if (old != null) return old
        return KeyGenerator.getInstance(KeyProperties.KEY_ALGORITHM_AES, "AndroidKeyStore").run {
            init(KeyGenParameterSpec.Builder("sentrybox.operator.v1", KeyProperties.PURPOSE_ENCRYPT or KeyProperties.PURPOSE_DECRYPT)
                .setBlockModes(KeyProperties.BLOCK_MODE_GCM)
                .setEncryptionPaddings(KeyProperties.ENCRYPTION_PADDING_NONE)
                .build())
            generateKey()
        }
    }

    private fun write(slot: String, value: JSONObject) {
        val cipher = Cipher.getInstance("AES/GCM/NoPadding")
        cipher.init(Cipher.ENCRYPT_MODE, key())
        cipher.updateAAD(sessionContext(slot, BuildConfig.OPERATOR_ORIGIN))
        check(cipher.iv.size == 12)
        val encrypted = cipher.iv + cipher.doFinal(value.toString().toByteArray(Charsets.UTF_8))
        check(prefs.edit().putString(slot, Base64.encodeToString(encrypted, Base64.NO_WRAP)).commit())
    }

    private fun read(slot: String): JSONObject? {
        val source = prefs.getString(slot, null) ?: return null
        return try {
            val bytes = Base64.decode(source, Base64.NO_WRAP)
            val cipher = Cipher.getInstance("AES/GCM/NoPadding")
            cipher.init(Cipher.DECRYPT_MODE, key(), GCMParameterSpec(128, bytes.copyOfRange(0, 12)))
            cipher.updateAAD(sessionContext(slot, BuildConfig.OPERATOR_ORIGIN))
            JSONObject(cipher.doFinal(bytes.copyOfRange(12, bytes.size)).toString(Charsets.UTF_8))
        } catch (_: Exception) {
            prefs.edit().remove(slot).commit()
            null
        }
    }

    fun savePending(pending: PendingLogin) = write("pending", JSONObject()
        .put("state", pending.state).put("verifier", pending.verifier).put("expiresAt", pending.expiresAt))
    fun pending() = read("pending")?.let { PendingLogin(it.getString("state"), it.getString("verifier"), it.getLong("expiresAt")) }
    fun cancelPending() { check(prefs.edit().remove("pending").commit()) }
    fun save(token: String, expiresAt: String, accountKey:String) {
        check(encodedToken.matches(token) && encodedToken.matches(accountKey))
        write("session", JSONObject().put("token", token).put("accountKey",accountKey).put("expiresAt", Instant.parse(expiresAt).toEpochMilli()))
    }
    fun session(): NativeSession? = read("session")?.let { NativeSession(it.getString("token"), it.getLong("expiresAt"),it.optString("accountKey")) }
    fun clear() { check(prefs.edit().remove("session").remove("pending").commit()) }
}
