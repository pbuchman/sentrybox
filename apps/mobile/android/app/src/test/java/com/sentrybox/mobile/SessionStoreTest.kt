package com.sentrybox.mobile

import org.junit.Assert.*
import org.junit.Test

class SessionStoreTest {
    private val pending = PendingLogin("b".repeat(43), "v".repeat(43), 15_000)
    private fun uri(state: String = pending.state, code: String = "c".repeat(43)) =
        "com.sentrybox.mobile:/oauth/callback?state=$state&code=$code"

    @Test fun anUnexpectedCallbackCannotConsumeLogin() {
        assertNull(parseLoginCallback(uri(state = "x".repeat(43)), pending, 5_000))
        assertNull(parseLoginCallback(uri().replace(":/oauth", "://foreign/oauth"), pending, 5_000))
        assertNull(parseLoginCallback(uri() + "&code=" + "d".repeat(43), pending, 5_000))
        assertNull(parseLoginCallback(uri(), pending, 15_000))
        assertEquals(LoginCallback.Code("c".repeat(43)), parseLoginCallback(uri(), pending, 5_000))
    }

    @Test fun canceledOrInterruptedLoginDoesNotCreateSession() {
        assertNull(parseLoginCallback(uri(), null, 5_000))
        assertEquals(LoginCallback.Denied, parseLoginCallback("com.sentrybox.mobile:/oauth/callback?state=${pending.state}&error=denied", pending, 5_000))
        assertNull(parseLoginCallback(uri() + "#unexpected", pending, 5_000))
    }
}
