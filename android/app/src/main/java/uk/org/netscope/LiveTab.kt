package uk.org.netscope.live

import android.content.res.Resources
import androidx.compose.ui.draw.clip
import android.net.NetworkCapabilities
import android.os.Build
import androidx.compose.animation.core.*
import androidx.compose.foundation.*
import androidx.compose.foundation.layout.*
import androidx.compose.foundation.lazy.*
import androidx.compose.material3.*
import androidx.compose.runtime.*
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.ui.*
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.heading
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.geometry.Offset
import androidx.compose.ui.graphics.*
import androidx.compose.ui.graphics.drawscope.Stroke
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.*
import androidx.lifecycle.compose.*
import kotlinx.coroutines.*
import kotlinx.coroutines.flow.first
import uk.org.netscope.*
import uk.org.netscope.R
import kotlin.math.*

@Composable
internal fun LiveTab(engine: LiveMonitorEngine, res: Resources, base: String, firewall: Boolean,
    busy: Boolean, list: LazyListState, modifier: Modifier, disable: () -> Unit, restore: () -> Unit) {
    val live = engine.state.collectAsStateWithLifecycle()
    // Keep the lazy list structure independent of samples and progress ticks.
    val running by remember(live) { derivedStateOf { live.value.running } }
    val testing by remember(live) { derivedStateOf { live.value.testing } }
    val transportId by remember(live) { derivedStateOf { live.value.link.transport } }
    val events by remember(live) { derivedStateOf { live.value.timeline?.events.orEmpty() } }
    // All visible cards share the same time labels. Read the data in each
    // card so that scrolling doesn't rebuild the series or the label strings.
    val chart = remember(live) {
        derivedStateOf {
            live.value.timeline?.let { ChartWindow(it) }
        }
    }
    val en = res.configuration.locales[0].language == "en"
    val hasData by remember(live) { derivedStateOf { !live.value.timeline?.lines.isNullOrEmpty() } }
    val p = LocalNetScopePalette.current
    val s = { id: Int -> res.getString(id) }
    val prefs = AppPrefs.get(androidx.compose.ui.platform.LocalContext.current)
    var window by rememberSaveable { mutableStateOf(Window.entries.firstOrNull { it.name == prefs.liveWindow } ?: Window.NOW) }
    var compact by rememberSaveable { mutableStateOf(prefs.liveCompact) }
    var details by rememberSaveable { mutableStateOf(false) }
    var dialog by remember { mutableIntStateOf(0) }
    var waiting by remember { mutableStateOf(false) }
    var failed by remember { mutableStateOf(false) }
    val scope = rememberCoroutineScope()
    var pending by remember { mutableStateOf<Job?>(null) }
    LifecycleStartEffect(engine) {
        engine.select(window)
        onStopOrDispose {
            pending?.cancel()
            waiting = false
            dialog = 0
            engine.stop()
        }
    }
    LaunchedEffect(firewall,busy) {
        if (busy) engine.stop(R.string.live_busy)
    }
    if (dialog != 0) {
        val confirm = dialog == R.string.live_disable
        val budget = dialog == R.string.live_budget
        AlertDialog(onDismissRequest={ dialog=0 },
            title={ Text(s(if (confirm) dialog else if (budget) R.string.live_test else R.string.live_help)) },
            text={ Column {
                Text(s(if (confirm) R.string.live_risk else dialog))
                if (budget) listOf(SpeedTestMode.ECO, SpeedTestMode.QUICK, SpeedTestMode.ADAPTIVE).forEach { mode ->
                    TextButton(onClick={ dialog=0; engine.test(mode) }) { Text(res.getString(R.string.live_mib,mode.capMiB)) }
                }
            } },
            confirmButton={ TextButton(onClick={
                dialog=0
                if (confirm && !busy) {
                    waiting=true
                    pending=scope.launch {
                        try {
                            disable()
                            withTimeout(5000) { Firewall.state.first { !it.active } }
                            engine.markFirewallStopped()
                            // Resume on the next main-loop turn after Firewall.finish closes the TUN.
                            yield()
                            engine.start(base)
                        } catch (_: TimeoutCancellationException) { failed=true }
                        catch (e: CancellationException) { throw e }
                        catch (_: Exception) { failed=true }
                        finally { waiting=false }
                    }
                }
            }) { Text(s(if (confirm) R.string.live_confirm else if (budget) R.string.live_cancel else R.string.live_ok)) } },
            dismissButton={ if (confirm) TextButton(onClick={ dialog=0 }) { Text(s(R.string.live_cancel)) } })
    }
    val wifi = transportId == NetworkCapabilities.TRANSPORT_WIFI
    val cell = transportId == NetworkCapabilities.TRANSPORT_CELLULAR
    val transport = s(when {
        wifi -> R.string.live_wifi
        cell -> R.string.live_mobile
        transportId == NetworkCapabilities.TRANSPORT_ETHERNET -> R.string.live_ethernet
        else -> R.string.live_none
    })
    val label = s(when {
        waiting -> R.string.live_waiting
        testing -> R.string.live_checking
        running -> R.string.live_active
        busy -> R.string.live_busy
        else -> R.string.live_idle
    })
    val cursor = remember(window) { mutableStateOf<Long?>(null) }
    Column(modifier,horizontalAlignment=Alignment.CenterHorizontally) {
        LazyColumn(state=list,modifier=Modifier.widthIn(max=820.dp).weight(1f).fillMaxWidth(),
            contentPadding=PaddingValues(16.dp,4.dp,16.dp,20.dp),verticalArrangement=Arrangement.spacedBy(8.dp)) {
            item {
                Row(verticalAlignment=Alignment.CenterVertically) {
                    Text(s(R.string.live_title),Modifier.weight(1f),fontSize=22.sp,fontWeight=FontWeight.Medium)
                    TextButton(onClick={ compact=!compact; prefs.liveCompact=compact }) { Text(s(if (compact) R.string.live_charts else R.string.live_compact)) }
                }
                val names = listOf(R.string.live_now,R.string.live_five,R.string.live_hour,R.string.live_day)
                Choices(names.map { s(it) }, window.ordinal) { index ->
                    val selected = Window.entries[index]
                    window = selected
                    prefs.liveWindow = selected.name
                    engine.select(selected)
                }
            }
            item {
                val state = live.value
                val link = state.link
                val id = state.identity
                val provider = id?.isp ?: id?.organization
                GlassCard(padding=12.dp) {
                    Text(listOfNotNull(Build.MODEL,transport.takeIf { state.running }).joinToString(" · "),fontWeight=FontWeight.Medium)
                    Text(s(if (firewall) R.string.live_on else R.string.live_off),color=if (firewall) p.mint else if (engine.stoppedFirewall) p.warn else p.muted)
                    if (state.running) {
                        Text(listOfNotNull(s(healthLabel(state.health)),provider ?: link.gateway?.hostAddress).joinToString(" · "))
                        TextButton(onClick={ details=!details }) { Text(s(R.string.live_details)+if (details) " −" else " +") }
                        if (details) {
                            listOf(R.string.live_address to link.ip,R.string.live_gateway to link.gateway?.hostAddress,
                                R.string.live_dns to link.dns.ifBlank { null },R.string.live_public to id?.ip,
                                R.string.live_provider to listOfNotNull(provider,id?.asn?.let { "AS$it" }).joinToString(" · ").ifBlank { null })
                                .forEach { (key,v) -> Text(s(key)+"  "+(v ?: "—"),fontSize=13.sp) }
                        }
                    }
                    if (!state.running) Text(label,color=p.secondary,fontSize=14.sp)
                    if (!state.running) Text(s(R.string.live_privacy),fontSize=13.sp,color=p.muted)
                    (if (failed) R.string.live_error else state.message)?.let { Text(s(it),color=p.warn) }
                    if (!state.running) Button(enabled=!waiting && !busy,onClick={
                        failed=false
                        when {
                            Firewall.state.value.active -> dialog=R.string.live_disable
                            else -> engine.start(base)
                        }
                    },modifier=Modifier.fillMaxWidth().heightIn(min=48.dp),shape=androidx.compose.foundation.shape.RoundedCornerShape(10.dp)) { Text(s(R.string.live_start)) }
                    if (!state.running && engine.stoppedFirewall && !firewall && !waiting) OutlinedButton(onClick={ restore() }) { Text(s(R.string.live_restore)) }
                }
            }
            if (!hasData) {
                item { Text(if (en) "Scores and charts appear after the first measurements" else "Оцінки й графіки з’являться після перших вимірювань", color=p.muted) }
            } else {
                if (running) item { Gauge(live.value,res) { dialog=R.string.live_formula } }
                else item { Text(if (en) "Measurement history" else "Історія вимірювань", color=p.muted) }
                fun heading(name: Int, metric: Metric?=null, help: Int?=null) {
                    item { Row(verticalAlignment=Alignment.CenterVertically) {
                        Text(s(name),Modifier.weight(1f).semantics { heading() },fontSize=18.sp,fontWeight=FontWeight.Medium)
                        if (metric != null) live.value.scores[metric]?.let {
                            Text(it.roundToInt().toString() + " / 100",color=scoreColor(it),fontWeight=FontWeight.Medium)
                        }
                        if (help != null) TextButton(
                            onClick={ dialog=help },
                            modifier=Modifier.semantics { contentDescription = s(R.string.live_help) + ": " + s(name) }
                        ) { Text("?") }
                    } }
                }
                fun cards(metrics: List<Metric>) {
                    // One lazy item per small group keeps adjacent graphs together on
                    // direction changes without precomposing the rest of the dashboard.
                    items(metrics.chunked(if (compact) 4 else 3), key={ it.first() },
                        contentType = { "metrics" }) { group ->
                        Column(verticalArrangement=Arrangement.spacedBy(8.dp)) {
                            if (!compact) {
                                group.forEach { MetricChartCard(it,chart,res,false) }
                            } else for (row in group.chunked(2)) {
                                Row(horizontalArrangement=Arrangement.spacedBy(8.dp)) {
                                    row.forEach { m -> Box(Modifier.weight(1f)) { MetricChartCard(m,chart,res,true) } }
                                }
                            }
                        }
                    }
                }
                heading(R.string.live_overview)
                cards(listOf(Metric.LIVE,Metric.RELIABILITY,Metric.SPEED))
                heading(R.string.live_response,Metric.RESPONSE,R.string.live_probe_help)
                items(listOf(Metric.ROUTER_RTT, Metric.ROUTER_JITTER, Metric.ROUTER_LOSS, Metric.ROUTER_LAG),
                    key = { it }) { key -> PairPlot(key,chart,res,compact,cursor) }
                heading(R.string.live_internet)
                cards(listOf(Metric.TTFB))
                heading(R.string.live_reliability,Metric.RELIABILITY)
                item {
                    val line = live.value.timeline
                    if (line != null) ReliabilitySummary(line,res)
                }
                heading(R.string.live_speed,Metric.SPEED,R.string.live_speed_help)
                item {
                    val state = live.value
                    val enabled=running && !testing && state.link.network!=null && !firewall
                    Column {
                        Row(horizontalArrangement=Arrangement.spacedBy(8.dp)) {
                            Button({ dialog=R.string.live_budget },Modifier.weight(1f),enabled=enabled) { Text(s(R.string.live_test)) }
                            OutlinedButton({ engine.test(null) },Modifier.weight(1f),enabled=enabled) { Text(s(R.string.live_check)) }
                        }
                        if (state.testing) {
                            if (state.progress>0) LinearProgressIndicator(progress={state.progress},modifier=Modifier.fillMaxWidth())
                            else LinearProgressIndicator(Modifier.fillMaxWidth())
                        }
                        Text(s(R.string.live_hint),color=p.muted,fontSize=12.sp)
                    }
                }
                cards(listOf(Metric.DOWNLOAD,Metric.UPLOAD,Metric.DOWN_SCORE,Metric.UP_SCORE))
                if (wifi || cell) {
                    heading(if (wifi) R.string.live_wifi else R.string.live_mobile)
                    cards(if (wifi) listOf(Metric.WIFI,Metric.TX,Metric.RX) else listOf(Metric.CELL))
                    item { RadioTimeline(live.value.link,live.value.timeline,res) }
                }
                if (events.isNotEmpty()) {
                    heading(R.string.live_events)
                    items(events.asReversed()) { e ->
                        Text(clockLabel(e.time,true)+"  "+eventName(e.type,en),color=p.muted,fontSize=13.sp)
                    }
                }
            }
        }
        if (running) Row(Modifier.widthIn(max=820.dp).fillMaxWidth().padding(horizontal=16.dp),
            verticalAlignment=Alignment.CenterVertically) {
            Text(label,Modifier.weight(1f),fontSize=13.sp,color=p.mint)
            OutlinedButton(onClick={
                engine.stop()
                scope.launch { list.scrollToItem(0) }
            }) { Text(s(R.string.live_stop)) }
        }
    }
}

