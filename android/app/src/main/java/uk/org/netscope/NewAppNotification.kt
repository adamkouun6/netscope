package uk.org.netscope

import android.Manifest
import android.app.Notification
import android.app.NotificationChannel
import android.app.NotificationManager
import android.app.PendingIntent
import android.content.BroadcastReceiver
import android.content.Context
import android.content.Intent
import android.content.pm.PackageManager
import android.os.Build
import android.os.Process

private const val NEW_APP_CHANNEL = "new_app_prompt"
internal const val ACTION_NEW_APP_RULE = "uk.org.netscope.NEW_APP_RULE"
private const val EXTRA_PKG = "pkg"
private const val EXTRA_MASK = "mask"
private const val EXTRA_NOTICE_ID = "notice_id"

internal fun Context.showNewAppRuleNotification(pkg: String) {
    if (!AppPrefs.get(this).settings.value.notifyNewApps) return
    if (pkg == packageName) return
    val info = runCatching { packageManager.getPackageInfo(pkg, 0) }.getOrNull() ?: return
    val appInfo = info.applicationInfo ?: return
    if (appInfo.uid < 10000 || appInfo.uid == Process.myUid()) return
    if (Build.VERSION.SDK_INT >= 33 &&
        checkSelfPermission(Manifest.permission.POST_NOTIFICATIONS) != PackageManager.PERMISSION_GRANTED) return
    val manager = getSystemService(NotificationManager::class.java) ?: return
    if (!manager.areNotificationsEnabled()) return

    val en = AppPrefs.get(this).settings.value.language == AppLanguage.EN
    val appName = runCatching { appInfo.loadLabel(packageManager).toString() }.getOrDefault(pkg).ifBlank { pkg }
    val channelName = if (en) "New installed apps" else "Нові встановлені програми"
    manager.createNotificationChannel(NotificationChannel(NEW_APP_CHANNEL, channelName, NotificationManager.IMPORTANCE_DEFAULT))

    val noticeId = 4000 + (pkg.hashCode() and 0x0FFF)
    fun actionIntent(reqOffset: Int, mask: Int): PendingIntent = PendingIntent.getBroadcast(
        this,
        noticeId * 4 + reqOffset,
        Intent(this, NewAppActionReceiver::class.java)
            .setAction(ACTION_NEW_APP_RULE)
            .putExtra(EXTRA_PKG, pkg)
            .putExtra(EXTRA_MASK, mask)
            .putExtra(EXTRA_NOTICE_ID, noticeId),
        PendingIntent.FLAG_IMMUTABLE or PendingIntent.FLAG_UPDATE_CURRENT
    )

    val openIntent = PendingIntent.getActivity(
        this, noticeId,
        Intent(this, MainActivity::class.java).addFlags(Intent.FLAG_ACTIVITY_NEW_TASK or Intent.FLAG_ACTIVITY_CLEAR_TOP),
        PendingIntent.FLAG_IMMUTABLE or PendingIntent.FLAG_UPDATE_CURRENT
    )

    val notice = Notification.Builder(this, NEW_APP_CHANNEL)
        .setSmallIcon(R.drawable.shield)
        .setContentTitle(if (en) "New app: $appName" else "Нова програма: $appName")
        .setContentText(if (en) "Choose network access rule" else "Виберіть правило доступу до мережі")
        .setContentIntent(openIntent)
        .setAutoCancel(true)
        .addAction(Notification.Action.Builder(null, if (en) "Wi-Fi only" else "Лише Wi-Fi", actionIntent(1, 2)).build())
        .addAction(Notification.Action.Builder(null, if (en) "Block" else "Блокувати", actionIntent(2, 3)).build())
        .addAction(Notification.Action.Builder(null, if (en) "Monitor" else "Моніторинг", actionIntent(3, 4)).build())
        .build()

    runCatching { manager.notify(noticeId, notice) }
}

class NewAppActionReceiver : BroadcastReceiver() {
    override fun onReceive(context: Context, intent: Intent) {
        if (intent.action != ACTION_NEW_APP_RULE) return
        val pkg = intent.getStringExtra(EXTRA_PKG) ?: return
        val mask = intent.getIntExtra(EXTRA_MASK, 0)
        val noticeId = intent.getIntExtra(EXTRA_NOTICE_ID, 0)
        if (noticeId != 0) {
            context.getSystemService(NotificationManager::class.java)?.cancel(noticeId)
        }
        val info = runCatching { context.packageManager.getPackageInfo(pkg, 0) }.getOrNull() ?: return
        val uid = info.applicationInfo?.uid ?: return
        if (uid < 10000 || uid == Process.myUid()) return
        context.saveRules(mapOf(pkg to Rule(uid, mask.coerceIn(0, 15))), mapOf(pkg to info.firstInstallTime))
        if (Firewall.state.value.active) {
            runCatching {
                context.startForegroundService(Intent(context, Firewall::class.java).setAction(Firewall.REFRESH))
            }
        }
        FirewallWidgetProvider.updateAll(context)
    }
}
