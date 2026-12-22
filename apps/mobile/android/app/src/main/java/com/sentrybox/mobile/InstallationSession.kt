package com.sentrybox.mobile

import android.app.Activity
import android.content.Intent
import android.content.pm.PackageManager
import android.net.Uri
import android.provider.Settings
import androidx.core.content.FileProvider
import java.io.File

internal object InstallationSession {
    // Called after a fresh identity and hash check, only by a foreground button.
    fun request(activity:Activity,file:File):Boolean {
        if(!activity.packageManager.canRequestPackageInstalls()) {
            activity.startActivity(Intent(Settings.ACTION_MANAGE_UNKNOWN_APP_SOURCES,Uri.parse("package:${activity.packageName}")))
            return false
        }
        val grant=FileProvider.getUriForFile(activity,"${activity.packageName}.fileprovider",file)
        val install=Intent(Intent.ACTION_VIEW).setDataAndType(grant,"application/vnd.android.package-archive")
            .addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION)
        @Suppress("DEPRECATION") val trusted=activity.packageManager.queryIntentActivities(install,PackageManager.MATCH_SYSTEM_ONLY or PackageManager.MATCH_DEFAULT_ONLY)
        val installer=trusted.firstOrNull()?.activityInfo?.packageName ?: error("Android system installer is unavailable")
        activity.startActivity(install.setPackage(installer))
        return true
    }
}
