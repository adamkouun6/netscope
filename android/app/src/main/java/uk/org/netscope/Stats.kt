package uk.org.netscope

import android.app.AppOpsManager
import android.app.usage.NetworkStats
import android.app.usage.NetworkStatsManager
import android.content.Context
import android.content.Intent
import android.content.pm.ApplicationInfo
import android.net.ConnectivityManager
import android.os.Process
import java.time.LocalDate
import java.time.ZoneId

data class Snapshot(
    val apps: List<Program> = emptyList(),
    val totals: Map<Int, Traffic>? = null,
    val error: String? = null,
    val installs: Map<String, Long> = emptyMap()
) {
    val sum = totals?.values?.fold(Traffic(), Traffic::plus)
}

@Suppress("DEPRECATION")
fun Context.snapshot(period: Period, includeSystem: Boolean = false): Snapshot {
    val launcher = Intent(Intent.ACTION_MAIN).addCategory(Intent.CATEGORY_LAUNCHER)
    val launcherPkgs = packageManager.queryIntentActivities(launcher, 0).map {
        val info = it.activityInfo.applicationInfo
        Program(
            name = info.loadLabel(packageManager).toString(),
            pkg = info.packageName,
            uid = info.uid,
            isSystem = (info.flags and ApplicationInfo.FLAG_SYSTEM) != 0,
            category = info.category
        )
    }.distinctBy { it.pkg }

    val rawApps = if (includeSystem) {
        val byPkg = launcherPkgs.associateBy { it.pkg }.toMutableMap()
        // Deliberately show only packages visible to this app, including launcher queries.
        @Suppress("QueryPermissionsNeeded")
        val installed = runCatching { packageManager.getInstalledApplications(0) }.getOrDefault(emptyList())
        for (info in installed) {
            if (info.packageName !in byPkg && info.uid >= 10000 && info.uid != Process.myUid()) {
                val label = runCatching { info.loadLabel(packageManager).toString() }.getOrDefault(info.packageName)
                byPkg[info.packageName] = Program(
                    name = label.ifBlank { info.packageName },
                    pkg = info.packageName,
                    uid = info.uid,
                    isSystem = (info.flags and ApplicationInfo.FLAG_SYSTEM) != 0,
                    category = info.category
                )
            }
        }
        byPkg.values.toList()
    } else {
        launcherPkgs
    }

    val apps = rawApps
        .filter { it.uid >= 10000 && it.uid != Process.myUid() }
        .sortedBy { it.name.lowercase() }

    val installs = apps.mapNotNull { app ->
        runCatching { app.pkg to packageManager.getPackageInfo(app.pkg, 0).firstInstallTime }.getOrNull()
    }.toMap()
    val ops = getSystemService(AppOpsManager::class.java)
    if (ops.unsafeCheckOpNoThrow(AppOpsManager.OPSTR_GET_USAGE_STATS, Process.myUid(), packageName)
        != AppOpsManager.MODE_ALLOWED) return Snapshot(apps, installs = installs)

    val zone = ZoneId.systemDefault()
    val start = period.start(LocalDate.now(zone), zone)
    val end = System.currentTimeMillis()
    val manager = getSystemService(NetworkStatsManager::class.java)
    val totals = mutableMapOf<Int, Traffic>()
    return try {
        for (type in listOf(ConnectivityManager.TYPE_WIFI, ConnectivityManager.TYPE_MOBILE)) {
            val stats = manager.querySummary(type, null, start, end) ?: error("Missing data")
            try {
                val row = NetworkStats.Bucket()
                while (stats.getNextBucket(row)) {
                    val usage = Usage(row.rxBytes, row.txBytes)
                    val delta = if (type == ConnectivityManager.TYPE_WIFI) Traffic(wifi = usage)
                    else Traffic(cellular = usage)
                    totals[row.uid] = (totals[row.uid] ?: Traffic()) + delta
                }
            } finally {
                stats.close()
            }
        }
        Snapshot(apps.sortedByDescending { totals[it.uid]?.all?.total ?: 0 }, totals, installs = installs)
    } catch (_: Exception) {
        Snapshot(apps, installs = installs, error = "Android не повернув статистику. Спробуйте оновити.")
    }
}
