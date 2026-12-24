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
}
