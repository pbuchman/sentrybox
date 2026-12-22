package com.sentrybox.mobile

import android.content.Context
import android.content.pm.PackageInfo
import android.content.pm.PackageManager
import android.os.Build
import java.io.File

internal class ApkIdentityReader(private val context:Context) {
    @Suppress("DEPRECATION") private val signingFlags=if(Build.VERSION.SDK_INT>=28)PackageManager.GET_SIGNING_CERTIFICATES else PackageManager.GET_SIGNATURES

    @Suppress("DEPRECATION")
    fun installed():ApkIdentity {
        val pm=context.packageManager
        val info=if(Build.VERSION.SDK_INT>=33)pm.getPackageInfo(context.packageName,PackageManager.PackageInfoFlags.of(signingFlags.toLong())) else pm.getPackageInfo(context.packageName,signingFlags)
        return identity(info)
    }
    @Suppress("DEPRECATION")
    fun archive(file:File):ApkIdentity {
        val pm=context.packageManager
        val info=if(Build.VERSION.SDK_INT>=33)pm.getPackageArchiveInfo(file.absolutePath,PackageManager.PackageInfoFlags.of(signingFlags.toLong())) else pm.getPackageArchiveInfo(file.absolutePath,signingFlags)
        return identity(requireNotNull(info){"Unable to inspect downloaded APK"})
    }
    @Suppress("DEPRECATION")
    private fun identity(info:PackageInfo):ApkIdentity {
        val app=requireNotNull(info.applicationInfo)
        val code=if(Build.VERSION.SDK_INT>=28)info.longVersionCode else info.versionCode.toLong()
        val signers=if(Build.VERSION.SDK_INT>=28)info.signingInfo?.apkContentsSigners else info.signatures
        val digests=signers?.mapNotNull{it?.toByteArray()?.takeIf(ByteArray::isNotEmpty)?.let(UpdatePolicy::digest)}?.toSet().orEmpty()
        require(digests.isNotEmpty()) {"Missing APK signing certificate"}
        return ApkIdentity(info.packageName,requireNotNull(info.versionName),code,app.minSdkVersion,digests)
    }
}
