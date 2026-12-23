package uk.org.netscope.live

import android.content.res.Resources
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
import androidx.compose.ui.draw.drawWithCache
import androidx.compose.ui.semantics.contentDescription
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

internal fun number(v: Double,r: Resources): String {
    if (abs(v)>=100 || v==v.roundToInt().toDouble()) return v.roundToInt().toString()
    return String.format(r.configuration.locales[0],"%.1f",v)
}
internal fun clockLabel(t: Long, seconds: Boolean) = android.text.format.DateFormat.format(
    if (seconds) "HH:mm:ss" else "HH:mm",System.currentTimeMillis()-android.os.SystemClock.elapsedRealtime()+1000*t).toString()
internal fun healthLabel(h: Health) = when(h) {
    Health.ONLINE -> R.string.live_online
    Health.DEGRADED -> R.string.live_degraded
    Health.OFFLINE -> R.string.live_offline
    Health.UNRESPONSIVE -> R.string.live_unresponsive
    Health.INACTIVE -> R.string.live_inactive
}
@Composable
internal fun scoreColor(v: Double?): Color {
    val p=LocalNetScopePalette.current
    return when {
        v==null -> p.muted
        v>=75 -> p.mint
        v>=25 -> p.warn
        else -> MaterialTheme.colorScheme.error
    }
}

@Composable
internal fun Gauge(state: LiveState,r: Resources,help: () -> Unit) {
    val p=LocalNetScopePalette.current
    val score=state.scores[Metric.LIVE]
    val tint=scoreColor(score)
    val progress = animateFloatAsState(score?.toFloat() ?: 0f,
        if (LocalReducedMotion.current) snap() else tween(240, easing=SignalEase),label="score")
    val displayed by remember(progress) { derivedStateOf { progress.value.roundToInt() } }
    GlassCard(padding=12.dp) {
        Row(verticalAlignment=Alignment.CenterVertically) {
            Text(r.getString(R.string.live_score),Modifier.weight(1f),fontWeight=FontWeight.Medium)
            TextButton(onClick=help, modifier=Modifier.semantics { contentDescription = r.getString(R.string.live_help) + ": " + r.getString(R.string.live_score) }) { Text("?") }
        }
        Box(Modifier.size(120.dp).align(Alignment.CenterHorizontally),contentAlignment=Alignment.Center) {
            Canvas(Modifier.fillMaxSize().padding(8.dp)) {
                val stroke=Stroke(8.dp.toPx(),cap=StrokeCap.Round)
                drawArc(p.panelTop,135f,270f,false,style=stroke)
                drawArc(tint,135f,progress.value*2.7f,false,style=stroke)
            }
            Text(if (score==null) "--" else displayed.toString(),color=tint,fontSize=36.sp,fontWeight=FontWeight.Medium)
        }
        Row(Modifier.fillMaxWidth(),horizontalArrangement=Arrangement.SpaceEvenly) {
            listOf(Metric.RESPONSE,Metric.RELIABILITY,Metric.SPEED).forEach { key ->
                val value=state.scores[key]
                val color=scoreColor(value)
                Column(Modifier.weight(1f),horizontalAlignment=Alignment.CenterHorizontally) {
                    Text(value?.roundToInt()?.toString() ?: "—",color=if (value != null && value < 75) color else p.onSurface,
                        fontWeight=FontWeight.Medium,fontSize=20.sp)
                    Text(r.getString(if (key==Metric.RESPONSE) R.string.live_response else if (key==Metric.SPEED)
                        R.string.live_speed else R.string.live_reliability),fontSize=12.sp,color=p.secondary)
                }
            }
        }
        state.importedSpeed?.let { source ->
            val prefix = if (r.configuration.locales[0].language == "en") "Speed test" else "Спідтест"
            Text("$prefix · ${clockLabel(source.measuredAt,true)}   ↓ ${number(source.down,r)}   ↑ ${number(source.up,r)} ${r.getString(R.string.live_mbps)}",
                color=p.secondary,fontSize=13.sp,modifier=Modifier.align(Alignment.CenterHorizontally))
        }
        val sec=((state.timeline?.end ?: 0)-state.since).coerceAtLeast(0)
        Text(r.getString(healthLabel(state.health))+if (state.running) " · %02d:%02d:%02d".format(sec/3600,sec/60%60,sec%60) else "",
            Modifier.align(Alignment.CenterHorizontally),color=if (state.health==Health.ONLINE) p.mint else if (state.running) p.warn else p.muted)
    }
}
private val titles = listOf(R.string.live_score,R.string.live_rel_score,R.string.live_speed_score,R.string.live_response,
    R.string.live_router_lag,R.string.live_internet_lag,R.string.live_router_rtt,R.string.live_internet_rtt,
    R.string.live_router_jitter,R.string.live_internet_jitter,R.string.live_router_loss,R.string.live_internet_loss,
    R.string.live_ttfb,R.string.live_download,R.string.live_upload,R.string.live_down_score,R.string.live_up_score,
    R.string.live_signal,R.string.live_tx,R.string.live_rx,R.string.live_cell)

internal class ChartWindow(val line: Timeline) {
    val left = clockLabel(line.start,line.step==1)
    val right = clockLabel(line.end,line.step==1)
}

@Composable
internal fun MetricChartCard(key: Metric,chart: State<ChartWindow?>,r: Resources,compact: Boolean) {
    val p=LocalNetScopePalette.current
    val unit=when(key) {
        Metric.DOWNLOAD,Metric.UPLOAD,Metric.TX,Metric.RX -> r.getString(R.string.live_mbps)
        Metric.WIFI,Metric.CELL -> r.getString(R.string.live_dbm)
        Metric.ROUTER_LOSS,Metric.INTERNET_LOSS -> "%"
        Metric.LIVE,Metric.SPEED,Metric.RELIABILITY,Metric.DOWN_SCORE,Metric.UP_SCORE,Metric.RESPONSE -> ""
        else -> r.getString(R.string.live_ms)
    }
    val tint=when(key) {
        Metric.UPLOAD,Metric.UP_SCORE,Metric.TX -> p.violet
        Metric.ROUTER_LAG,Metric.ROUTER_LOSS,Metric.ROUTER_JITTER,Metric.ROUTER_RTT -> p.cyan
        Metric.RELIABILITY,Metric.SPEED -> p.secondary
        else -> p.mint
    }
    val shape = androidx.compose.foundation.shape.RoundedCornerShape(16.dp)
    Column(Modifier.fillMaxWidth().background(p.panel,shape).border(1.dp,p.panelBorder,shape)
        .padding(12.dp),verticalArrangement=Arrangement.spacedBy(4.dp)) {
        Text(r.getString(titles[key.ordinal]),fontSize=14.sp,fontWeight=FontWeight.Medium)
        val series = chart.value?.line?.lines?.get(key)
        if (series == null) {
            Text(r.getString(R.string.live_empty), color=p.muted)
        } else if (series.points.size == 1 && key in Metric.DOWNLOAD..Metric.UP_SCORE) {
            Text(number(series.latest,r)+" "+unit+" · "+clockLabel(series.points.first().time,true))
        } else if (compact) {
            val latest = chart.value?.line?.lines?.get(key)?.latest
            Text(latest?.let { number(it,r) } ?: "--",fontWeight=FontWeight.Medium,fontSize=24.sp)
            if (unit.isNotEmpty()) Text(unit,fontSize=12.sp,color=p.muted)
        } else {
            MetricPlot(key,chart,r,unit,tint)
        }
    }
}

private fun labels(series: Series?, r: Resources) = listOf(
    R.string.live_avg to series?.avg, R.string.live_min to series?.min, R.string.live_max to series?.max
).map { (id,value) -> r.getString(id)+" "+(value?.let { number(it,r) } ?: "--") }

// Keep text and geometry in one fixed-size draw node. Live samples invalidate
// the display list, without measuring the entire lazy item on each update.
@Composable
private fun MetricPlot(key: Metric, chart: State<ChartWindow?>, r: Resources, unit: String, tint: Color) {
    val palette = LocalNetScopePalette.current
    val density = androidx.compose.ui.platform.LocalDensity.current
    val height = with(density) { (if (key == Metric.LIVE) 132.sp else 108.sp).toDp() }
    val empty = r.getString(R.string.live_empty)
    val latest = r.getString(R.string.live_latest)
    val discrete = key in Metric.DOWNLOAD..Metric.UP_SCORE
    val paint = remember { android.graphics.Paint(android.graphics.Paint.ANTI_ALIAS_FLAG) }
    val mono = remember { android.graphics.Typeface.MONOSPACE }
    val reading = remember { android.graphics.Typeface.create("sans-serif-medium", android.graphics.Typeface.NORMAL) }
    val dashes = remember { PathEffect.dashPathEffect(floatArrayOf(6f,6f)) }
    Spacer(Modifier.fillMaxWidth().height(height).semantics {
        val data = chart.value?.line?.lines?.get(key)
        contentDescription = if (data==null) empty else
            "$latest ${number(data.latest,r)} $unit, "+labels(data,r).joinToString()
    }.drawWithCache {
        val window = chart.value
        val line = window?.line
        val data = line?.lines?.get(key)
        val stats = labels(data,r)
        val value = data?.let { number(it.latest,r) } ?: "--"
        val width = size.width
        val h = size.height
        val gap = 4.dp.toPx()
        val top = when {
            unit.isEmpty() -> 100.0
            data == null -> 1.0
            data.min >= 0 -> max(1.0,ceil(data.max))
            else -> ceil(data.max)
        }
        val bottom = if (data==null || unit.isEmpty() || unit=="%") 0.0 else min(top-1,floor(data.min))
        val high = number(top,r)
        val low = number(bottom,r)
        val start = width*.32f
        paint.textSize = 14.sp.toPx()
        paint.typeface = mono
        val left = start + min(width*.16f,max(paint.measureText(high),paint.measureText(low))) + gap
        val right = width-gap
        val y0 = h*.065f
        val y1 = h*.59f
        val grid = Path()
        val markers = Path()
        val path = Path()
        val dots = Path()
        var endpoint: Offset? = null
        if (line!=null && data!=null) {
            fun x(t: Long) = left+(right-left)*(t-line.start).toFloat()/(line.end-line.start)
            for (i in 0..2) {
                val y = y0+(y1-y0)*i/2
                grid.moveTo(left,y)
                grid.lineTo(right,y)
            }
            for (event in line.events) {
                val at=x(event.time)
                markers.moveTo(at,y0)
                markers.lineTo(at,y1)
            }
            var last = line.start-line.step-1
            for (pt in data.points) {
                val px=x(pt.time)
                val py=y0+(y1-y0)*((top-pt.value)/(top-bottom)).toFloat()
                if (discrete || pt.time-last>line.step) {
                    path.moveTo(px,py)
                    dots.addOval(androidx.compose.ui.geometry.Rect(Offset(px,py),2.dp.toPx()))
                } else path.lineTo(px,py)
                if (!discrete && key == Metric.LIVE) endpoint = Offset(px, py)
                last=pt.time
            }
        }
        val axis = Stroke(0f)
        val dashed = Stroke(1.dp.toPx(),pathEffect=dashes)
        val stroke = Stroke(if (key == Metric.LIVE) 2.dp.toPx() else 1.5.dp.toPx(),join=StrokeJoin.Round)
        onDrawBehind {
            val canvas = drawContext.canvas.nativeCanvas
            fun label(text: String, x: Float, baseline: Float, font: Int, available: Float,
                      align: android.graphics.Paint.Align = android.graphics.Paint.Align.LEFT, bold: Boolean=false) {
                paint.color = (if (bold) palette.onSurface else palette.secondary).toArgb()
                paint.textAlign = align
                paint.typeface = if (bold) reading else mono
                paint.textSize = font.sp.toPx()
                val measured = paint.measureText(text)
                if (measured>available) paint.textSize *= available/measured
                canvas.drawText(text,x,baseline*h,paint)
            }
            label(latest,0f,.16f,13,start-gap)
            label(value,0f,.47f,if (key == Metric.LIVE) 32 else 24,start-gap,bold=true)
            label(unit,0f,.68f,12,start-gap)
            val endAlign = android.graphics.Paint.Align.RIGHT
            if (data!=null) {
                drawPath(grid,palette.panelBorder,style=axis)
                drawPath(markers,palette.warn,style=dashed)
                drawPath(path,tint,style=stroke)
                drawPath(dots,tint)
                endpoint?.let { drawCircle(tint, 3.dp.toPx(), it) }
                label(high,start,.1f,14,left-start-gap)
                label(low,start,.62f,14,left-start-gap)
                label(window.left,start,.79f,14,(width-start)/2-gap)
                label(window.right,width,.79f,14,(width-start)/2-gap,endAlign)
            } else label(empty,start,.4f,12,width-start)
            label(stats[0],0f,.98f,13,width/3-gap)
            label(stats[1],width/2,.98f,13,width/3-gap,android.graphics.Paint.Align.CENTER)
            label(stats[2],width,.98f,13,width/3-gap,endAlign)
        }
    })
}

@Composable
internal fun RadioTimeline(link: LinkInfo,line: Timeline?,r: Resources) {
    val p=LocalNetScopePalette.current
    val names=mapOf("ssid" to R.string.live_ssid,"bssid" to R.string.live_bssid,"channel" to R.string.live_channel,
        "band" to R.string.live_band,"phy" to R.string.live_phy,"operator" to R.string.live_operator,"type" to R.string.live_type)
    GlassCard {
        for ((key,value) in link.tags) {
            Text(r.getString(names.getValue(key))+" · "+(value ?: r.getString(R.string.live_unknown))+
                if (key=="band" && value!=null) " "+r.getString(R.string.live_ghz) else "",fontSize=13.sp)
            if (line!=null) Canvas(Modifier.fillMaxWidth().height(5.dp)) {
                drawRect(p.panelTop)
                val unit=size.width/(line.end-line.start+1)
                var last:String?=null
                var alt=false
                for ((t,v) in line.tags[key].orEmpty()) {
                    if (v==null) continue
                    if (last!=null && last!=v) alt=!alt
                    last=v
                    val x=(t-line.start)*unit
                    drawRect(if (alt) p.cyan else p.mint,Offset(x,0f),androidx.compose.ui.geometry.Size(min(size.width-x,unit*line.step),size.height))
                }
            }
        }
    }
}

