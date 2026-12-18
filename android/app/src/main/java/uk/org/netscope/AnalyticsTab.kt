package uk.org.netscope

import androidx.compose.foundation.layout.*
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.verticalScroll
import androidx.compose.material3.*
import androidx.compose.runtime.*
import androidx.compose.ui.Modifier
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import androidx.lifecycle.compose.collectAsStateWithLifecycle

@Composable
internal fun AnalyticsTab(data: Snapshot, en: Boolean, scrollable: Boolean = true, open: () -> Unit) {
    val p = LocalNetScopePalette.current
    val enabled by BehaviorStore.enabled.collectAsStateWithLifecycle()
    val profiles by BehaviorStore.profiles.collectAsStateWithLifecycle()
    val events by BehaviorStore.alerts.collectAsStateWithLifecycle()
    val active by BehaviorStore.eligible.collectAsStateWithLifecycle()
    val current = profiles.filterKeys { data.installs[it.pkg] == it.installed }
    val ready = current.values.count { it.samples.size >= WARMUP }
    val colMod = if (scrollable) {
        Modifier.fillMaxSize().padding(horizontal = 16.dp).verticalScroll(rememberScrollState()).padding(bottom = 12.dp)
    } else {
        Modifier.fillMaxWidth()
    }
    Column(colMod, verticalArrangement = Arrangement.spacedBy(12.dp)) {
        BehaviorSettings(en)
        GlassCard {
            Text(if (en) "Behavior profiles" else "Профілі поведінки", fontWeight = FontWeight.SemiBold, fontSize = 17.sp)
            if (!enabled) Text(if (en) "Enable adaptive analysis above." else "Увімкніть адаптивний аналіз вище.", color = p.muted)
            else {
                Text(if (en) "Monitoring ${active.size} apps • $ready of ${current.size} profiles ready"
                    else "Під аналізом — ${active.size} • Готові профілі — $ready з ${current.size}", color = p.mint)
                Text(if (en) "Combined spikes ${events.count { it.compound }} • Expected ${events.count { it.applies(System.currentTimeMillis()) }}"
                    else "Комбіновані сплески — ${events.count { it.compound }} • Очікувані — ${events.count { it.applies(System.currentTimeMillis()) }}",
                    color = p.muted, fontSize = 13.sp)
                current.entries.sortedByDescending { it.value.samples.lastOrNull()?.time }.take(5).forEach { (key, profile) ->
                    val count = profile.samples.size.coerceAtMost(WARMUP)
                    val name = data.apps.find { it.pkg == key.pkg }?.name ?: key.pkg
                    Text("$name • ${key.link.displayName(en)} • $count/$WARMUP", fontSize = 13.sp, modifier = Modifier.padding(top = 12.dp))
                    LinearProgressIndicator(progress = { count.toFloat() / WARMUP }, modifier = Modifier.fillMaxWidth())
                }
            }
        }
        if (enabled) AlertSummary(en, open)
    }
}
