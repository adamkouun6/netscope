package uk.org.netscope

import android.Manifest
import android.content.pm.PackageManager
import android.os.Build
import androidx.activity.compose.rememberLauncherForActivityResult
import androidx.activity.result.contract.ActivityResultContracts
import androidx.compose.foundation.layout.*
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.items
import androidx.compose.foundation.lazy.rememberLazyListState
import androidx.compose.material3.*
import androidx.compose.runtime.*
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import java.text.DateFormat
import java.util.Date

@Composable
internal fun NotificationOption(en: Boolean) {
    val context = LocalContext.current
    val on by BehaviorStore.notifications.collectAsState()
    var blocked by remember { mutableStateOf(false) }
    androidx.lifecycle.compose.LifecycleEventEffect(androidx.lifecycle.Lifecycle.Event.ON_RESUME) {
        val manager = context.getSystemService(android.app.NotificationManager::class.java)
        blocked = !manager.areNotificationsEnabled() ||
            manager.getNotificationChannel("behavior")?.importance == android.app.NotificationManager.IMPORTANCE_NONE
    }
    val request = rememberLauncherForActivityResult(ActivityResultContracts.RequestPermission()) {
        blocked = !it
        BehaviorStore.setNotifications(it)
    }
    Row(verticalAlignment = Alignment.CenterVertically) {
        Text(if (en) "Silent Android alerts" else "Тихі сповіщення Android", Modifier.weight(1f))
        Switch(on, { enable ->
            if (enable && Build.VERSION.SDK_INT >= 33 &&
                context.checkSelfPermission(Manifest.permission.POST_NOTIFICATIONS) != PackageManager.PERMISSION_GRANTED
            ) request.launch(Manifest.permission.POST_NOTIFICATIONS)
            else BehaviorStore.setNotifications(enable)
        })
    }
    if (on && blocked) {
        TextButton(onClick = {
            context.startActivity(android.content.Intent(android.provider.Settings.ACTION_APP_NOTIFICATION_SETTINGS)
                .putExtra(android.provider.Settings.EXTRA_APP_PACKAGE, context.packageName))
        }) {
            Text(if (en) "Android has muted alerts. Open settings" else "Android вимкнув сповіщення. Відкрити налаштування")
        }
    }
}

@Composable
internal fun AlertSummary(en: Boolean, open: () -> Unit) {
    val alerts by BehaviorStore.alerts.collectAsState()
    val count = alerts.count { !it.reviewed }
    val palette = LocalNetScopePalette.current
    GlassCard(radius = 16.dp, padding = 16.dp, onClick = open) {
        Row(verticalAlignment = Alignment.CenterVertically) {
            Text(if (en) "Alert center" else "Центр сповіщень",
                Modifier.weight(1f), fontWeight = FontWeight.SemiBold)
            Text(if (en) "New: $count  ›" else "Нових: $count  ›",
                color = if (count > 0) palette.warn else palette.mint)
        }
        Text(when {
            alerts.isEmpty() -> if (en) "Traffic spikes will appear here." else "Тут з’являться сплески трафіку."
            else -> if (en) "Saved events: ${alerts.size}" else "Збережено подій: ${alerts.size}"
        }, fontSize = 12.sp, color = palette.muted)
    }
}

@Composable
internal fun AlertCenter(en: Boolean, snapshot: Snapshot, close: () -> Unit, details: (String) -> Unit) {
    val alerts by BehaviorStore.alerts.collectAsState()
    val palette = LocalNetScopePalette.current
    val apps = remember(snapshot.apps) { snapshot.apps.associateBy { it.pkg } }
    val unread = alerts.count { !it.reviewed }
    val listState = rememberLazyListState()
    var selected by remember { mutableStateOf<BehaviorAlert?>(null) }
    val focus = selected
    if (focus != null && alerts.any { it.key == focus.key && it.time == focus.time }) {
        val name = apps[focus.key.pkg]?.takeIf { snapshot.installs[focus.key.pkg] == focus.key.installed }?.name
        ExplanationView(focus, name ?: focus.key.pkg, en) { selected = null }
        return
    }
    AlertDialog(
        onDismissRequest = close,
        containerColor = palette.panelTop,
        title = { Text(if (en) "Alert center" else "Центр сповіщень") },
        text = {
            LazyColumn(Modifier.fillMaxWidth().heightIn(max = 540.dp),
                state = listState,
                verticalArrangement = Arrangement.spacedBy(12.dp)) {
                item {
                    Text(if (en) "New: $unread • 5-minute intervals" else "Нових: $unread • Інтервали по 5 хв",
                        color = palette.mint, fontWeight = FontWeight.SemiBold)
                    Text(if (alerts.isEmpty()) {
                        if (en) "Monitor an app for 12 active intervals to learn its usual traffic. Spikes will appear here."
                        else "Для навчання потрібно 12 інтервалів із трафіком програми. Тут з’являться подальші сплески."
                    } else if (en) "Expected activity silences repeats at or below these values on this network for up to 7 days. Firewall rules stay unchanged."
                    else "Позначка «Очікувана активність» приглушує повтори до цих значень у цій мережі на строк до 7 днів. Правила фаєрвола не змінюються.",
                        color = palette.muted, fontSize = 12.sp)
                }
                items(alerts) { event ->
                    val key = event.key
                    val app = apps[key.pkg]?.takeIf { snapshot.installs[key.pkg] == key.installed }
                    val date = DateFormat.getDateTimeInstance(DateFormat.SHORT, DateFormat.SHORT)
                    val expected = event.applies(System.currentTimeMillis())
                    Column(verticalArrangement = Arrangement.spacedBy(8.dp)) {
                        HorizontalDivider(color = palette.panelBorder)
                        if (!event.reviewed) Text(if (en) "New" else "Нова подія",
                            color = palette.warn, fontWeight = FontWeight.SemiBold, fontSize = 12.sp)
                        Text(app?.name ?: key.pkg, fontWeight = FontWeight.SemiBold)
                        Text("${date.format(Date(event.time))} • ${key.link.displayName(en)}",
                            color = palette.muted, fontSize = 12.sp)
                        if (event.compound) CompoundNote(en)
                        ChangeDetails(event.changes, en)
                        Text(event.explanationInput(en).basic(), color = palette.muted, fontSize = 13.sp)
                        GlassActionButton(if (en) "Explain on device" else "Пояснити на пристрої",
                            onClick = { selected = event })
                        if (app != null) TextButton(onClick = {
                            BehaviorStore.review(event)
                            details(key.pkg)
                        }) { Text(if (en) "App details and rules" else "Деталі й правила програми") }
                        if (!event.reviewed) TextButton(onClick = { BehaviorStore.review(event) }) {
                            Text(if (en) "Mark reviewed" else "Позначити переглянутою")
                        }
                        if (expected) {
                            val until = minOf(event.time + RETENTION_MS, requireNotNull(event.expectedFrom) + FEEDBACK_MS)
                            Text((if (en) "Expected until " else "Очікувана до ") + date.format(Date(until)),
                                color = palette.mint, fontSize = 12.sp)
                        }
                        TextButton(onClick = { BehaviorStore.review(event, !expected) }) {
                            Text(if (expected) {
                                if (en) "Undo feedback" else "Скасувати позначку"
                            } else if (en) "Expected activity" else "Очікувана активність")
                        }
                    }
                }
            }
        },
        dismissButton = {
            if (unread > 0) TextButton(onClick = { BehaviorStore.review() }) {
                Text(if (en) "Mark all reviewed" else "Усе переглянуто")
            }
        },
        confirmButton = { TextButton(onClick = close) { Text(if (en) "Close" else "Закрити") } }
    )
}
