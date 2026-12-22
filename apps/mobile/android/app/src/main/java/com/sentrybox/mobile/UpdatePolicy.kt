package com.sentrybox.mobile

import java.io.InputStream
import java.io.OutputStream
import java.net.URI
import java.security.MessageDigest
import java.util.concurrent.atomic.AtomicLong

internal data class UpdateCandidate(val version:String,val versionCode:Long,val size:Long,val sha256:String,val url:String)
internal data class ApkIdentity(val packageName:String,val version:String,val versionCode:Long,val minSdk:Int,val signers:Set<String>)

// The ticket is captured on the bridge thread before queueing work. Canceling a
// queued download therefore cannot be reset when the worker finally starts.
internal class UpdateCancellation {
    private val generation=AtomicLong()
    fun ticket():Long=generation.get()
    fun cancel(){generation.incrementAndGet()}
    fun canceled(ticket:Long)=generation.get()!=ticket
}

internal object UpdatePolicy {
    const val CATALOG = "https://pbuchman.github.io/sentrybox/preview/index.json"
    private val cdnHosts = setOf("release-assets.githubusercontent.com", "objects.githubusercontent.com", "github-releases.githubusercontent.com")

    // Signed query parameters are necessary on the CDN, never in the published offer.
    fun allowedRedirect(uri: URI): Boolean =
        uri.scheme == "https" && uri.host in cdnHosts && uri.rawAuthority == uri.host &&
        uri.rawFragment == null && uri.rawPath.startsWith("/")

    fun due(now: Long, checkedAt: Long, manual: Boolean) =
        manual || checkedAt == 0L || now < checkedAt || now - checkedAt >= CHECK_INTERVAL

    const val CHECK_INTERVAL=21_600_000L
    const val MAX_CATALOG=65_536
    const val MAX_APK=256L*1024*1024
    const val PACKAGE="com.sentrybox.mobile"
    private val versionPattern=Regex("(0|[1-9][0-9]{0,5})\\.(0|[1-9][0-9]{0,5})\\.(0|[1-9][0-9]{0,5})")
    private val digestPattern=Regex("[0-9a-f]{64}")
    fun validRelease(offer:UpdateCandidate) = versionPattern.matches(offer.version) && offer.versionCode in 1..2100000000L &&
        offer.size in 1..MAX_APK && digestPattern.matches(offer.sha256) &&
        offer.url=="https://github.com/pbuchman/sentrybox/releases/download/v${offer.version}/SentryBox-${offer.version}-android.apk"
    fun newer(offer:UpdateCandidate,currentVersion:String,currentCode:Long):Boolean {
        if(!validRelease(offer)||offer.versionCode<=currentCode||!versionPattern.matches(currentVersion))return false
        val before=currentVersion.split('.').map(String::toInt)
        val after=offer.version.split('.').map(String::toInt)
        return after.zip(before).firstOrNull{(a,b)->a!=b}?.let{(a,b)->a>b}?:false
    }
    fun accepts(candidate:ApkIdentity,installed:ApkIdentity,offer:UpdateCandidate,sdk:Int)=newer(offer,installed.version,installed.versionCode) &&
        installed.packageName==PACKAGE && candidate.packageName==PACKAGE && candidate.version==offer.version && candidate.versionCode==offer.versionCode &&
        candidate.minSdk in 1..sdk && candidate.signers.isNotEmpty() && candidate.signers==installed.signers
    fun digest(bytes:ByteArray)=MessageDigest.getInstance("SHA-256").digest(bytes).hex()
    fun copyVerified(input:InputStream,output:OutputStream,offer:UpdateCandidate,canceled:()->Boolean,progress:(Long)->Unit) {
        require(validRelease(offer))
        val hash=MessageDigest.getInstance("SHA-256")
        val bytes=ByteArray(32*1024);var transferred=0L
        while(true){
            require(!canceled()) {"Update canceled"}
            val size=input.read(bytes)
            if(size<0)break
            transferred+=size
            require(transferred<=offer.size) {"Update exceeds declared size"}
            hash.update(bytes,0,size);output.write(bytes,0,size);progress(transferred)
        }
        require(!canceled() && transferred==offer.size && hash.digest().hex()==offer.sha256) {"Update file does not match the catalog"}
    }
    private fun ByteArray.hex()=joinToString(""){(it.toInt() and 0xff).toString(16).padStart(2,'0')}
}
