package com.sentrybox.mobile

import java.io.ByteArrayInputStream
import java.io.ByteArrayOutputStream
import org.junit.Assert.*
import org.junit.Test

class UpdatePolicyTest {
    private val current=ApkIdentity("com.sentrybox.mobile","0.1.0",1,26,setOf("sampleA"))
    private val next=current.copy(version="0.1.1",versionCode=2)
    private val offer=UpdateCandidate("0.1.1",2,3,"ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad", "https://github.com/pbuchman/sentrybox/releases/download/v0.1.1/SentryBox-0.1.1-android.apk")
    @Test fun accept_only_newer_compatible_signed_apk() {
        assertTrue(UpdatePolicy.accepts(next,current,offer,36))
        assertFalse(UpdatePolicy.accepts(next.copy(signers=setOf("sampleB")),current,offer,36))
        assertFalse(UpdatePolicy.accepts(next.copy(packageName="other"),current,offer,36))
        assertFalse(UpdatePolicy.accepts(next.copy(minSdk=37),current,offer,36))
        assertFalse(UpdatePolicy.accepts(current,current,offer,36))
        assertFalse(UpdatePolicy.accepts(next,current.copy(versionCode=3),offer,36))
        assertFalse(UpdatePolicy.accepts(next.copy(signers=emptySet()),current,offer,36))
    }
    @Test fun rejects_wrong_size_hash_or_interrupted_transfer() {
        val output=ByteArrayOutputStream()
        UpdatePolicy.copyVerified(ByteArrayInputStream("abc".toByteArray()),output,offer,{false},{})
        assertArrayEquals("abc".toByteArray(),output.toByteArray())
        for (bad in listOf("ab","abd","abcd")) assertThrows(IllegalArgumentException::class.java) {
            UpdatePolicy.copyVerified(ByteArrayInputStream(bad.toByteArray()),ByteArrayOutputStream(),offer,{false},{})
        }
        assertThrows(IllegalArgumentException::class.java) {
            UpdatePolicy.copyVerified(ByteArrayInputStream("abc".toByteArray()),ByteArrayOutputStream(),offer,{true},{})
        }
    }
    @Test fun initial_and_redirect_urls_are_restricted() {
        assertTrue(UpdatePolicy.validRelease(offer))
        assertFalse(UpdatePolicy.validRelease(offer.copy(url="https://github.com/other/sentrybox/releases/download/v0.1.1/SentryBox-0.1.1-android.apk")))
        assertFalse(UpdatePolicy.redirectAllowed(java.net.URI("https://release-assets.githubusercontent.com.example.test/tmp")))
    }
}
