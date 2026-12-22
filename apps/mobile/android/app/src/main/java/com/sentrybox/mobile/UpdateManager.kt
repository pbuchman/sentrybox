package com.sentrybox.mobile

import android.content.Context
import android.os.Build
import com.getcapacitor.JSObject
import org.json.JSONObject
import java.io.ByteArrayOutputStream
import java.io.File
import java.io.OutputStream
import java.net.URI
import java.util.concurrent.TimeUnit
import javax.net.ssl.HttpsURLConnection

// This cache is used only by the serialized update executor. A failed
// verification must return the UI to Download, even for an unchanged offer.
internal class PreviewCache(private val directory: File) {
    private var verified: Pair<UpdateCandidate, File>? = null

    fun clear() {
        val old = verified
        verified = null
        old?.second?.delete()
    }

    fun ready(candidate: UpdateCandidate?): Boolean {
        val (offer, file) = verified ?: return false
        if (offer == candidate && file.isFile && file.length() == offer.size) return true
        clear()
        return false
    }

    fun stage(offer: UpdateCandidate, downloadAndVerify: (File) -> Unit) {
        clear()
        kotlin.check(directory.isDirectory || directory.mkdirs())
        val destination = File(directory, "SentryBox-${offer.version}-android.apk")
        val partial = File.createTempFile("sentrybox-", ".apk", directory)
        try {
            downloadAndVerify(partial)
            kotlin.check(partial.renameTo(destination))
            verified = offer to destination
        } finally {
            partial.delete()
        }
    }

    fun recheck(validate: (File, UpdateCandidate) -> Unit): File {
        val (offer, file) = verified ?: error("Download and verify the update first")
        try {
            require(file.isFile && file.canonicalFile == File(directory.canonicalFile, file.name))
            validate(file, offer)
            return file
        } catch (error: Exception) {
            clear()
            throw error
        }
    }
}

internal class UpdateManager(context:Context,private val session:()->NativeSession?) {
    private val cache = PreviewCache(File(context.cacheDir, "updates"))
    private val reader=ApkIdentityReader(context)
    private val cancellation=UpdateCancellation()
    private var candidate:UpdateCandidate?=null
    private var checkedAt=0L
    private var owner:String?=null
    private val configured=BuildConfig.UPDATE_CATALOG == UpdatePolicy.CATALOG

    private fun current():NativeSession? {
        val active=session()
        if(active?.token != owner) {
            cache.clear()
            owner=active?.token;candidate=null;checkedAt=0L
        }
        return active
    }

    private fun sameSession(original:NativeSession)=current()?.token==original.token

    fun checkForUpdates(manual:Boolean):JSObject {
        val active=current()
        val now=System.currentTimeMillis()
        if(configured && active!=null && UpdatePolicy.due(now, checkedAt, manual)) {
            val result=connect()
            val next=result.useBytes(UpdatePolicy.MAX_CATALOG).let{json->
                val catalog=JSONObject(json)
                require(catalog.length()==3 && catalog.get("schemaVersion")==1 && catalog.get("channel")=="preview") {"Unsupported update catalog"}
                if (catalog.get("android") == JSONObject.NULL) return@let null
                val raw=catalog.getJSONObject("android")
                require(raw.length()==5)
                val offer = UpdateCandidate(
                    raw.get("version") as String,
                    (raw.get("versionCode") as Int).toLong(),
                    (raw.get("size") as Int).toLong(),
                    raw.get("sha256") as String,
                    raw.get("url") as String
                )
                require(UpdatePolicy.validRelease(offer)) {"Invalid release metadata"}
                offer.takeIf{UpdatePolicy.newer(it,BuildConfig.VERSION_NAME,BuildConfig.VERSION_CODE.toLong())}
            }
            require(sameSession(active))
            checkedAt=now
            candidate=next
        }
        val update=candidate?.let{JSObject().put("version",it.version).put("versionCode",it.versionCode).put("size",it.size)}
        return JSObject().put("currentVersion",BuildConfig.VERSION_NAME).put("configured",configured).put("candidate",update ?: JSONObject.NULL)
            .put("ready", cache.ready(candidate))
    }

    fun downloadTicket()=cancellation.ticket()
    fun download(ticket:Long,progress:(Long,Long)->Unit) {
        require(!cancellation.canceled(ticket))
        val active=current() ?: error("Sign in to SentryBox first")
        val offer=candidate ?: error("Check for updates first")
        val until=System.nanoTime()+TimeUnit.MINUTES.toNanos(8)
        val stopped={cancellation.canceled(ticket)||Thread.currentThread().isInterrupted||System.nanoTime()>=until}
        cache.stage(offer) { partial ->
            val connection=connect(offer)
            try {
                val length=connection.getHeaderFieldLong("Content-Length",-1L)
                require(length==-1L || length==offer.size)
                var last=-1L
                connection.inputStream.use { input -> partial.outputStream().use { output ->
                    UpdatePolicy.copyVerified(input,output,offer,stopped) { transferred ->
                        val pct=transferred*100/offer.size
                        if(pct!=last){last=pct;progress(transferred,offer.size)}
                    }
                } }
            } finally {connection.disconnect()}
            verifyIdentity(partial,offer)
            require(!stopped() && sameSession(active))
        }
    }
    fun cancel(){cancellation.cancel()}
    fun verifiedApk():File {
        val active=current() ?: error("Sign in to SentryBox first")
        return cache.recheck { file, offer ->
            val discard = object : OutputStream() {
                override fun write(value: Int) {}
                override fun write(bytes: ByteArray, offset: Int, length: Int) {}
            }
            file.inputStream().use {
                UpdatePolicy.copyVerified(it, discard, offer, { Thread.currentThread().isInterrupted }, {})
            }
            verifyIdentity(file, offer)
            require(sameSession(active))
        }
    }
    private fun verifyIdentity(file:File,offer:UpdateCandidate) {
        require(UpdatePolicy.accepts(reader.archive(file),reader.installed(),offer,Build.VERSION.SDK_INT)) {"APK identity or signing certificate does not match"}
    }
    // No operator headers or session objects cross this boundary. Only an
    // approved release URL may redirect, never the Pages catalog itself.
    private fun connect(offer: UpdateCandidate? = null): HttpsURLConnection {
        require(offer == null || UpdatePolicy.validRelease(offer))
        var url = URI.create(offer?.url ?: UpdatePolicy.CATALOG)
        for (hop in 0..5) {
            val conn = url.toURL().openConnection() as HttpsURLConnection
            conn.instanceFollowRedirects = false
            conn.useCaches = false
            conn.connectTimeout = 5_000
            conn.readTimeout = 8_000
            conn.setRequestProperty("Accept-Encoding", "identity")
            try {
                when (conn.responseCode) {
                    200 -> return conn
                    301, 302, 303, 307, 308 -> {
                        require(offer != null && hop < 5)
                        url = URI.create(requireNotNull(conn.getHeaderField("Location")))
                        require(UpdatePolicy.allowedRedirect(url))
                    }
                    else -> error("Update service unavailable")
                }
            } catch (error: Exception) {
                conn.disconnect()
                throw error
            }
            conn.disconnect()
        }
        error("Too many redirects")
    }
    private fun HttpsURLConnection.useBytes(limit:Int):String {
        return try {
            val deadline=System.nanoTime()+TimeUnit.SECONDS.toNanos(20)
            inputStream.use{input->
                val output=ByteArrayOutputStream(); val bytes=ByteArray(4096)
                while(true){
                    require(System.nanoTime()<deadline)
                    val size=input.read(bytes);if(size<0)break
                    require(output.size()+size<=limit)
                    output.write(bytes,0,size)
                }
                output.toString("UTF-8")
            }
        } finally {disconnect()}
    }
}
