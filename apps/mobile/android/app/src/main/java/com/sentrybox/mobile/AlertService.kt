package com.sentrybox.mobile

import android.Manifest
import android.app.NotificationChannel
import android.app.NotificationManager
import android.app.PendingIntent
import android.content.Context
import android.content.Intent
import android.content.SharedPreferences
import android.content.pm.PackageManager
import android.net.Uri
import android.os.Build
import androidx.core.app.NotificationCompat
import androidx.core.content.ContextCompat
import com.google.android.gms.common.ConnectionResult
import com.google.android.gms.common.GoogleApiAvailabilityLight
import com.google.android.gms.tasks.Tasks
import com.google.firebase.messaging.FirebaseMessaging
import com.google.firebase.messaging.FirebaseMessagingService
import com.google.firebase.messaging.RemoteMessage
import org.json.JSONObject
import java.net.URI
import java.util.UUID
import java.util.concurrent.Executors
import java.util.concurrent.TimeUnit
import javax.net.ssl.HttpsURLConnection

internal const val ALERT_ACTION="com.sentrybox.mobile.OPEN_ALERT"
internal const val ALERT_CHANNEL="sentrybox.breakages"
private const val ALERT_TTL=86_400_000L

internal class AlertStore(private val prefs:SharedPreferences) {
    constructor(context:Context):this(context.getSharedPreferences("sentrybox.alert-routing",Context.MODE_PRIVATE))
    fun installationId():String=synchronized(lock) {
        prefs.getString("installation",null) ?: UUID.randomUUID().toString().also{check(prefs.edit().putString("installation",it).commit())}
    }
    fun optedIn(account:String)=prefs.getBoolean("optin.$account",false)
    fun optIn(account:String,enabled:Boolean) { check(prefs.edit().putBoolean("optin.$account",enabled).commit()) }
    fun bind(binding:String,account:String) {check(prefs.edit().putString("binding",binding).putString("owner",account).commit())}
    fun deactivate() {check(prefs.edit().remove("binding").remove("owner").commit())}
    fun binding(session:NativeSession):AlertBinding? {
        // SharedPreferences returns one atomic snapshot for this pair; separate
        // reads could combine the old binding with the newly committed owner.
        val current=prefs.all
        val binding=current["binding"] as? String ?:return null
        val account=current["owner"] as? String ?:return null
        return if(account==session.accountKey)AlertBinding(binding,account,session.expiresAt) else null
    }
    private fun entry(id:String)=prefs.getString("seen.$id",null)?.split('|')?.takeIf{it.size==3}
    fun displayOnce(alert:AlertEnvelope,account:String,now:Long,display:()->Unit) {
        synchronized(lock) {
            val cutoff=now-ALERT_TTL
            val prior=entry(alert.id)?.firstOrNull()?.toLongOrNull()
            if(prior!=null && prior>cutoff)return
            val update=prefs.edit()
            // Bound replay proofs by the server's delivery lifetime, not a count
            // that would suppress a new entitled notification or erase old taps.
            for((key,value) in prefs.all) {
                if(key.startsWith("seen.")) {
                    val displayed=(value as? String)?.substringBefore('|')?.toLongOrNull()
                    if(displayed==null || displayed<=cutoff)update.remove(key)
                }
            }
            display()
            update.putString("seen.${alert.id}","$now|${alert.binding}|$account").commit()
        }
    }
    fun acceptTap(alertId:String,binding:String) {
        synchronized(lock) {
            if(!uuidPattern.matches(alertId)||!uuidPattern.matches(binding))return
            val proof=entry(alertId)?:return
            if(proof[1]!=binding)return
            prefs.edit().putString("pending","$alertId|$binding|${proof[2]}").commit()
        }
    }
    fun pending(account:String):PendingAlert?=synchronized(lock) {
        val fields=prefs.getString("pending",null)?.split('|')?.takeIf{it.size==3}?:return null
        val alert=PendingAlert(fields[0],fields[1],fields[2])
        if(!AlertRouter.owned(alert,account)){prefs.edit().remove("pending").commit();return null}
        return alert
    }
    fun finish(account:String,id:String)=synchronized(lock) {if(pending(account)?.id==id)prefs.edit().remove("pending").commit()}
    companion object {private val lock=Any()}
}

internal object PushRegistration {
    private val network=Executors.newSingleThreadExecutor()
    fun supported(context:Context)=BuildConfig.PUSH_ENABLED && GoogleApiAvailabilityLight.getInstance().isGooglePlayServicesAvailable(context)==ConnectionResult.SUCCESS
    fun allowed(context:Context):Boolean {
        if(Build.VERSION.SDK_INT>=33 && ContextCompat.checkSelfPermission(context,Manifest.permission.POST_NOTIFICATIONS)!=PackageManager.PERMISSION_GRANTED)return false
        val manager=context.getSystemService(NotificationManager::class.java)?:return false
        channel(manager)
        return manager.areNotificationsEnabled() && manager.getNotificationChannel(ALERT_CHANNEL)?.importance!=NotificationManager.IMPORTANCE_NONE
    }
    fun channel(manager:NotificationManager) {
        manager.createNotificationChannel(NotificationChannel(ALERT_CHANNEL,"New errors and regressions",NotificationManager.IMPORTANCE_HIGH).apply { lockscreenVisibility=NotificationCompat.VISIBILITY_PRIVATE })
    }
    fun sync(context:Context, complete:(Boolean)->Unit={}) {
        if(!supported(context)){complete(false);return}
        network.execute {
            val success=runCatching {
                val store=AlertStore(context)
                val sessions=SessionStore(context)
                val session=sessions.session()?:return@runCatching false
                if(session.expiresAt<=System.currentTimeMillis()||BuildConfig.OPERATOR_ORIGIN.isEmpty())return@runCatching false
                val optedIn=store.optedIn(session.accountKey)
                if(!optedIn || !allowed(context)) {
                    if(store.binding(session)!=null) send(session,"DELETE",JSONObject().put("id",store.installationId()))
                    store.deactivate()
                    return@runCatching false
                }
                val address=Tasks.await(FirebaseMessaging.getInstance().token,8,TimeUnit.SECONDS)
                val response=send(session,"PUT",JSONObject().put("id",store.installationId()).put("address",address))
                val binding=response?.getString("binding")?:return@runCatching false
                if(!uuidPattern.matches(binding)||sessions.session()?.token!=session.token)return@runCatching false
                store.bind(binding,session.accountKey)
                true
            }.getOrDefault(false)
            complete(success)
        }
    }
    private fun send(session:NativeSession,method:String,body:JSONObject):JSONObject? {
        val connection=URI.create(BuildConfig.OPERATOR_ORIGIN+"/api/mobile/device").toURL().openConnection() as HttpsURLConnection
        try {
            connection.instanceFollowRedirects=false
            connection.connectTimeout=5_000
            connection.readTimeout=5_000
            connection.requestMethod=method
            connection.setRequestProperty("Authorization","SentryBox-Mobile ${session.token}")
            connection.setRequestProperty("Content-Type","application/json")
            connection.doOutput=true
            connection.outputStream.use{it.write(body.toString().toByteArray(Charsets.UTF_8))}
            if(connection.responseCode!=200)return null
            return connection.inputStream.use{JSONObject(it.reader(Charsets.UTF_8).readText())}
        } finally {connection.disconnect()}
    }
}

class AlertService:FirebaseMessagingService() {
    override fun onNewToken(token:String) { if(BuildConfig.PUSH_ENABLED)PushRegistration.sync(applicationContext) }
    override fun onMessageReceived(message:RemoteMessage) {
        if(!BuildConfig.PUSH_ENABLED || !PushRegistration.allowed(this))return
        val session=SessionStore(this).session()?:return
        val store=AlertStore(this)
        if(!store.optedIn(session.accountKey))return
        val active=store.binding(session)?:return
        val now=System.currentTimeMillis()
        val alert=AlertRouter.parse(message.data,active,now)?:return
        val manager=getSystemService(NotificationManager::class.java)?:return
        store.displayOnce(alert,active.account,now) {
            val uri=Uri.Builder().scheme("sentrybox-alert").authority("notification").appendPath(alert.id).appendPath(alert.binding).build()
            val launch=Intent(this,MainActivity::class.java).setAction(ALERT_ACTION).setData(uri).addFlags(Intent.FLAG_ACTIVITY_CLEAR_TOP or Intent.FLAG_ACTIVITY_SINGLE_TOP)
            val pending=PendingIntent.getActivity(this,0,launch,PendingIntent.FLAG_IMMUTABLE or PendingIntent.FLAG_UPDATE_CURRENT)
            fun alertBuilder() = NotificationCompat.Builder(this,ALERT_CHANNEL)
                .setSmallIcon(R.drawable.ic_sentrybox_notice)
                .setColor(ContextCompat.getColor(this,R.color.alert_accent))
            val generic=alertBuilder().setContentTitle("SentryBox").setContentText("New SentryBox alert").build()
            val label=if(alert.cause=="created")"New issue" else "Issue returned"
            val private=alertBuilder()
                .setContentTitle(label).setContentText("${alert.project} · ${alert.environment}").setVisibility(NotificationCompat.VISIBILITY_PRIVATE)
                .setPublicVersion(generic).setContentIntent(pending).setAutoCancel(true).setOnlyAlertOnce(true).build()
            manager.notify(alert.id,1,private)
        }
    }
}
