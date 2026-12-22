package com.sentrybox.mobile

import org.junit.Assert.*
import org.junit.Test

class AlertRouterTest {
    private val id="11111111-1111-4111-8111-111111111111"
    private val binding="22222222-2222-4222-8222-222222222222"
    private val active=AlertBinding(binding,"owner-a",30_000)
    private val data=mapOf("alertId" to id,"installationBinding" to binding,"project" to "A","environment" to "prod","cause" to "created")
    @Test fun valid_envelope_retains_exact_alert_and_binding() {
        assertEquals(AlertEnvelope(id,"A","prod","created",binding),AlertRouter.parse(data,active,5_000))
    }
    @Test fun expires_or_mismatched_address_never_renders() {
        assertNull(AlertRouter.parse(data,active,30_000))
        assertNull(AlertRouter.parse(data,active.copy(binding="other"),5_000))
        assertNull(AlertRouter.parse(data + ("cause" to "reopened"),active,5_000))
        assertNull(AlertRouter.parse(data + ("message" to "forbidden"),active,5_000))
    }
}
