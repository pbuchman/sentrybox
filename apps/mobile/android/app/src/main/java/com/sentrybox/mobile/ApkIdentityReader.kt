package com.sentrybox.mobile

import android.content.Context
import android.content.pm.PackageInfo
import android.content.pm.PackageManager
import android.os.Build
import java.io.File

/**
 * Some OEM archive readers omit SigningInfo. Only that specific omission
 * permits the legacy read. Both reads must describe the same APK, and the
 * caller still compares its signers with the installed app's current signers.
 */
internal data class ArchiveMetadata(
    val packageName: String, val version: String, val code: Long, val minSdk: Int, val targetSdk: Int
) {
    fun identity(signers: Set<String>): ApkIdentity {
        require(packageName.isNotBlank() && version.isNotBlank() && code > 0 && minSdk > 0 && targetSdk > 0)
        require(signers.isNotEmpty())
        return ApkIdentity(packageName, version, code, minSdk, signers)
    }
}

internal fun readArchive(
    metadata: ArchiveMetadata,
    signers: Set<String>?,
    legacy: () -> Pair<ArchiveMetadata, Set<String>>
): ApkIdentity {
    if (signers != null) return metadata.identity(signers)
    val (secondRead, legacySigners) = legacy()
    require(metadata == secondRead) { "Archive metadata changed during verification" }
    return metadata.identity(legacySigners)
}

@Suppress("DEPRECATION")
internal class ApkIdentityReader(context: Context) {
    private val pm = context.packageManager
    private val packageName = context.packageName
    private val flags = if (Build.VERSION.SDK_INT >= 28) PackageManager.GET_SIGNING_CERTIFICATES else PackageManager.GET_SIGNATURES

    fun installed(): ApkIdentity {
        val info = if (Build.VERSION.SDK_INT >= 33)
            pm.getPackageInfo(packageName, PackageManager.PackageInfoFlags.of(flags.toLong()))
        else pm.getPackageInfo(packageName, flags)
        return metadata(info).identity(requireNotNull(signers(info)))
    }

    fun archive(file: File): ApkIdentity {
        val path = file.canonicalPath
        val info = requireNotNull(if (Build.VERSION.SDK_INT >= 33)
            pm.getPackageArchiveInfo(path, PackageManager.PackageInfoFlags.of(flags.toLong()))
        else pm.getPackageArchiveInfo(path, flags))
        return readArchive(metadata(info), signers(info)) {
            val legacy = requireNotNull(pm.getPackageArchiveInfo(path, PackageManager.GET_SIGNATURES))
            metadata(legacy) to requireNotNull(signers(legacy, true))
        }
    }

    private fun metadata(info: PackageInfo): ArchiveMetadata {
        val app = requireNotNull(info.applicationInfo)
        val code = if (Build.VERSION.SDK_INT >= 28) info.longVersionCode else info.versionCode.toLong()
        return ArchiveMetadata(info.packageName, requireNotNull(info.versionName), code, app.minSdkVersion, app.targetSdkVersion)
    }

    private fun signers(info: PackageInfo, legacy: Boolean = false): Set<String>? {
        val signatures = if (Build.VERSION.SDK_INT >= 28 && !legacy) {
            val signing = info.signingInfo ?: return null
            signing.apkContentsSigners
        } else info.signatures
        return requireNotNull(signatures).map {
            val bytes = requireNotNull(it).toByteArray()
            require(bytes.isNotEmpty())
            UpdatePolicy.digest(bytes)
        }.toSet()
    }
}
