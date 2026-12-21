package uk.org.netscope

import android.app.PendingIntent
import android.appwidget.AppWidgetManager
import android.appwidget.AppWidgetProvider
import android.content.BroadcastReceiver
import android.content.ComponentName
import android.content.Context
import android.content.Intent
import androidx.core.graphics.toColorInt
import android.net.VpnService
import android.os.SystemClock
import android.widget.RemoteViews

class FirewallWidgetProvider : AppWidgetProvider() {
    override fun onUpdate(context: Context, manager: AppWidgetManager, ids: IntArray) {
        val views = buildViews(context)
        for (id in ids) manager.updateAppWidget(id, views)
    }

    companion object {
        internal const val ACTION_TOGGLE = "uk.org.netscope.WIDGET_TOGGLE"

        fun updateAll(context: Context) {
            val app = context.applicationContext
            val manager = AppWidgetManager.getInstance(app) ?: return
            val ids = manager.getAppWidgetIds(ComponentName(app, FirewallWidgetProvider::class.java))
            if (ids.isEmpty()) return
            val views = buildViews(app)
            for (id in ids) manager.updateAppWidget(id, views)
        }

        private fun buildViews(context: Context): RemoteViews {
            val views = RemoteViews(context.packageName, R.layout.widget_firewall)
            val status = Firewall.state.value
            val settings = AppPrefs.get(context).settings.value
            val en = settings.language == AppLanguage.EN
            val snoozed = status.snoozeUntilMs > SystemClock.elapsedRealtime()
            val rulesCount = context.getSharedPreferences("rules", Context.MODE_PRIVATE).all.size

            val (title, color) = when {
                snoozed -> (if (en) "Paused (Snooze)" else "На паузі") to "#FBBF24".toColorInt()
                status.active && settings.lockdownActive && !status.standby ->
                    (if (en) "Isolation Active" else "Ізоляція мережі") to "#FF5500".toColorInt()
                status.active && status.standby ->
                    (if (en) "Standby" else "Очікування") to "#67DBF5".toColorInt()
                status.active ->
                    (if (en) "Firewall Active" else "Фаєрвол активний") to "#00E676".toColorInt()
                else ->
                    (if (en) "Firewall Off" else "Фаєрвол вимкнено") to "#FFFFFFFF".toColorInt()
            }

            val linkName = status.link.displayName(en)
            val subtitle = when {
                snoozed -> if (en) "Tap Resume to re-enable" else "Натисніть, щоб відновити"
                status.active && status.standby -> "$linkName • " + (if (en) "Direct" else "Вільна")
                status.active -> "$linkName • DROP ${status.dropped} • ${status.blocked.size}/${status.monitored.size}"
                rulesCount > 0 -> if (en) "Saved rules: $rulesCount" else "Збережено правил: $rulesCount"
                else -> if (en) "Tap to configure" else "Натисніть для налаштування"
            }

            val actionLabel = when {
                snoozed -> if (en) "Resume" else "Віднов."
                status.active -> if (en) "Stop" else "Стоп"
                else -> if (en) "Enable" else "Увімкнути"
            }

            views.setTextViewText(R.id.widget_status, title)
            views.setTextColor(R.id.widget_status, color)
            views.setTextViewText(R.id.widget_subtitle, subtitle)
            views.setTextViewText(R.id.widget_action, actionLabel)

            val openIntent = PendingIntent.getActivity(
                context, 20,
                Intent(context, MainActivity::class.java).addFlags(Intent.FLAG_ACTIVITY_NEW_TASK),
                PendingIntent.FLAG_IMMUTABLE or PendingIntent.FLAG_UPDATE_CURRENT
            )
            val toggleIntent = PendingIntent.getBroadcast(
                context, 21,
                Intent(context, FirewallWidgetActionReceiver::class.java).setAction(ACTION_TOGGLE),
                PendingIntent.FLAG_IMMUTABLE or PendingIntent.FLAG_UPDATE_CURRENT
            )
            views.setOnClickPendingIntent(R.id.widget_root, openIntent)
            views.setOnClickPendingIntent(R.id.widget_action, toggleIntent)
            return views
        }
    }
}

/** Internal (non-exported) receiver for widget toggle clicks so third-party apps cannot stop the firewall. */
class FirewallWidgetActionReceiver : BroadcastReceiver() {
    override fun onReceive(context: Context, intent: Intent) {
        if (intent.action != FirewallWidgetProvider.ACTION_TOGGLE) return
        val status = Firewall.state.value
        val snoozed = status.snoozeUntilMs > SystemClock.elapsedRealtime()
        when {
            snoozed -> runCatching {
                context.startForegroundService(Intent(context, Firewall::class.java).setAction(Firewall.RESUME))
            }.onFailure { android.util.Log.w("NetScope", "Widget action failed", it) }
            status.active -> runCatching {
                context.startService(Intent(context, Firewall::class.java).setAction(Firewall.STOP))
            }.onFailure { android.util.Log.w("NetScope", "Widget action failed", it) }
            else -> {
                val hasRules = context.getSharedPreferences("rules", Context.MODE_PRIVATE).all.isNotEmpty() ||
                    AppPrefs.get(context).settings.value.protectWholeDevice
                val consent = VpnService.prepare(context)
                if (!hasRules || consent != null) {
                    context.startActivity(
                        Intent(context, MainActivity::class.java).addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)
                    )
                } else {
                    runCatching {
                        context.startForegroundService(Intent(context, Firewall::class.java).setAction(Firewall.REFRESH))
                    }.onFailure { android.util.Log.w("NetScope", "Widget action failed", it) }
                }
            }
        }
        FirewallWidgetProvider.updateAll(context)
    }
}
