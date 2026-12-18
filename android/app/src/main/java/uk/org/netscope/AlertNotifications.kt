package uk.org.netscope

import android.Manifest
import android.app.Notification
import android.app.NotificationChannel
import android.app.NotificationManager
import android.app.PendingIntent
import android.content.Context
import android.content.Intent
import android.content.pm.PackageManager
import android.os.Build

internal const val SHOW_ALERTS = "uk.org.netscope.SHOW_ALERTS"
private const val CHANNEL = "behavior"
private const val NOTICE_ID = 14

internal fun Context.updateAlertNotification(count: Int) {
    val manager = getSystemService(NotificationManager::class.java)
    if (count == 0) {
        manager.cancel(NOTICE_ID)
        return
    }
    if (Build.VERSION.SDK_INT >= 33 &&
        checkSelfPermission(Manifest.permission.POST_NOTIFICATIONS) != PackageManager.PERMISSION_GRANTED) return
    if (!manager.areNotificationsEnabled()) return
    val en = AppPrefs.get(this).settings.value.language == AppLanguage.EN
    val title = if (en) "Unusual activity" else "Незвична активність"
    manager.createNotificationChannel(NotificationChannel(CHANNEL, title, NotificationManager.IMPORTANCE_LOW))
    val open = PendingIntent.getActivity(this, NOTICE_ID,
        Intent(this, MainActivity::class.java).setAction(SHOW_ALERTS)
            .addFlags(Intent.FLAG_ACTIVITY_SINGLE_TOP or Intent.FLAG_ACTIVITY_CLEAR_TOP),
        PendingIntent.FLAG_IMMUTABLE or PendingIntent.FLAG_UPDATE_CURRENT)
    val notice = Notification.Builder(this, CHANNEL)
        .setSmallIcon(R.drawable.shield)
        .setContentTitle("NetScope • $title")
        .setContentText(if (en) "Pending review: $count" else "Очікують перегляду: $count")
        .setVisibility(Notification.VISIBILITY_PRIVATE)
        .setContentIntent(open)
        .setOnlyAlertOnce(true)
        .setAutoCancel(true)
        .build()
    manager.notify(NOTICE_ID, notice)
}
