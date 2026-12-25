package com.sentrybox.mobile

import org.junit.Assert.assertEquals
import org.junit.Assert.assertNull
import org.junit.Test

class DotRoutesTest {
    @Test fun allowsOnlyDirectAssignments() {
        val path = "/api/issues/41/dot"
        assertEquals(path, validApiRoute(path, "POST"))
        assertNull(validApiRoute(path, "GET"))
        assertNull(validApiRoute(path, "PUT"))
        for (invalid in listOf("$path?recipient=x", "$path?", "$path#x", "/api/issues/41%2Fdot",
                "/api/issues/0/dot", "/api/issues/01/dot", "/api/issues/9007199254740992/dot")) {
            assertNull(validApiRoute(invalid, "POST"))
        }
    }

    @Test fun rejectsLegacyRoutesAndSkillReads() {
        val queue = "/api/operator/agent-queue"
        val mail = "/api/operator/dotmail"
        for (route in listOf(queue, "$queue?project=A", "$queue/1", "$queue/1/claim", "/api/issues/41/agent",
                "$mail/mode", "$mail/test", "$mail/preview", "$mail/tasks/41", "$mail/tasks/41/send",
                "$mail/assignments/11111111-1111-4111-8111-111111111111", "$mail/connect", "$mail/callback")) {
            for (method in listOf("GET", "POST")) assertNull(route, validApiRoute(route, method))
        }
    }

    @Test fun permitsOnlyFixedDotmailPathsAndMethods() {
        val root = "/api/operator/dotmail"
        for (route in listOf(root, "$root/settings", "$root/disconnect")) {
            val method = if (route == root) "GET" else "POST"
            assertEquals(route, validApiRoute(route, method))
            for (other in listOf("GET","POST","HEAD","PUT","DELETE","PATCH") - method) {
                assertNull(validApiRoute(route, other))
            }
            for (invalid in listOf("https://untrusted.invalid$route", "//untrusted.invalid$route", "$route#fragment", "$route?x=1", "$route/")) {
                assertNull(validApiRoute(invalid, method))
            }
        }
    }
}
