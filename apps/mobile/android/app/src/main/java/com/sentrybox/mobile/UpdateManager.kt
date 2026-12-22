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
import java.util.concurrent.atomic.AtomicBoolean
import javax.net.ssl.HttpsURLConnection

internal class UpdateManager(context:Context) {
    private val cache=File(context.cacheDir,"updates")
    private val reader=ApkIdentityReader(context)
    private val canceled=AtomicBoolean(false)
    private var candidate:UpdateCandidate?=null
    private var verified:Pair<UpdateCandidate,File>?=null
    private var checkedAt=0L
    private val configured=BuildConfig.UPDATE_CATALOG.isNotEmpty()

    fun check(manual:Boolean):JSObject {
        val now=System.currentTimeMillis()
        if(configured && (manual || checkedAt==0L || now-checkedAt>=UpdatePolicy.CHECK_INTERVAL)) {
            checkedAt=now
            val json=connect(URI.create(BuildConfig.UPDATE_CATALOG),false,1).useBytes(UpdatePolicy.MAX_CATALOG)
            val catalog=JSONObject(json)
            require(catalog.length()==3 && catalog.getInt("schemaVersion")==1 && catalog.getString("channel")=="preview") {"Unsupported update catalog"}
            val raw=catalog.getJSONObject("android")
            require(raw.length()==5)
            val offer=UpdateCandidate(raw.getString("version"),raw.getLong("versionCode"),raw.getLong("size"),raw.getString("sha256"),raw.getString("url"))
            require(UpdatePolicy.validRelease(offer)) {"Invalid release metadata"}
            val next=offer.takeIf{UpdatePolicy.newer(it,BuildConfig.VERSION_NAME,BuildConfig.VERSION_CODE.toLong())}
            if(next!=candidate){verified?.second?.delete();verified=null}
            candidate=next
        }
        val update=candidate?.let{JSObject().put("version",it.version).put("versionCode",it.versionCode).put("size",it.size).put("sha256",it.sha256).put("url",it.url)}
        return JSObject().put("currentVersion",BuildConfig.VERSION_NAME).put("configured",configured).put("candidate",update ?: JSONObject.NULL)
            .put("ready", verified!=null && verified?.first==candidate)
    }

    fun download(progress:(Long,Long)->Unit) {
        val offer=candidate ?: error("Check for updates first")
        check(cache.isDirectory||cache.mkdirs())
        canceled.set(false)
        verified?.second?.delete();verified=null
        val destination=File(cache,"SentryBox-${offer.version}-android.apk")
        val partial=File.createTempFile("sentrybox-",".partial",cache)
        val until=System.nanoTime()+TimeUnit.MINUTES.toNanos(8)
        val stopped={canceled.get()||Thread.currentThread().isInterrupted||System.nanoTime()>=until}
        try {
            val connection=connect(URI.create(offer.url),true,4)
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
            require(!stopped())
            check(partial.renameTo(destination))
            verified=offer to destination
        } finally {partial.delete()}
    }
    fun cancel(){canceled.set(true)}
    fun verifiedApk():File {
        val (offer,file)=verified ?: error("Download and verify the update first")
        require(file.canonicalFile.parentFile==cache.canonicalFile)
        file.inputStream().use{UpdatePolicy.copyVerified(it,object:OutputStream(){override fun write(value:Int){}; override fun write(bytes:ByteArray,offset:Int,length:Int){}},offer,{Thread.currentThread().isInterrupted},{})}
        verifyIdentity(file,offer)
        return file
    }
    private fun verifyIdentity(file:File,offer:UpdateCandidate) {
        require(UpdatePolicy.accepts(reader.archive(file),reader.installed(),offer,Build.VERSION.SDK_INT)) {"APK identity or signing certificate does not match"}
    }
    private fun connect(initial:URI,followArtifact:Boolean,max:Int):HttpsURLConnection {
        var url=initial
        repeat(max){
            require(url.scheme=="https" && url.userInfo==null && url.fragment==null)
            val conn=url.toURL().openConnection() as HttpsURLConnection
            conn.instanceFollowRedirects=false;conn.useCaches=false
            conn.connectTimeout=5_000;conn.readTimeout=8_000
            conn.setRequestProperty("Accept-Encoding","identity")
            try {
                val status=conn.responseCode
                if(status==200)return conn
                require(followArtifact && status in listOf(301,302,303,307,308))
                val target=url.resolve(requireNotNull(conn.getHeaderField("location")))
                require(UpdatePolicy.redirectAllowed(target))
                url=target
            } catch(error:Exception){conn.disconnect();throw error}
            conn.disconnect()
        }
        error("Too many APK redirects")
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
