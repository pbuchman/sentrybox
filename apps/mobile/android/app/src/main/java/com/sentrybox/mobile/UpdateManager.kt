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

internal class UpdateManager(context:Context,private val session:()->NativeSession?) {
    private val cache=File(context.cacheDir,"updates")
    private val reader=ApkIdentityReader(context)
    private val cancellation=UpdateCancellation()
    private var candidate:UpdateCandidate?=null
    private var verified:Pair<UpdateCandidate,File>?=null
    private var checkedAt=0L
    private var owner:String?=null
    private val origin=BuildConfig.OPERATOR_ORIGIN
    private val configured=BuildConfig.UPDATE_CATALOG.isNotEmpty()

    private fun current():NativeSession? {
        val active=session()
        if(active?.accountKey != owner) {
            verified?.second?.delete();verified=null
            owner=active?.accountKey;candidate=null;checkedAt=0L
        }
        return active
    }

    private fun sameSession(original:NativeSession)=current()?.token==original.token

    fun check(manual:Boolean):JSObject {
        val active=current()
        val now=System.currentTimeMillis()
        if(configured && active!=null && (manual || checkedAt==0L || now-checkedAt>=UpdatePolicy.CHECK_INTERVAL)) {
            val result=connect(URI.create(BuildConfig.UPDATE_CATALOG),active,permitMissing=true)
            val next=result?.useBytes(UpdatePolicy.MAX_CATALOG)?.let{json->
                val catalog=JSONObject(json)
                require(catalog.length()==3 && catalog.getInt("schemaVersion")==1 && catalog.getString("channel")=="preview") {"Unsupported update catalog"}
                val raw=catalog.getJSONObject("android")
                require(raw.length()==5)
                val offer=UpdateCandidate(raw.getString("version"),raw.getLong("versionCode"),raw.getLong("size"),raw.getString("sha256"),raw.getString("url"))
                require(UpdatePolicy.validRelease(offer,origin)) {"Invalid release metadata"}
                offer.takeIf{UpdatePolicy.newer(it,BuildConfig.VERSION_NAME,BuildConfig.VERSION_CODE.toLong(),origin)}
            }
            require(sameSession(active))
            checkedAt=now
            if(next!=candidate){verified?.second?.delete();verified=null}
            candidate=next
        }
        val update=candidate?.let{JSObject().put("version",it.version).put("versionCode",it.versionCode).put("size",it.size)}
        return JSObject().put("currentVersion",BuildConfig.VERSION_NAME).put("configured",configured).put("candidate",update ?: JSONObject.NULL)
            .put("ready", verified!=null && verified?.first==candidate)
    }

    fun downloadTicket()=cancellation.ticket()
    fun download(ticket:Long,progress:(Long,Long)->Unit) {
        require(!cancellation.canceled(ticket))
        val active=current() ?: error("Sign in to SentryBox first")
        val offer=candidate ?: error("Check for updates first")
        check(cache.isDirectory||cache.mkdirs())
        verified?.second?.delete();verified=null
        val destination=File(cache,"SentryBox-${offer.version}-android.apk")
        val partial=File.createTempFile("sentrybox-",".partial",cache)
        val until=System.nanoTime()+TimeUnit.MINUTES.toNanos(8)
        val stopped={cancellation.canceled(ticket)||Thread.currentThread().isInterrupted||System.nanoTime()>=until}
        try {
            val connection=requireNotNull(connect(URI.create(offer.url),active))
            try {
                val length=connection.getHeaderFieldLong("Content-Length",-1L)
                require(length==-1L || length==offer.size)
                var last=-1L
                connection.inputStream.use { input -> partial.outputStream().use { output ->
                    UpdatePolicy.copyVerified(input,output,offer,origin,stopped) { transferred ->
                        val pct=transferred*100/offer.size
                        if(pct!=last){last=pct;progress(transferred,offer.size)}
                    }
                } }
            } finally {connection.disconnect()}
            verifyIdentity(partial,offer)
            require(!stopped() && sameSession(active))
            check(partial.renameTo(destination))
            verified=offer to destination
        } finally {partial.delete()}
    }
    fun cancel(){cancellation.cancel()}
    fun verifiedApk():File {
        val active=current() ?: error("Sign in to SentryBox first")
        val (offer,file)=verified ?: error("Download and verify the update first")
        require(file.canonicalFile.parentFile==cache.canonicalFile)
        file.inputStream().use{UpdatePolicy.copyVerified(it,object:OutputStream(){override fun write(value:Int){}; override fun write(bytes:ByteArray,offset:Int,length:Int){}},offer,origin,{Thread.currentThread().isInterrupted},{})}
        verifyIdentity(file,offer)
        require(sameSession(active))
        return file
    }
    private fun verifyIdentity(file:File,offer:UpdateCandidate) {
        require(UpdatePolicy.accepts(reader.archive(file),reader.installed(),offer,Build.VERSION.SDK_INT,origin)) {"APK identity or signing certificate does not match"}
    }
    private fun connect(url:URI,active:NativeSession,permitMissing:Boolean=false):HttpsURLConnection? {
        val pinned=URI.create(origin)
        require(url.scheme=="https" && url.rawAuthority==pinned.rawAuthority &&
            url.rawUserInfo==null && url.rawFragment==null && url.rawQuery==null)
        val conn=url.toURL().openConnection() as HttpsURLConnection
        conn.instanceFollowRedirects=false;conn.useCaches=false
        conn.connectTimeout=5_000;conn.readTimeout=8_000
        conn.setRequestProperty("Accept-Encoding","identity")
        conn.setRequestProperty("Authorization","SentryBox-Mobile ${active.token}")
        try {
            val status=conn.responseCode
            if(status==200)return conn
            require(permitMissing && status==404)
            conn.disconnect()
            return null
        } catch(error:Exception){conn.disconnect();throw error}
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
