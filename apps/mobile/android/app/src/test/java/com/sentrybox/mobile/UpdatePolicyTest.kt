package com.sentrybox.mobile

import java.io.ByteArrayInputStream
import java.io.ByteArrayOutputStream
import org.junit.Assert.*
import org.junit.Test

class UpdatePolicyTest {
    private val current=ApkIdentity("com.sentrybox.mobile","0.1.0",1,26,setOf("sampleA"))
    private val origin="https://fixture.operator.ts.net:8443"
    private val next=current.copy(version="0.1.1",versionCode=2)
    private val offer=UpdateCandidate("0.1.1",2,3,"ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad", "$origin/api/mobile/preview/assets/SentryBox-0.1.1-android.apk")
    @Test fun accept_only_newer_compatible_signed_apk() {
        assertTrue(UpdatePolicy.accepts(next,current,offer,36,origin))
        assertFalse(UpdatePolicy.accepts(next.copy(signers=setOf("sampleB")),current,offer,36,origin))
        assertFalse(UpdatePolicy.accepts(next.copy(packageName="other"),current,offer,36,origin))
        assertFalse(UpdatePolicy.accepts(next.copy(minSdk=37),current,offer,36,origin))
        assertFalse(UpdatePolicy.accepts(current,current,offer,36,origin))
        assertFalse(UpdatePolicy.accepts(next,current.copy(versionCode=3),offer,36,origin))
        assertFalse(UpdatePolicy.accepts(next.copy(signers=emptySet()),current,offer,36,origin))
    }
    @Test fun rejects_wrong_size_hash_or_interrupted_transfer() {
        val output=ByteArrayOutputStream()
        UpdatePolicy.copyVerified(ByteArrayInputStream("abc".toByteArray()),output,offer,origin,{false},{})
        assertArrayEquals("abc".toByteArray(),output.toByteArray())
        for (bad in listOf("ab","abd","abcd")) assertThrows(IllegalArgumentException::class.java) {
            UpdatePolicy.copyVerified(ByteArrayInputStream(bad.toByteArray()),ByteArrayOutputStream(),offer,origin,{false},{})
        }
        assertThrows(IllegalArgumentException::class.java) {
            UpdatePolicy.copyVerified(ByteArrayInputStream("abc".toByteArray()),ByteArrayOutputStream(),offer,origin,{true},{})
        }
    }
    @Test fun cancellation_is_not_lost_before_the_download_worker_starts() {
        val stop=UpdateCancellation()
        val queued=stop.ticket()
        stop.cancel()
        val replacement=stop.ticket()
        assertTrue(stop.canceled(queued))
        assertFalse(stop.canceled(replacement))
        stop.cancel()
        assertTrue(stop.canceled(replacement))
    }
    @Test fun switching_to_the_public_origin_requires_a_matching_catalog_asset() {
        val external = "https://sentrybox.intexuraos.cloud"
        val updated = offer.copy(url = offer.url.replace(origin, external))
        assertTrue(UpdatePolicy.accepts(next, current, updated, 36, external))
        assertFalse(UpdatePolicy.validRelease(offer, external))
        assertFalse(UpdatePolicy.validRelease(updated, origin))
    }
    @Test fun rejects_all_but_the_same_operator_origin_and_exact_candidate_path() {
        assertTrue(UpdatePolicy.validRelease(offer,origin))
        for(url in listOf(
            "https://github.com/pbuchman/sentrybox/releases/download/v0.1.1/SentryBox-0.1.1-android.apk",
            "https://fixture.operator.ts.net/api/mobile/preview/assets/SentryBox-0.1.1-android.apk",
            "$origin/api/mobile/preview/assets/SentryBox-0.1.1-android.apk?external=1",
            "$origin/api/mobile/preview/assets/SentryBox-0.1.2-android.apk",
            "$origin/api/mobile/preview/assets/%53entryBox-0.1.1-android.apk",
        )) assertFalse(UpdatePolicy.validRelease(offer.copy(url=url),origin))
    }
}
