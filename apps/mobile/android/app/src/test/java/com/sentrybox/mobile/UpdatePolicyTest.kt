package com.sentrybox.mobile

import java.io.ByteArrayInputStream
import java.io.ByteArrayOutputStream
import java.net.URI
import java.io.File
import org.junit.Rule
import org.junit.rules.TemporaryFolder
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
    @Test fun pins_repository_version_and_file_name() {
        assertTrue(UpdatePolicy.validRelease(offer))
        for(url in listOf(
            "https://sentrybox.intexuraos.cloud/api/mobile/preview/assets/SentryBox-0.1.1-android.apk",
            offer.url + "?external=1",
            offer.url + "#anchor",
            offer.url.replace("v0.1.1", "v0.1.2"),
            offer.url.replace("pbuchman", "other"),
            offer.url.replace("SentryBox", "%53entryBox"),
            offer.url.replace("https:", "http:")
        )) assertFalse(UpdatePolicy.validRelease(offer.copy(url=url)))
        assertFalse(UpdatePolicy.newer(offer, "0.1.1", 1))
        assertFalse(UpdatePolicy.newer(offer, "0.2.0", 1))
        assertFalse(UpdatePolicy.newer(offer, "0.1.0", 2))
    }

    @Test fun redirects_are_limited_to_https_release_asset_hosts() {
        val host = "release-assets.githubusercontent.com"
        assertTrue(UpdatePolicy.allowedRedirect(URI("https://$host/asset?sig=example")))
        for (url in listOf(
            "http://$host/asset", "https://$host:443/asset", "https://username@$host/asset",
            "https://$host.evil.example/asset", "https://$host/asset#fragment", offer.url, UpdatePolicy.CATALOG
        )) assertFalse(UpdatePolicy.allowedRedirect(URI(url)))
    }

    @Test fun checks_at_startup_on_demand_and_after_six_hours() {
        assertTrue(UpdatePolicy.due(100, 0, false))
        assertFalse(UpdatePolicy.due(100 + 21599999L, 100, false))
        assertTrue(UpdatePolicy.due(100 + 21600000L, 100, false))
        assertTrue(UpdatePolicy.due(101, 100, true))
        assertTrue(UpdatePolicy.due(99, 100, false))
    }

    @get:Rule val folder = TemporaryFolder()

    @Test fun file_operations_must_succeed_before_a_verified_download_is_ready() {
        val directory = folder.newFolder()
        val cache = PreviewCache(directory)
        val invalid = PreviewCache(folder.newFile())
        assertThrows(IllegalStateException::class.java) {
            invalid.stage(offer) { error("must not start transfer") }
        }
        val blocked = File(directory, "SentryBox-${offer.version}-android.apk")
        assertTrue(blocked.mkdir())
        assertThrows(IllegalStateException::class.java) {
            cache.stage(offer) { it.writeText("abc") }
        }
        assertFalse(cache.ready(offer))
        assertEquals(listOf(blocked), directory.listFiles()!!.toList())
    }

    @Test fun clears_evicted_and_invalid_files_so_the_same_version_can_be_downloaded_again() {
        val cache = PreviewCache(folder.newFolder())
        fun download(): File {
            cache.stage(offer) { it.writeText("abc") }
            assertTrue(cache.ready(offer))
            return cache.recheck { _, _ -> }
        }
        assertTrue(download().delete())
        assertFalse(cache.ready(offer))
        val bad = download()
        bad.writeText("xyz")
        assertThrows(IllegalArgumentException::class.java) {
            cache.recheck { file, update ->
                file.inputStream().use { UpdatePolicy.copyVerified(it, ByteArrayOutputStream(), update, {false}, {}) }
            }
        }
        assertFalse(cache.ready(offer))
        assertFalse(bad.exists())
        download()
        assertThrows(IllegalStateException::class.java) {
            cache.recheck { _, _ -> error("invalid identity") }
        }
        assertFalse(cache.ready(offer))
        download()
        assertFalse(cache.ready(null))
    }

    @Test fun only_missing_signing_info_can_use_consistent_legacy_metadata() {
        val meta = ArchiveMetadata(next.packageName, next.version, next.versionCode, 26, 37)
        assertEquals(next, readArchive(meta, next.signers) { error("unexpected fallback") })
        assertEquals(next, readArchive(meta, null) { meta to next.signers })
        assertThrows(IllegalArgumentException::class.java) {
            readArchive(meta, emptySet()) { error("unexpected fallback") }
        }
        assertThrows(IllegalArgumentException::class.java) {
            readArchive(meta, null) { meta.copy(code = 99L) to next.signers }
        }
        assertThrows(IllegalArgumentException::class.java) {
            readArchive(meta, null) { meta to emptySet() }
        }
        val mismatch = readArchive(meta, null) { meta to setOf("sampleB") }
        assertFalse(UpdatePolicy.accepts(mismatch, current, offer, 36))
    }
}
