package uk.org.netscope.live

import android.content.res.Resources
import androidx.compose.foundation.*
import androidx.compose.foundation.gestures.*
import androidx.compose.foundation.layout.*
import androidx.compose.material3.*
import androidx.compose.runtime.*
import androidx.compose.ui.Modifier
import androidx.compose.ui.Alignment
import androidx.compose.ui.geometry.Offset
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.input.pointer.pointerInput
import androidx.compose.ui.semantics.CustomAccessibilityAction
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.customActions
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.unit.*
import androidx.compose.ui.window.Dialog
import androidx.compose.ui.window.DialogProperties
import uk.org.netscope.GlassCard
import uk.org.netscope.LocalNetScopePalette
import kotlin.math.*

internal fun eventName(type: EventType, en: Boolean) = when (type) {
    EventType.START -> if (en) "Start" else "Старт"
    EventType.STOP -> if (en) "Stop" else "Зупинка"
    EventType.QUICK -> if (en) "Quick check" else "Швидка оцінка"
    EventType.SPEED -> if (en) "Speed test" else "Тест швидкості"
    EventType.NETWORK -> if (en) "Network change" else "Зміна мережі"
    EventType.FIREWALL -> if (en) "Firewall on" else "Фаєрвол увімкнено"
}

@Composable
internal fun ReliabilitySummary(line: Timeline, r: Resources) {
    val en = r.configuration.locales[0].language == "en"
    val p = LocalNetScopePalette.current
    GlassCard(padding=12.dp) {
        Text(if (en) "Score based on up to 60 recent checks" else "Оцінка за останніми перевірками (до 60)", color=p.muted, fontSize=13.sp)
        @Composable fun row(label: String, value: Double?) {
            Row(horizontalArrangement=Arrangement.spacedBy(8.dp)) {
                Text(label, Modifier.weight(1f))
                Text(value?.let { number(it,r)+" %" } ?: "—")
            }
        }
        row(if (en) "Available while monitored" else "Доступність під час вимірювань", line.availability)
        row(if (en) "Window coverage" else "Покриття періоду", line.coverage)
        row(if (en) "Without measurements" else "Без вимірювань", 100-line.coverage)
        HorizontalDivider(color=p.panelBorder)
        Text(if (en) "Measured time · available includes degraded" else "Виміряний час · погіршення входить у доступність", color=p.muted,fontSize=13.sp)
        val measured = 100-line.states[Health.INACTIVE.ordinal]
        for (h in Health.entries.dropLast(1)) {
            row(r.getString(healthLabel(h)), if (measured > 0) line.states[h.ordinal]*100/measured else null)
        }
    }
}

@Composable
internal fun PairPlot(key: Metric, chart: State<ChartWindow?>, r: Resources, compact: Boolean,
                      cursor: MutableState<Long?>, full: Boolean = false) {
    val window = chart.value ?: return
    val line = window.line
    val en = r.configuration.locales[0].language == "en"
    val p = LocalNetScopePalette.current
    val title = when (key) {
        Metric.ROUTER_RTT -> if (en) "TCP latency" else "Затримка TCP"
        Metric.ROUTER_JITTER -> if (en) "Jitter" else "Джитер"
        Metric.ROUTER_LOSS -> if (en) "Failed TCP probes" else "Невдалі TCP-проби"
        else -> if (en) "Estimated lag" else "Розрахунковий лаг"
    }
    val unit = if (key == Metric.ROUTER_LOSS) "%" else if (en) "ms" else "мс"
    val a = line.lines[key]
    val b = line.lines[Metric.entries[key.ordinal+1]]
    val ceiling = ceil(max(a?.max ?: 0.0,b?.max ?: 0.0)).coerceAtLeast(1.0)
    val selected = cursor.value?.takeIf { it in line.start..line.end }
    val time = selected ?: line.end
    val slot = time / line.step
    fun sample(series: Series?) = series?.points?.lastOrNull { it.time / line.step == slot }?.value
    val local = sample(a)
    val net = sample(b)
    var expand by remember { mutableStateOf(false) }
    if (expand) Dialog(onDismissRequest={ expand=false }, properties=DialogProperties(usePlatformDefaultWidth=false)) {
        Surface(Modifier.fillMaxSize(),color=p.background) {
            Column(Modifier.safeDrawingPadding().verticalScroll(rememberScrollState()).padding(12.dp)) {
                TextButton(onClick={ expand=false }) { Text(if (en) "Close" else "Закрити") }
                PairPlot(key,chart,r,false,cursor,true)
            }
        }
    }
    GlassCard(padding=12.dp) {
        Row(verticalAlignment=Alignment.CenterVertically) {
            Text("$title · $unit",Modifier.weight(1f))
            if (!full) TextButton(onClick={ expand=true }) { Text(if (en) "Expand" else "Розгорнути") }
        }
        Row(Modifier.fillMaxWidth(),horizontalArrangement=Arrangement.SpaceBetween) {
            Text((if (en) "Router " else "Роутер ") + (local?.let { number(it,r) } ?: "—"),color=p.cyan)
            Text((if (en) "Internet " else "Інтернет ") + (net?.let { number(it,r) } ?: "—"),color=p.mint)
        }
        if (line.step > 1) Text((if (en) "Average over " else "Середнє за ") + line.step + (if (en) " s" else " с"), color=p.secondary,fontSize=14.sp)
        if (a == null && key == Metric.ROUTER_RTT)
            Text(if (en) "No gateway response or local access" else "Немає відповіді шлюзу або локального доступу",color=p.muted,fontSize=13.sp)
        if (!compact && (a != null || b != null)) {
            val latest by rememberUpdatedState(line)
            fun select(x: Float, width: Int) {
                cursor.value = latest.start + ((latest.end-latest.start)*(x/width).coerceIn(0f,1f)).roundToLong()
            }
            val height = if (full) (uk.org.netscope.LocalLayout.current.height * .48f).dp else 116.dp
            Row {
                Column(Modifier.height(height).width(48.dp),verticalArrangement=Arrangement.SpaceBetween) {
                    Text(number(ceiling,r),color=p.secondary,fontSize=14.sp)
                    Text("0",color=p.secondary,fontSize=14.sp)
                }
                Canvas(Modifier.weight(1f).height(height).padding(vertical=8.dp,horizontal=4.dp)
                    .semantics {
                        val rVal = local?.let { number(it, r) + " $unit" } ?: "—"
                        val iVal = net?.let { number(it, r) + " $unit" } ?: "—"
                        val tStr = clockLabel(max(line.start, slot * line.step), true)
                        contentDescription = if (en) "$title at $tStr: Router $rVal, Internet $iVal"
                            else "$title о $tStr: Роутер $rVal, Інтернет $iVal"
                        customActions = listOf(
                            CustomAccessibilityAction(if (en) "Earlier interval" else "Попередній інтервал") {
                                val next = ((selected ?: line.end) - line.step).coerceAtLeast(line.start)
                                cursor.value = next
                                true
                            },
                            CustomAccessibilityAction(if (en) "Latest interval" else "До останніх даних") {
                                cursor.value = null
                                true
                            }
                        )
                    }
                    .pointerInput(Unit) { detectTapGestures { select(it.x,size.width) } }
                    .pointerInput(Unit) { detectHorizontalDragGestures { change,_ -> select(change.position.x,size.width) } }) {
                    fun x(t: Long) = size.width * (t-line.start)/(line.end-line.start)
                    for (i in 0..2) {
                        val y=size.height*i/2
                        drawLine(p.panelBorder,Offset(0f,y),Offset(size.width,y),1.dp.toPx())
                    }
                    fun vertical(t: Long,c: Color) = drawLine(c,Offset(x(t),0f),Offset(x(t),size.height),1.dp.toPx())
                    line.events.forEach { vertical(it.time,p.warn.copy(alpha=.6f)) }
                    fun plot(series: Series?, tint: Color) {
                        var previous: Offset? = null
                        var lastSlot = Long.MIN_VALUE
                        for (point in series?.points.orEmpty()) {
                            val bucket = point.time / line.step
                            val pos = Offset(x(max(line.start,bucket*line.step)),size.height*(1-point.value/ceiling).toFloat())
                            if (bucket == lastSlot+1) drawLine(tint,previous!!,pos,1.8.dp.toPx())
                            else drawCircle(tint,2.dp.toPx(),pos)
                            if (bucket == slot) drawCircle(tint,3.dp.toPx(),pos)
                            previous=pos
                            lastSlot=bucket
                        }
                    }
                    plot(a,p.cyan)
                    plot(b,p.mint)
                    if (selected != null) vertical(max(line.start,slot*line.step),p.onSurface)
                }
            }
            Row(Modifier.fillMaxWidth(),horizontalArrangement=Arrangement.SpaceBetween) {
                Text(window.left,fontSize=14.sp,color=p.secondary)
                if (selected != null) Text(clockLabel(max(line.start,slot*line.step),true),fontSize=13.sp)
                Text(window.right,fontSize=14.sp,color=p.secondary)
            }
            if (selected != null) TextButton(onClick={cursor.value=null}) { Text(if (en) "Latest" else "До останніх даних") }
            val event = line.events.lastOrNull { selected == null || it.time/line.step == slot }
            if (event != null) Text(clockLabel(event.time,true)+" · "+eventName(event.type,en),color=p.warn,fontSize=14.sp)
            if (key == Metric.ROUTER_RTT && local != null && net != null && local >= 50 && net >= 50)
                Text(if (en) "Both readings are high. Check the local link first. Cause uncertain."
                    else "Обидві затримки високі. Варто перевірити локальну мережу. Причину не встановлено.", fontSize=13.sp)
            if (key == Metric.ROUTER_LAG) Text(if (en) "Latency + twice the jitter + penalty for failed probes" else "Затримка + подвійний джитер + штраф за невдалі проби",color=p.muted,fontSize=13.sp)
            if (full) for ((name,series) in listOf((if (en) "Router" else "Роутер") to a,(if (en) "Internet" else "Інтернет") to b)) {
                if (series != null) Text(name + (if (en) " · min / avg / max   " else " · мін / сер / макс   ") +
                    listOf(series.min,series.avg,series.max).joinToString(" / ") { number(it,r) })
            }
        }
    }
}
