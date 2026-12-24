package com.sentrybox.mobile

import org.junit.Assert.assertEquals
import org.junit.Assert.assertNull
import org.junit.Test

class AgentRoutesTest {
    @Test fun onlyHumanQueueRoutesAreAllowed() {
        val queue = "/api/operator/agent-queue"
        val decision = "/api/issues/41/agent"
        assertEquals(queue, validApiRoute("$queue?project=A&environment=prod", "GET"))
        assertEquals(decision, validApiRoute(decision, "POST"))
        assertNull(validApiRoute(queue, "POST"))
        assertNull(validApiRoute(decision, "GET"))
        assertNull(validApiRoute(decision, "PUT"))
        assertNull(validApiRoute("$decision?project=A", "POST"))
        assertNull(validApiRoute("/api/issues/0/agent", "POST"))
        assertNull(validApiRoute("/api/issues/41%2Fagent", "POST"))
        for (action in listOf("claim", "progress", "block", "complete")) {
            assertNull(validApiRoute("$queue/1/$action", "POST"))
            assertNull(validApiRoute("$queue/1/$action", "GET"))
        }
    }

    @Test fun permitsOnlyFixedDotmailPathsAndMethods() {
        val root = "/api/operator/dotmail"
        val read = listOf(root, "$root/tasks/41")
        val write = listOf("$root/mode", "$root/test", "$root/disconnect", "$root/preview", "$root/tasks/41/send")
        for (route in read + write) {
            val method = if (route in read) "GET" else "POST"
            assertEquals(route, validApiRoute(route, method))
            for (other in listOf("GET","POST","HEAD","PUT","DELETE","PATCH") - method) {
                assertNull(validApiRoute(route, other))
            }
            for (invalid in listOf("https://untrusted.invalid$route", "//untrusted.invalid$route", "$route#fragment", "$route?x=1", "$route/")) {
                assertNull(validApiRoute(invalid, method))
            }
        }
        for (suffix in listOf("/connect","/callback","/tasks/0","/tasks/01","/tasks/%31/send","/tasks/9007199254740992/send")) {
            for (method in listOf("GET","POST")) assertNull(validApiRoute(root + suffix, method))
        }
    }
}
