package com.sentrybox.mobile

import java.net.SocketTimeoutException
import java.net.UnknownHostException
import javax.net.ssl.SSLHandshakeException
import org.junit.Assert.*
import org.junit.Test

class ServiceStatusTest {
    @Test fun probeRequiresTheMobileSessionContract() {
        assertTrue(isAnonymousSessionReply(401, "unauthorized"))
        assertFalse(isAnonymousSessionReply(401, null))
        assertFalse(isAnonymousSessionReply(401, "unexpected"))
        assertFalse(isAnonymousSessionReply(200, "unauthorized"))
        assertEquals("SERVER_ERROR", serviceFailure(403))
        assertEquals("SERVER_ERROR", serviceFailure(503))
    }

    @Test fun failuresNeverExposeExceptionText() {
        assertEquals("TLS_ERROR", transportFailure(SSLHandshakeException("sensitive")))
        assertEquals("DNS_ERROR", transportFailure(UnknownHostException("sensitive")))
        assertEquals("TIMEOUT", transportFailure(SocketTimeoutException("sensitive")))
        assertEquals("UNREACHABLE", transportFailure(Exception("sensitive")))
    }

    @Test fun upgradingToAnotherOriginInvalidatesStoredCredentialsAndPendingLogins() {
        val current = "https://sentrybox.intexuraos.cloud"
        for (slot in listOf("session", "pending")) {
            val bound = sessionContext(slot, current)
            assertFalse(bound.contentEquals(slot.toByteArray()))
            assertFalse(bound.contentEquals(sessionContext(slot, "https://example.ts.net")))
            assertArrayEquals(bound, sessionContext(slot, current))
        }
    }
}
