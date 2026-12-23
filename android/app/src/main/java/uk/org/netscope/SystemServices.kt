package uk.org.netscope

import kotlinx.coroutines.launch
import kotlinx.coroutines.cancel
import android.app.PendingIntent
import android.content.BroadcastReceiver
import android.content.Context
import android.content.Intent
import android.net.VpnService
import android.os.Build
import android.service.quicksettings.Tile
import android.service.quicksettings.TileService

// Android Quick Settings Tile for 1-tap NetScope Firewall status and toggle.
class FirewallTileService : TileService() {
    private val tileScope = kotlinx.coroutines.MainScope()
    private var observer: kotlinx.coroutines.Job? = null

    override fun onStopListening() {
        observer?.cancel()
        super.onStopListening()
    }

    override fun onDestroy() {
        tileScope.cancel()
        super.onDestroy()
    }

    override fun onStartListening() {
        super.onStartListening()
        observer?.cancel()
        observer = tileScope.launch { Firewall.state.collect { syncTile() } }
    }

    override fun onClick() {
        super.onClick()
        val status = Firewall.state.value
        if (status.active) {
            startService(Intent(this, Firewall::class.java).setAction(Firewall.STOP))
        } else {
            val hasRules = getSharedPreferences("rules", Context.MODE_PRIVATE).all.isNotEmpty() ||
                AppPrefs.get(this).settings.value.protectWholeDevice
            val consent = VpnService.prepare(this)
            if (!hasRules || consent != null) {
                val launch = Intent(this, MainActivity::class.java).addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)
                if (Build.VERSION.SDK_INT >= 34) {
                    val pi = PendingIntent.getActivity(this, 10, launch, PendingIntent.FLAG_IMMUTABLE)
                    startActivityAndCollapse(pi)
                } else {
                    @Suppress("DEPRECATION", "StartActivityAndCollapseDeprecated")
                    startActivityAndCollapse(launch)
                }
            } else {
                startForegroundService(Intent(this, Firewall::class.java))
            }
        }
        syncTile()
    }

    private fun syncTile() {
        val tile = qsTile ?: return
        val en = AppPrefs.get(this).settings.value.language == AppLanguage.EN
        val status = Firewall.state.value
        tile.state = if (status.active && !status.standby) Tile.STATE_ACTIVE else Tile.STATE_INACTIVE
        tile.label = "NetScope"
        run {
            tile.subtitle = when {
                status.snoozeUntilMs > 0 -> if (en) "Paused" else "Пауза"
                status.active && status.standby -> if (en) "Standby" else "Очікування"
                status.active -> "${status.link.displayName(en)} • ${status.blocked.size}/${status.monitored.size}"
                else -> if (en) "Off" else "Вимкнено"
            }
        }
        tile.updateTile()
    }
}

// Opt-in firewall restore after device reboot (only runs when user enabled auto-start,
// rules exist, and system VPN consent is already granted).
class BootReceiver : BroadcastReceiver() {
    override fun onReceive(context: Context, intent: Intent) {
        if (intent.action != Intent.ACTION_BOOT_COMPLETED) return
        val settings = AppPrefs.get(context).settings.value
        if (!settings.autoStartOnBoot) return
        if (context.getSharedPreferences("rules", Context.MODE_PRIVATE).all.isEmpty() && !settings.protectWholeDevice) return
        if (VpnService.prepare(context) != null) return
        runCatching {
            context.startForegroundService(Intent(context, Firewall::class.java))
        }
    }
}
