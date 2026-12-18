package uk.org.netscope

import androidx.compose.foundation.layout.*
import androidx.compose.material3.*
import androidx.compose.runtime.*
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import java.text.DateFormat
import java.util.Date

@Composable
internal fun BehaviorSettings(en: Boolean) {
    val palette = LocalNetScopePalette.current
    val enabled by BehaviorStore.enabled.collectAsState()
    val active by BehaviorStore.eligible.collectAsState()
    var demo by remember { mutableStateOf(false) }
    if (demo) {
        val example = remember {
            BehaviorAlert(ProfileKey("demo", 0L, Link.CELL), 0L,
                listOf(Change(Metric.IDLE_UPLOAD, 350_000, 24_000_000),
                    Change(Metric.FLOWS, 18, 140)), compound = true)
        }
        ExplanationView(example, if (en) "Example • Simulated data" else "Приклад • Умовні дані",
            en, demo = true) { demo = false }
    }
    GlassCard(radius = 16.dp, padding = 16.dp) {
        Row(Modifier.fillMaxWidth(), verticalAlignment = Alignment.CenterVertically) {
            Text(if (en) "Adaptive analysis" else "Адаптивний аналіз",
                Modifier.weight(1f), fontWeight = FontWeight.SemiBold, fontSize = 17.sp)
            Switch(enabled, { BehaviorStore.reset(it) })
        }
        Text(if (en) "For monitored apps, keep traffic and flow counts by network and device activity, up to 100 alerts and your feedback locally for up to 30 days. No addresses or automatic blocking. Disabling analysis or clearing history deletes these data."
            else "Для програм під моніторингом зберігаємо на телефоні обсяги трафіку й кількість потоків за мережею та станом пристрою, до 100 подій і ваші позначки до 30 днів. Без адрес і автоматичного блокування. Вимкнення аналізу або очищення історії видаляє ці дані.",
            color = palette.muted, fontSize = 13.sp)
        TextButton(onClick = { demo = true }) {
            Text(if (en) "Try an example explanation" else "Показати приклад пояснення")
        }
        if (enabled) {
            NotificationOption(en)
            Text(if (en) "Monitoring now: ${active.size} • Apps → app → Full Details"
                else "Зараз під аналізом: ${active.size} • Програми → програма → Усі деталі",
                color = palette.mint, fontSize = 13.sp)
        }
    }
}

@Composable
internal fun BehaviorBadge(pkg: String, installed: Long?, en: Boolean) {
    val profiles by BehaviorStore.profiles.collectAsState()
    if (installed == null || profiles.isEmpty()) return
    val alerts by BehaviorStore.alerts.collectAsState()
    val unusual = remember(profiles, alerts, pkg, installed) {
        Link.entries.any { link ->
            val key = ProfileKey(pkg, installed, link)
            profiles[key]?.finding(key, alerts, System.currentTimeMillis())?.isNotEmpty() == true
        }
    }
    if (unusual) Text(if (en) "Unusual activity" else "Незвична активність",
        color = LocalNetScopePalette.current.warn, fontWeight = FontWeight.SemiBold, fontSize = 11.sp)
}

@Composable
internal fun BehaviorDetails(pkg: String, installed: Long?, en: Boolean) {
    val enabled by BehaviorStore.enabled.collectAsState()
    if (!enabled) return
    val profiles by BehaviorStore.profiles.collectAsState()
    val active by BehaviorStore.eligible.collectAsState()
    val palette = LocalNetScopePalette.current
    HorizontalDivider(color = palette.panelBorder)
    Text(if (en) "Adaptive analysis" else "Адаптивний аналіз", fontWeight = FontWeight.SemiBold)
    val running = active[pkg]?.installed == installed && installed != null
    val alerts by BehaviorStore.alerts.collectAsState()
    Text(when {
        !running && en -> "Paused. Requires active monitoring and a unique app UID."
        !running -> "Немає збору. Потрібен активний моніторинг і окремий UID."
        en -> "Learning from 5-minute intervals with traffic. First comparison on interval 13."
        else -> "Враховуємо 5-хвилинні інтервали з трафіком. Перше порівняння на 13-му."
    }, fontSize = 12.sp, color = palette.muted)
    val contextForUnits = androidx.compose.ui.platform.LocalContext.current
    for (link in Link.entries) {
        val key = ProfileKey(pkg, installed ?: continue, link)
        val profile = profiles[key] ?: if (active[pkg] == key) Profile(emptyList()) else continue
        val samples = profile.samples
        val raw = remember(profile) { profile.changes() }
        val changes = profile.finding(key, alerts, System.currentTimeMillis())
        val network = link.displayName(en)
        val state = when {
            samples.size <= WARMUP -> (if (en) "Learning" else "Навчання") + " ${samples.size}/$WARMUP"
            raw.isEmpty() -> if (en) "No spike" else "Без сплесків"
            changes.isEmpty() -> if (en) "Expected activity" else "Очікувана активність"
            else -> if (en) "Unusual activity" else "Незвична активність"
        }
        Text("$network • $state", color = if (changes.isEmpty()) palette.mint else palette.warn,
            fontWeight = FontWeight.SemiBold, fontSize = 14.sp)
        val last = samples.lastOrNull() ?: continue
        val date = DateFormat.getDateTimeInstance(DateFormat.SHORT, DateFormat.SHORT).format(Date(last.time))
        fun amount(n: Long) = if (en) android.text.format.Formatter.formatShortFileSize(
            // Uses the system locale for units.
            contextForUnits, n) else bytes(n)
        Text("$date • 5 ${if (en) "min" else "хв"}\n↑ ${amount(last.sent)}   ↓ ${amount(last.received)}   ${if (en) "Flows" else "Потоків"} ${last.flows}",
            color = palette.muted, fontSize = 12.sp)
        if (changes.map { it.metric }.intersect(profile.compound).independent()) CompoundNote(en)
        ChangeDetails(changes, en)
        if (changes.isNotEmpty()) Text(if (en) "Sync or updates can cause spikes. Check the app journal."
            else "Можлива синхронізація або оновлення. Перевірте журнал програми.", fontSize = 12.sp)
    }
    HorizontalDivider(color = palette.panelBorder)
}

internal fun Link.displayName(en: Boolean) = if (!en) label else when (this) {
    Link.WIFI -> "Wi-Fi"
    Link.CELL -> "Mobile"
    Link.OTHER -> "Other"
}

@Composable
internal fun CompoundNote(en: Boolean) {
    Text(if (en) "Several indicators rose together" else "Кілька показників зросли одночасно",
        fontSize = 12.sp, color = LocalNetScopePalette.current.mint, fontWeight = FontWeight.SemiBold)
}

@Composable
internal fun ChangeDetails(changes: List<Change>, en: Boolean) {
    val palette = LocalNetScopePalette.current
    val context = androidx.compose.ui.platform.LocalContext.current
    fun amount(n: Long) = if (en) android.text.format.Formatter.formatShortFileSize(context, n) else bytes(n)
    for ((metric, usual, actual) in changes) {
            val label = when (metric) {
                Metric.UPLOAD -> if (en) "Upload" else "Надіслано"
                Metric.DOWNLOAD -> if (en) "Download" else "Отримано"
                Metric.FLOWS -> if (en) "New flows" else "Нові потоки"
                Metric.IDLE_UPLOAD -> if (en) "Upload while device inactive" else "Надіслано під час неактивності пристрою"
            }
            fun value(n: Long) = if (metric == Metric.FLOWS) n.toString() else amount(n)
            Text(label, fontSize = 13.sp)
            Row(Modifier.fillMaxWidth(), horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                Text((if (en) "Now" else "Зараз") + "\n" + value(actual), Modifier.weight(1f), color = palette.warn)
                Text((if (en) "Usual" else "Зазвичай") + "\n" + value(usual), Modifier.weight(1f), color = palette.muted)
            }
    }
}
