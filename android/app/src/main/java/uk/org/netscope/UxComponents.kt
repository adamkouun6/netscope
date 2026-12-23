package uk.org.netscope

import androidx.compose.ui.semantics.*
import androidx.compose.foundation.focusable
import androidx.compose.ui.input.key.*
import androidx.compose.animation.*
import androidx.compose.animation.core.*
import androidx.compose.foundation.Canvas
import androidx.compose.foundation.background
import androidx.compose.foundation.clickable
import androidx.compose.foundation.gestures.detectHorizontalDragGestures
import androidx.compose.foundation.gestures.detectTapGestures
import androidx.compose.foundation.horizontalScroll
import androidx.compose.foundation.verticalScroll
import androidx.compose.foundation.layout.*
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.items
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.border
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.filled.*
import androidx.compose.material.icons.automirrored.filled.List
import androidx.compose.material.icons.automirrored.filled.KeyboardArrowRight
import androidx.compose.material.icons.filled.Close
import androidx.compose.material.icons.filled.Lock
import androidx.compose.material.icons.outlined.Lock
import androidx.compose.material.icons.filled.Search
import androidx.compose.material3.*
import androidx.compose.runtime.*
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.focus.onFocusChanged
import androidx.compose.ui.draw.drawBehind
import androidx.compose.ui.geometry.CornerRadius
import androidx.compose.ui.geometry.Offset
import androidx.compose.ui.geometry.Size
import androidx.compose.ui.graphics.*
import androidx.compose.ui.graphics.drawscope.Stroke
import androidx.compose.ui.input.pointer.pointerInput
import androidx.compose.ui.layout.onSizeChanged
import androidx.compose.ui.text.TextStyle
import androidx.compose.ui.text.font.FontFamily
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.IntOffset
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import kotlinx.coroutines.delay
import kotlinx.coroutines.launch
import kotlin.math.roundToInt

/**
 * Hero Firewall Shield Card with:
 * - Hold-to-Stop (~480ms) with rising haptic ramp when active (prevents accidental tap-off)
 * - 1-tap enable when inactive
 * - Integrated Snooze 5 / 15 / 60 min capsule + live countdown
 */
@Composable
fun HoldToPowerShieldCard(
    pickApps: Boolean,
    active: Boolean,
    standby: Boolean,
    snoozeUntilMs: Long,
    lockdownActive: Boolean,
    eyebrow: String,
    title: String,
    subtitle: String,
    isEn: Boolean,
    onStartOrPick: () -> Unit,
    onStop: () -> Unit,
    onSnooze: (Int) -> Unit,
    onResumeFromSnooze: () -> Unit,
    modifier: Modifier = Modifier
) {
    val palette = LocalNetScopePalette.current
    val sensory = LocalSensory.current
    val scope = rememberCoroutineScope()

    var holdProgress by remember { mutableFloatStateOf(0f) }
    var nowMs by remember { mutableLongStateOf(android.os.SystemClock.elapsedRealtime()) }
    val isSnoozed = snoozeUntilMs > nowMs

    LaunchedEffect(snoozeUntilMs) {
        while (snoozeUntilMs > android.os.SystemClock.elapsedRealtime()) {
            nowMs = android.os.SystemClock.elapsedRealtime()
            delay(1000L)
        }
        nowMs = android.os.SystemClock.elapsedRealtime()
    }

    val activate: () -> Unit = {
        when { isSnoozed -> onResumeFromSnooze(); active -> onStop(); else -> onStartOrPick() }
    }

    var buttonFocused by remember { mutableStateOf(false) }
    val accentColor = when {
        lockdownActive -> palette.warn
        isSnoozed -> palette.warn
        active && !standby -> palette.mint
        active && standby -> palette.cyan
        else -> palette.muted
    }

    val shape = RoundedCornerShape(16.dp)
    Column(
        modifier = modifier
            .fillMaxWidth()
            .clip(shape)
            .background(palette.panel)
            .border(1.dp, palette.panelBorder, shape)
            .padding(16.dp),
        verticalArrangement = Arrangement.spacedBy(12.dp)
    ) {
        Column(verticalArrangement = Arrangement.spacedBy(4.dp)) {
            Row(verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                Box(Modifier.size(8.dp).background(accentColor, CircleShape))
                Text(eyebrow, color = accentColor, fontSize = 13.sp, fontWeight = FontWeight.Medium)
            }
            Text(title, color = palette.onSurface, fontSize = 24.sp, lineHeight = 28.sp, fontWeight = FontWeight.Medium)
            if (subtitle.isNotEmpty()) Text(subtitle, color = palette.secondary, fontSize = 14.sp, lineHeight = 20.sp)
        }
        Box(Modifier.fillMaxWidth()) {
            // Hold-to-Stop when active (480ms ramp), 1-tap start when off
            val btnLabel = when {
                isSnoozed -> if (isEn) "Resume" else "Відновити"
                active -> if (holdProgress > 0.05f) "${(holdProgress * 100).roundToInt()}%" else if (isEn) "Hold to stop" else "Стоп — утримати"
                pickApps -> if (isEn) "Pick apps" else "Вибрати програми"
                else -> if (isEn) "Enable" else "Увімкнути"
            }

            Box(
                modifier = Modifier
                    .fillMaxWidth()
                    .onFocusChanged { buttonFocused = it.isFocused }
                    .clip(RoundedCornerShape(10.dp))
                    .background(if (active && !isSnoozed) palette.panelTop else palette.mint)
                    .border(if (buttonFocused) 2.dp else 1.dp, when {
                        buttonFocused -> palette.onSurface
                        active && !isSnoozed -> palette.panelBorder
                        else -> Color.Transparent
                    }, RoundedCornerShape(10.dp))
                    .drawBehind {
                        if (holdProgress > 0f) {
                            drawRect(
                                color = palette.warn.copy(alpha = 0.35f),
                                size = Size(size.width * holdProgress, size.height)
                            )
                        }
                    }
                    .semantics {
                        role = Role.Button
                        contentDescription = when {
                            isSnoozed -> if (isEn) "Resume firewall" else "Відновити фаєрвол"
                            active -> if (isEn) "Stop firewall" else "Зупинити фаєрвол"
                            else -> btnLabel
                        }
                        onClick {
                            activate()
                            true
                        }
                    }
                    .onKeyEvent { event ->
                        if (event.key != Key.Enter && event.key != Key.DirectionCenter && event.key != Key.Spacebar) false
                        else {
                            if (event.type == KeyEventType.KeyUp) activate()
                            true
                        }
                    }
                    .focusable()
                    .pointerInput(active, isSnoozed, pickApps) {
                        detectTapGestures(
                            onPress = {
                                if (!active || isSnoozed) {
                                    if (tryAwaitRelease()) {
                                        if (isSnoozed) {
                                            sensory?.fire(SensoryEvent.POWER_ON)
                                            onResumeFromSnooze()
                                        } else {
                                            sensory?.fire(SensoryEvent.POWER_ON)
                                            onStartOrPick()
                                        }
                                    }
                                } else {
                                    var completed = false
                                    val job = scope.launch {
                                        val steps = 12
                                        for (i in 1..steps) {
                                            delay(40L)
                                            holdProgress = i.toFloat() / steps
                                            if (i % 3 == 0) sensory?.fire(SensoryEvent.RATCHET, progress = holdProgress)
                                        }
                                        completed = true
                                        sensory?.fire(SensoryEvent.POWER_OFF)
                                        onStop()
                                        holdProgress = 0f
                                    }
                                    tryAwaitRelease()
                                    if (!completed) {
                                        job.cancel()
                                        holdProgress = 0f
                                        sensory?.fire(SensoryEvent.CLOCK_TICK)
                                    }
                                }
                            }
                        )
                    }
                    .heightIn(min = 48.dp)
                    .padding(horizontal = 16.dp, vertical = 12.dp),
                contentAlignment = Alignment.Center
            ) {
                Text(
                    btnLabel,
                    color = if (!active || isSnoozed) palette.onAccent else if (holdProgress > 0.2f) palette.warn else palette.onSurface,
                    fontSize = 14.sp,
                    fontWeight = FontWeight.Medium,
                    style = TextStyle(fontFeatureSettings = "tnum")
                )
            }
        }

        // Snooze capsule row when Firewall is active
        if (active) {
            FlowRow(
                modifier = Modifier.fillMaxWidth(),
                maxItemsInEachRow = if (LocalLayout.current.font >= 1.2f) 1 else 2,
                horizontalArrangement = Arrangement.SpaceBetween,
                verticalArrangement = Arrangement.spacedBy(8.dp),
                itemVerticalAlignment = Alignment.CenterVertically
            ) {
                if (isSnoozed) {
                    val leftSec = ((snoozeUntilMs - nowMs) / 1000L).coerceAtLeast(0L)
                    val mm = leftSec / 60
                    val ss = leftSec % 60
                    Text(
                        (if (isEn) "Paused • auto-resume in " else "Пауза • автоповернення через ") +
                            "%02d:%02d".format(mm, ss),
                        color = palette.warn,
                        fontSize = 12.sp,
                        fontWeight = FontWeight.Medium,
                        style = TextStyle(fontFeatureSettings = "tnum")
                    )
                } else {
                    Text(
                        if (isEn) "Pause protection" else "Тимчасова пауза",
                        color = palette.muted,
                        fontSize = 12.sp
                    )
                    FlowRow(horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                        listOf(5, 15, 60).forEach { mins ->
                            val label = if (isEn) "${mins}m" else "$mins хв"
                            val desc = if (isEn) "Pause protection for $mins minutes" else "Призупинити захист на $mins хв"
                            Box(
                                Modifier
                                    .heightIn(min = 48.dp)
                                    .widthIn(min = 48.dp)
                                    .clip(RoundedCornerShape(8.dp))
                                    .border(1.dp, palette.panelBorder, RoundedCornerShape(8.dp))
                                    .semantics { contentDescription = desc }
                                    .clickable(role = Role.Button) {
                                        sensory?.fire(SensoryEvent.CONFIRM)
                                        onSnooze(mins)
                                    }
                                    .padding(horizontal = 12.dp, vertical = 12.dp),
                                contentAlignment = Alignment.Center
                            ) {
                                Text(
                                    label,
                                    color = palette.onSurface,
                                    fontSize = 12.sp,
                                    fontWeight = FontWeight.Medium,
                                    style = TextStyle(fontFeatureSettings = "tnum")
                                )
                            }
                        }
                    }
                }
            }
        }
    }
}

/**
 * Protection profiles, one tap each.
 */
@Composable
fun QuickPresetsRow(
    activePreset: String,
    isEn: Boolean,
    onSelectPreset: (String) -> Unit
) {
    val palette = LocalNetScopePalette.current
    val sensory = LocalSensory.current
    val presets = if (isEn) {
        listOf("normal" to "Normal", "monitor" to "Monitor all", "no_wifi" to "Block Wi-Fi", "wifi_only" to "Wi-Fi only", "strict" to "Strict")
    } else {
        listOf("normal" to "Звичайний", "monitor" to "Моніторинг", "no_wifi" to "Блок Wi-Fi", "wifi_only" to "Тільки Wi-Fi", "strict" to "Суворий")
    }

    BoxWithConstraints(Modifier.fillMaxWidth()) {
        val available = maxWidth.value / androidx.compose.ui.platform.LocalDensity.current.fontScale
        val columns = when {
            available >= 540 -> 5
            available >= 320 -> 3
            available >= 212 -> 2
            else -> 1
        }
        FlowRow(maxItemsInEachRow = columns, modifier = Modifier.fillMaxWidth(),
            horizontalArrangement = Arrangement.spacedBy(8.dp), verticalArrangement = Arrangement.spacedBy(8.dp)) {
            presets.forEach { (id, label) ->
                val current = activePreset == id
                val shape = RoundedCornerShape(8.dp)
                Box(
                    Modifier.weight(1f).heightIn(min = 48.dp).clip(shape)
                        .background(if (current) palette.mintDeep else palette.panel)
                        .border(1.dp, if (current) palette.mint.copy(alpha = .32f) else palette.panelBorder, shape)
                        .semantics { selected = current }
                        .clickable(role = Role.RadioButton) {
                            sensory?.fire(SensoryEvent.CONFIRM)
                            onSelectPreset(id)
                        }.padding(8.dp),
                    contentAlignment = Alignment.Center
                ) {
                    Text(label, color = if (current) palette.mint else palette.secondary,
                        fontSize = 13.sp, fontWeight = if (current) FontWeight.Medium else FontWeight.Normal,
                        textAlign = androidx.compose.ui.text.style.TextAlign.Center)
                }
            }
        }
    }
}

/**
 * Single compact row combining Period (24h/7d/30d) + Transport (All/Wi-Fi/Cell) without duplication.
 */
@Composable
fun CompactFilterBar(
    period: Period,
    transport: Transport,
    isEn: Boolean,
    onPeriod: (Period) -> Unit,
    onTransport: (Transport) -> Unit
) {
    val palette = LocalNetScopePalette.current
    val sensory = LocalSensory.current
    val pShort = if (isEn) listOf("Today", "7d", "30d") else listOf("Сьогодні", "7д", "30д")
    val tShort = if (isEn) listOf("All", "Wi-Fi", "Cell") else listOf("Усі", "Wi-Fi", "Моб.")

    BoxWithConstraints(Modifier.fillMaxWidth()) {
        val twoRows = maxWidth.value < 335 * androidx.compose.ui.platform.LocalDensity.current.fontScale
        val periods: @Composable () -> Unit = {
            Choices(pShort, period.ordinal) { sensory?.fire(SensoryEvent.CLOCK_TICK); onPeriod(Period.entries[it]) }
        }
        val networks: @Composable () -> Unit = {
            Choices(tShort, transport.ordinal) { sensory?.fire(SensoryEvent.CLOCK_TICK); onTransport(Transport.entries[it]) }
        }
        Column(Modifier.border(1.dp, palette.panelBorder, RoundedCornerShape(12.dp))) {
            if (twoRows) {
                periods()
                networks()
            } else Row {
                Box(Modifier.weight(1f)) { periods() }
                Box(Modifier.weight(1f)) { networks() }
            }
        }
    }
}

/**
 * Live Bezier Oscilloscope fed by real 1-second TrafficStats deltas (Download emerald + Upload violet)
 * with interactive magnetic finger scrubbing + CLOCK_TICK haptics.
 */
@Composable
fun LiveOscilloscopeCard(
    samples: List<LiveSpeedSample>,

    isEn: Boolean
) {
    val palette = LocalNetScopePalette.current
    val sensory = LocalSensory.current
    var scrubIdx by remember { mutableIntStateOf(-1) }

    val latest = samples.lastOrNull() ?: LiveSpeedSample(0L, 0L)
    val inspected = if (scrubIdx in samples.indices) samples[scrubIdx] else latest
    val maxBps = (samples.maxOfOrNull { maxOf(it.rxBps, it.txBps) } ?: 0L).coerceAtLeast(32_768L)
    val linePath = remember { Path() }
    val fillPath = remember { Path() }

    GlassCard {
        TransferReadings(inspected.rxBps, inspected.txBps, isEn, perSecond = true)

        Canvas(
            modifier = Modifier
                .fillMaxWidth()
                .height(if (LocalLayout.current.tallCharts) 144.dp else 88.dp)
                .semantics {
                    val downStr = bytes(inspected.rxBps, isEn) + if (isEn) "/s" else "/с"
                    val upStr = bytes(inspected.txBps, isEn) + if (isEn) "/s" else "/с"
                    val at = if (scrubIdx in samples.indices) "-${samples.size - 1 - scrubIdx}s" else (if (isEn) "now" else "зараз")
                    contentDescription = if (isEn) "Live speed chart ($at): download $downStr, upload $upStr"
                        else "Графік швидкості ($at): отримання $downStr, надсилання $upStr"
                    customActions = buildList {
                        if (samples.isNotEmpty()) {
                            add(CustomAccessibilityAction(if (isEn) "Previous second" else "Попередня секунда") {
                                scrubIdx = if (scrubIdx <= 0) samples.lastIndex else scrubIdx - 1
                                true
                            })
                            add(CustomAccessibilityAction(if (isEn) "Latest reading" else "Остання точка") {
                                scrubIdx = -1
                                true
                            })
                        }
                    }
                }
                .pointerInput(samples.size) {
                    detectHorizontalDragGestures(
                        onDragEnd = { scrubIdx = -1 },
                        onDragCancel = { scrubIdx = -1 },
                        onHorizontalDrag = { change, _ ->
                            change.consume()
                            if (samples.isEmpty()) return@detectHorizontalDragGestures
                            val n = samples.size
                            val idx = ((change.position.x / size.width.coerceAtLeast(1)) * (n - 1))
                                .roundToInt().coerceIn(0, n - 1)
                            if (idx != scrubIdx) {
                                scrubIdx = idx
                                val norm = (samples[idx].rxBps.toFloat() / maxBps.toFloat()).coerceIn(0f, 1f)
                                sensory?.fire(SensoryEvent.CLOCK_TICK, progress = norm)
                            }
                        }
                    )
                }
        ) {
            val w = size.width
            val h = size.height
            if (samples.isEmpty()) return@Canvas
            val n = samples.size.coerceAtLeast(2)
            val dx = w / (n - 1).toFloat()

            // Subtle horizontal gridlines
            for (g in 1..2) {
                val y = h * (g / 3f)
                drawLine(palette.onSurface.copy(alpha = 0.06f), Offset(0f, y), Offset(w, y), strokeWidth = 1f)
            }

            fun drawBezier(selector: (LiveSpeedSample) -> Long, color: Color, fillAlpha: Float) {
                linePath.rewind()
                var prevX = 0f
                var prevY = 0f
                for (i in samples.indices) {
                    val ratio = (selector(samples[i]).toFloat() / maxBps.toFloat()).coerceIn(0f, 1f)
                    val curX = i * dx
                    val curY = h - 6f - ratio * (h - 14f)
                    if (i == 0) linePath.moveTo(curX, curY)
                    else {
                        val cx = (prevX + curX) * 0.5f
                        linePath.cubicTo(cx, prevY, cx, curY, curX, curY)
                    }
                    prevX = curX; prevY = curY
                }
                if (fillAlpha > 0f) {
                    fillPath.rewind()
                    fillPath.addPath(linePath)
                    fillPath.lineTo(prevX, h)
                    fillPath.lineTo(0f, h)
                    fillPath.close()
                    drawPath(
                        fillPath,
                        brush = Brush.verticalGradient(listOf(color.copy(alpha = fillAlpha), Color.Transparent))
                    )
                }
                drawPath(linePath, color = color, style = Stroke(width = 2.dp.toPx(), cap = StrokeCap.Round))
            }

            drawBezier({ it.txBps }, palette.violet, 0f)
            drawBezier({ it.rxBps }, palette.mint, 0.14f)

            if (scrubIdx in samples.indices) {
                val x = scrubIdx * dx
                drawLine(palette.onSurface.copy(alpha = 0.16f), Offset(x, 0f), Offset(x, h), strokeWidth = 1.dp.toPx())
                val ratio = (samples[scrubIdx].rxBps.toFloat() / maxBps.toFloat()).coerceIn(0f, 1f)
                val y = h - 6f - ratio * (h - 14f)
                drawCircle(palette.mintBright, radius = 4.dp.toPx(), center = Offset(x, y))
            }
        }

        Text(
            if (scrubIdx >= 0) {
                if (isEn) "Scrubbing -${samples.size - 1 - scrubIdx}s" else "Точка -${samples.size - 1 - scrubIdx} с"
            } else {
                if (isEn) "Drag to inspect a reading" else "Проведіть по графіку, щоб побачити швидкість"
            },
            color = palette.muted,
            fontSize = 12.sp,
            style = TextStyle(fontFeatureSettings = "tnum")
        )
    }
}

/**
 * Emergency Slide-to-Lockdown bar for public Wi-Fi.
 * Dragging triggers ratchet tactile ticks; reaching 92%+ engages Lockdown.
 */
@Composable
fun SlideToLockdownBar(
    lockdownActive: Boolean,
    isEn: Boolean,
    onToggleLockdown: (Boolean) -> Unit
) {
    val palette = LocalNetScopePalette.current
    val sensory = LocalSensory.current
    val handleSpace = with(androidx.compose.ui.platform.LocalDensity.current) { 48.dp.roundToPx() }
    var trackWidthPx by remember { mutableFloatStateOf(1f) }
    var dragX by remember { mutableFloatStateOf(0f) }
    var lastStep by remember { mutableIntStateOf(0) }

    val borderColor = if (lockdownActive) palette.warn.copy(alpha = 0.4f) else palette.panelBorder

    Box(
        modifier = Modifier
            .fillMaxWidth()
            .heightIn(min = 52.dp)
            .clip(RoundedCornerShape(16.dp))
            .background(if (lockdownActive) palette.warnBg else palette.panel)
            .border(1.dp, borderColor, RoundedCornerShape(16.dp))
            .semantics {
                if (!lockdownActive) {
                    role = Role.Button
                    contentDescription = if (isEn) "Review network isolation" else "Переглянути умови ізоляції мережі"
                    onClick { onToggleLockdown(true); true }
                }
            }
            .onKeyEvent {
                if (!lockdownActive && it.key == Key.Enter && it.type == KeyEventType.KeyUp) {
                    onToggleLockdown(true)
                    true
                } else false
            }
            .focusable(enabled = !lockdownActive)
            .onSizeChanged { trackWidthPx = (it.width - handleSpace).coerceAtLeast(1).toFloat() }
            .padding(4.dp),
        contentAlignment = Alignment.CenterStart
    ) {
        if (lockdownActive) {
            Row(
                Modifier
                    .fillMaxSize()
                    .clickable {
                        sensory?.fire(SensoryEvent.POWER_ON)
                        onToggleLockdown(false)
                    }
                    .padding(horizontal = 12.dp),
                verticalAlignment = Alignment.CenterVertically,
                horizontalArrangement = Arrangement.SpaceBetween
            ) {
                Row(verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                    Icon(Icons.Default.Lock, null, tint = palette.warn, modifier = Modifier.size(16.dp))
                    Text(
                        if (isEn) "Isolation profile" else "Профіль ізоляції",
                        color = palette.warn,
                        fontSize = 14.sp,
                        fontWeight = FontWeight.Medium
                    )
                }
                Text(
                    if (isEn) "Unlock" else "Зняти",
                    color = palette.onSurface,
                    fontSize = 14.sp,
                    fontWeight = FontWeight.Medium
                )
            }
        } else {
            // Track fill during drag
            val progress = (dragX / trackWidthPx).coerceIn(0f, 1f)
            Box(
                Modifier
                    .fillMaxHeight()
                    .fillMaxWidth(progress)
                    .clip(RoundedCornerShape(12.dp))
                    .background(palette.onSurface.copy(alpha = 0.06f))
            )
            Text(
                if (isEn) "Slide right to isolate" else "Потягніть вправо для ізоляції мережі",
                color = palette.secondary,
                fontSize = 14.sp,
                modifier = Modifier.align(Alignment.CenterStart).padding(start = 56.dp, end = 12.dp)
            )
            Box(
                modifier = Modifier
                    .offset { IntOffset(dragX.roundToInt(), 0) }
                    .size(44.dp)
                    .clip(RoundedCornerShape(12.dp))
                    .background(palette.panelTop)
                    .border(1.dp, palette.panelBorder, RoundedCornerShape(12.dp))
                    .pointerInput(Unit) {
                        detectHorizontalDragGestures(
                            onDragEnd = {
                                val p = (dragX / trackWidthPx).coerceIn(0f, 1f)
                                if (p >= 0.88f) {
                                    sensory?.fire(SensoryEvent.HEAVY_CLICK)
                                    onToggleLockdown(true)
                                }
                                dragX = 0f
                                lastStep = 0
                            },
                            onDragCancel = { dragX = 0f; lastStep = 0 },
                            onHorizontalDrag = { change, amt ->
                                change.consume()
                                dragX = (dragX + amt).coerceIn(0f, trackWidthPx)
                                val p = dragX / trackWidthPx
                                val step = (p * 6).toInt()
                                if (step != lastStep) {
                                    lastStep = step
                                    sensory?.fire(SensoryEvent.RATCHET, progress = p)
                                }
                            }
                        )
                    },
                contentAlignment = Alignment.Center
            ) {
                Icon(Icons.Outlined.Lock, null, tint = palette.onSurface.copy(alpha = 0.72f), modifier = Modifier.size(18.dp))
            }
        }
    }
}

/**
 * Global Quick Command Bar Overlay (Команди) accessible from any screen.
 */
@Composable
fun QuickCommandOverlay(
    visible: Boolean,
    apps: List<Program>,
    isEn: Boolean,
    firewallActive: Boolean,
    onRefresh: () -> Unit,
    onReset: (() -> Unit)?,
    lockdownActive: Boolean,
    isSilent: Boolean,
    onDismiss: () -> Unit,
    onStartFirewall: () -> Unit,
    onSnooze15: () -> Unit,
    onOpenJournal: () -> Unit,
    onOpenSpeedtest: () -> Unit,
    onToggleLockdown: () -> Unit,
    onToggleSilent: () -> Unit,
    onPickApp: (Program) -> Unit
) {
    val palette = LocalNetScopePalette.current
    val sensory = LocalSensory.current
    var query by remember { mutableStateOf("") }

    LaunchedEffect(visible) { if (!visible) query = "" }

    if (visible) androidx.compose.ui.window.Dialog(
        onDismissRequest = onDismiss,
        properties = androidx.compose.ui.window.DialogProperties(usePlatformDefaultWidth = false)
    ) {
        Box(
            modifier = Modifier
                .fillMaxSize()
                .background(Color.Black.copy(alpha = 0.78f))
                .clickable(onClick = onDismiss)
                .padding(horizontal = 16.dp, vertical = 64.dp),
            contentAlignment = Alignment.TopCenter
        ) {
            Column(
                modifier = Modifier
                    .fillMaxWidth()
                    .widthIn(max = 520.dp)
                    .clip(RoundedCornerShape(16.dp))
                    .background(palette.navGlass)
                    .border(1.dp, palette.panelBorder, RoundedCornerShape(16.dp))
                    .clickable(enabled = false) {}
                    .padding(16.dp),
                verticalArrangement = Arrangement.spacedBy(12.dp)
            ) {
                Row(verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                    Icon(Icons.Default.Search, null, tint = palette.mint, modifier = Modifier.size(18.dp))
                    OutlinedTextField(
                        value = query,
                        onValueChange = { query = it },
                        singleLine = true,
                        modifier = Modifier.weight(1f),
                        placeholder = {
                            Text(
                                if (isEn) "App or action" else "Програма або дія",
                                color = palette.muted,
                                fontSize = 13.sp
                            )
                        },
                        shape = RoundedCornerShape(12.dp),
                        colors = OutlinedTextFieldDefaults.colors(
                            unfocusedContainerColor = Color.Transparent,
                            focusedContainerColor = Color.Transparent,
                            unfocusedBorderColor = palette.onSurface.copy(alpha = 0.14f),
                            focusedBorderColor = palette.mint.copy(alpha = 0.55f)
                        )
                    )
                    IconButton(onClick = onDismiss) {
                        Icon(Icons.Default.Close, if (isEn) "Close" else "Закрити", tint = palette.muted)
                    }
                }

                // Quick actions
                if (query.isBlank()) {
                    Text(
                        if (isEn) "Quick actions" else "Швидкі дії",
                        color = palette.muted,
                        fontFamily = FontFamily.Monospace,
                        fontSize = 11.sp
                    )
                    val actions = buildList {
                        if (firewallActive) {
                            add((if (isEn) "Pause protection 15 min" else "Пауза захисту на 15 хв") to onSnooze15)
                        } else {
                            add((if (isEn) "Enable Firewall" else "Увімкнути фаєрвол") to onStartFirewall)
                        }
                        if (onReset != null) add((if (isEn) "Reset all app rules" else "Скинути всі правила програм") to onReset)
                        add((if (isEn) "Refresh statistics" else "Оновити статистику") to onRefresh)
                        add((if (isEn) "Open Connection Journal" else "Відкрити Журнал з’єднань") to onOpenJournal)
                        add((if (isEn) "Open Speedtest" else "Відкрити спідтест") to onOpenSpeedtest)
                        add(
                            (if (lockdownActive) (if (isEn) "Disable network isolation" else "Зняти ізоляцію мережі")
                            else (if (isEn) "Network isolation (Wi-Fi + Cell)" else "Ізоляція мережі (Wi-Fi + Моб.)")) to onToggleLockdown
                        )
                        add(
                            (if (isSilent) (if (isEn) "Enable haptic feedback" else "Увімкнути тактильний відгук")
                            else (if (isEn) "Switch to Silent mode" else "Увімкнути режим тиші")) to onToggleSilent
                        )
                    }
                    Column(Modifier.verticalScroll(rememberScrollState()), verticalArrangement = Arrangement.spacedBy(8.dp)) {
                    actions.forEach { (label, action) ->
                        Row(
                            Modifier
                                .fillMaxWidth()
                                .clip(RoundedCornerShape(12.dp))
                                .border(1.dp, palette.onSurface.copy(alpha = 0.12f), RoundedCornerShape(12.dp))
                                .clickable {
                                    sensory?.fire(SensoryEvent.CONFIRM)
                                    action()
                                    onDismiss()
                                }
                                .padding(horizontal = 12.dp, vertical = 12.dp),
                            verticalAlignment = Alignment.CenterVertically
                        ) {
                            val icon = when (action) {
                                onOpenJournal -> Icons.AutoMirrored.Filled.List
                                onRefresh -> Icons.Default.Refresh
                                onOpenSpeedtest -> Icons.Default.PlayArrow
                                onToggleSilent -> Icons.Default.Settings
                                onReset -> Icons.Default.Delete
                                onSnooze15 -> Icons.Default.DateRange
                                else -> Icons.Default.Lock
                            }
                            Icon(icon, null, Modifier.size(20.dp), tint = palette.muted)
                            Spacer(Modifier.width(12.dp))
                            Text(label, color = palette.onSurface, fontSize = 13.sp, fontWeight = FontWeight.Medium)
                        }
                    }
                    }
                } else {
                    val found = apps.filter { it.name.contains(query, true) || it.pkg.contains(query, true) }.take(8)
                    LazyColumn(modifier = Modifier.heightIn(max = 260.dp)) {
                        items(found, key = { it.pkg }) { app ->
                            Row(
                                Modifier
                                    .fillMaxWidth()
                                    .clickable {
                                        sensory?.fire(SensoryEvent.CLOCK_TICK)
                                        onPickApp(app)
                                        onDismiss()
                                    }
                                    .padding(vertical = 8.dp, horizontal = 4.dp),
                                verticalAlignment = Alignment.CenterVertically
                            ) {
                                Column(Modifier.weight(1f)) {
                                    Text(app.name, color = palette.onSurface, fontWeight = FontWeight.SemiBold, fontSize = 13.sp)
                                    Text(app.pkg, color = palette.muted, fontFamily = FontFamily.Monospace, fontSize = 11.sp, maxLines = 1, overflow = TextOverflow.Ellipsis)
                                }
                                Text("→", color = palette.mint, fontWeight = FontWeight.SemiBold)
                            }
                            HorizontalDivider(color = palette.onSurface.copy(alpha = 0.08f), thickness = 0.6.dp)
                        }
                    }
                }
            }
        }
    }
}

/**
 * 4-second Undo Snackbar with animated linear progress bar.
 */
@Composable
fun UndoSnackbarBanner(
    message: String?,
    undoLabel: String,
    onUndo: () -> Unit,
    onDismiss: () -> Unit,
    modifier: Modifier = Modifier
) {
    val palette = LocalNetScopePalette.current
    val context = androidx.compose.ui.platform.LocalContext.current
    val reduced = LocalReducedMotion.current
    val progress = remember { Animatable(1f) }
    val timeoutMs = remember(context) {
        val am = context.getSystemService(android.view.accessibility.AccessibilityManager::class.java)
        am?.getRecommendedTimeoutMillis(
            4000,
            android.view.accessibility.AccessibilityManager.FLAG_CONTENT_TEXT or
                android.view.accessibility.AccessibilityManager.FLAG_CONTENT_CONTROLS
        )?.coerceIn(4000, 30_000) ?: 4000
    }

    LaunchedEffect(message) {
        if (message != null) {
            progress.snapTo(1f)
            if (reduced) {
                delay(timeoutMs.toLong())
                progress.snapTo(0f)
            } else {
                progress.animateTo(0f, tween(timeoutMs, easing = LinearEasing))
            }
            onDismiss()
        }
    }

    AnimatedVisibility(
        visible = message != null,
        enter = if (reduced) EnterTransition.None else fadeIn() + slideInVertically { it / 2 },
        exit = if (reduced) ExitTransition.None else fadeOut() + slideOutVertically { it / 2 },
        modifier = modifier
    ) {
        Column(
            modifier = Modifier
                .fillMaxWidth()
                .padding(horizontal = 16.dp)
                .semantics { liveRegion = LiveRegionMode.Polite }
                .clip(RoundedCornerShape(12.dp))
                .background(palette.navGlass)
                .border(1.dp, palette.mint.copy(alpha = 0.45f), RoundedCornerShape(12.dp))
                .padding(horizontal = 16.dp, vertical = 12.dp),
            verticalArrangement = Arrangement.spacedBy(8.dp)
        ) {
            Row(
                Modifier.fillMaxWidth(),
                verticalAlignment = Alignment.CenterVertically,
                horizontalArrangement = Arrangement.SpaceBetween
            ) {
                Text(
                    message.orEmpty(),
                    color = palette.onSurface,
                    fontSize = 12.sp,
                    maxLines = 2,
                    overflow = TextOverflow.Ellipsis,
                    modifier = Modifier.weight(1f)
                )
                Spacer(Modifier.width(8.dp))
                Box(
                    modifier = Modifier
                        .heightIn(min = 48.dp)
                        .clip(RoundedCornerShape(8.dp))
                        .background(palette.mintDeep)
                        .clickable(role = Role.Button, onClick = onUndo)
                        .padding(horizontal = 14.dp, vertical = 10.dp),
                    contentAlignment = Alignment.Center
                ) {
                    Text(
                        undoLabel,
                        color = palette.mintBright,
                        fontSize = 12.sp,
                        fontWeight = FontWeight.SemiBold
                    )
                }
            }
            Box(
                Modifier
                    .fillMaxWidth()
                    .height(2.dp)
                    .clip(RoundedCornerShape(99.dp))
                    .background(palette.onSurface.copy(alpha = 0.12f))
            ) {
                Box(
                    Modifier
                        .fillMaxHeight()
                        .fillMaxWidth(progress.value)
                        .background(palette.mint)
                )
            }
        }
    }
}

@Composable
internal fun TransferReadings(down: Long, up: Long, isEn: Boolean, perSecond: Boolean = false) {
    val p = LocalNetScopePalette.current
    val suffix = if (!perSecond) "" else if (isEn) "/s" else "/с"
    FlowRow(Modifier.fillMaxWidth(), horizontalArrangement = Arrangement.spacedBy(12.dp),
        verticalArrangement = Arrangement.spacedBy(4.dp)) {
        for (receive in listOf(true, false)) {
            val value = bytes(if (receive) down else up, isEn) + suffix
            val name = if (receive) (if (isEn) "Download" else "Отримано") else if (isEn) "Upload" else "Надіслано"
            Row(Modifier.weight(1f).clearAndSetSemantics { contentDescription = "$name $value" },
                verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                Text(if (receive) "↓" else "↑", color = if (receive) p.mint else p.violet, fontSize = 18.sp)
                Text(value, color = p.onSurface, fontSize = if (perSecond) 16.sp else 14.sp,
                    fontWeight = FontWeight.Medium, style = TextStyle(fontFeatureSettings = "tnum"))
            }
        }
    }
}

@Composable
private fun StatLink(label: String, value: String, onClick: () -> Unit, modifier: Modifier) {
    val p = LocalNetScopePalette.current
    val sensory = LocalSensory.current
    Column(modifier.clip(RoundedCornerShape(8.dp)).clickable(role = Role.Button) {
        sensory?.fire(SensoryEvent.CLOCK_TICK)
        onClick()
    }.padding(vertical = 4.dp), verticalArrangement = Arrangement.spacedBy(4.dp)) {
        Row(verticalAlignment = Alignment.CenterVertically) {
            Text(label, Modifier.weight(1f), color = p.secondary, fontSize = 13.sp)
            Icon(Icons.AutoMirrored.Filled.KeyboardArrowRight, null, Modifier.size(16.dp), tint = p.muted)
        }
        Text(value, color = p.onSurface, fontSize = 20.sp, lineHeight = 24.sp, fontWeight = FontWeight.Medium)
    }
}

@Composable
fun TrafficSummary(
    sum: Traffic?,
    transport: Transport,
    blockedCount: Long,
    rulesCount: Int,
    totalApps: Int,
    isEn: Boolean,
    onRulesClick: () -> Unit,
    onBlockedClick: () -> Unit = {},
    onGrantUsageClick: (() -> Unit)? = null
) {
    val palette = LocalNetScopePalette.current
    val usage = sum?.let { transport.usage(it) }
    GlassCard {
        if (sum == null || usage == null) {
            Text(if (isEn) "App traffic" else "Трафік програм", fontSize = 16.sp, fontWeight = FontWeight.Medium)
            Text(if (isEn) "Allow access to Android usage data to see traffic for 1, 7 or 30 days"
                else "Дозвольте доступ до статистики Android, щоб бачити трафік за 1, 7 або 30 днів",
                color = palette.secondary, fontSize = 14.sp, lineHeight = 20.sp)
            if (onGrantUsageClick != null) {
                TextButton(onClick = onGrantUsageClick, contentPadding = PaddingValues(0.dp),
                    modifier = Modifier.heightIn(min = 48.dp)) {
                    Text(if (isEn) "Grant access" else "Надати доступ")
                }
            }
        } else {
            val share = if (transport == Transport.BOTH && usage.total > 0)
                (sum.wifi.total.toFloat() / usage.total).coerceIn(0f, 1f) else null
            FlowRow(Modifier.fillMaxWidth(), horizontalArrangement = Arrangement.SpaceBetween) {
                Text(if (isEn) "Traffic volume" else "Обсяг трафіку", color = palette.secondary, fontSize = 14.sp)
                if (share != null) Text("Wi-Fi  ${(share * 100).roundToInt()}%", color = palette.secondary, fontSize = 13.sp)
            }
            Text(bytes(usage.total, isEn), fontSize = 32.sp, lineHeight = 36.sp, fontWeight = FontWeight.Medium)
            TransferReadings(usage.down, usage.up, isEn)
            if (share != null) Box(Modifier.fillMaxWidth().height(4.dp).clip(RoundedCornerShape(2.dp))
                .background(palette.onSurface.copy(alpha = .20f))) {
                Box(Modifier.fillMaxHeight().fillMaxWidth(share).background(palette.mint))
            }
        }
        HorizontalDivider(color = palette.panelBorder)
        FlowRow(Modifier.fillMaxWidth(), maxItemsInEachRow = if (LocalLayout.current.font >= 1.5f) 1 else 2,
            horizontalArrangement = Arrangement.spacedBy(16.dp)) {
            StatLink(if (isEn) "Blocked packets" else "Блокування пакетів",
                compactCount(blockedCount, isEn), onBlockedClick, Modifier.weight(1f))
            StatLink(if (isEn) "App rules" else "Правила програм",
                "$rulesCount / $totalApps", onRulesClick, Modifier.weight(1f))
        }
    }
}

/**
 * Studio 7 Slim 36dp Underlined Sub-Tabs with smooth sliding emerald indicator.
 */
@Composable
fun SlimUnderlinedTabs(
    labels: List<String>,
    selectedIndex: Int,
    onSelect: (Int) -> Unit
) {
    val palette = LocalNetScopePalette.current
    val sensory = LocalSensory.current
    var rowWidthPx by remember { mutableFloatStateOf(1f) }
    val count = labels.size.coerceAtLeast(1)
    val tabWidthPx = rowWidthPx / count
    val indicatorOffset by animateFloatAsState(
        targetValue = selectedIndex * tabWidthPx,
        animationSpec = if (LocalReducedMotion.current) snap() else tween(180, easing = SignalEase),
        label = "tabUnderline"
    )

    Column(
        Modifier
            .fillMaxWidth()
            .onSizeChanged { rowWidthPx = it.width.coerceAtLeast(1).toFloat() }
    ) {
        Row(
            Modifier.fillMaxWidth().heightIn(min = 48.dp),
            verticalAlignment = Alignment.CenterVertically
        ) {
            labels.forEachIndexed { i, lbl ->
                val picked = i == selectedIndex
                Box(
                    Modifier
                        .weight(1f)
                        .heightIn(min = 48.dp)
                        .semantics { selected = picked }
                        .clickable(role = Role.Tab) {
                            sensory?.fire(SensoryEvent.CLOCK_TICK)
                            onSelect(i)
                        }
                        .padding(horizontal = 4.dp, vertical = 8.dp),
                    contentAlignment = Alignment.Center
                ) {
                    Text(
                        lbl,
                        color = if (picked) palette.mintBright else palette.muted,
                        fontSize = 12.sp,
                        fontWeight = if (picked) FontWeight.SemiBold else FontWeight.Medium,
                        maxLines = 1,
                        overflow = TextOverflow.Ellipsis
                    )
                }
            }
        }
        Box(
            Modifier
                .fillMaxWidth()
                .height(2.dp)
                .background(palette.onSurface.copy(alpha = 0.08f))
        ) {
            Box(
                Modifier
                    .offset { IntOffset(indicatorOffset.roundToInt(), 0) }
                    .fillMaxWidth(1f / count)
                    .fillMaxHeight()
                    .clip(RoundedCornerShape(99.dp))
                    .background(palette.mint)
            )
        }
    }
}

/**
 * Subtle Shimmer skeleton shown briefly during manual refresh.
 */
@Composable
fun ShimmerRefreshStrip() {
    val palette = LocalNetScopePalette.current
    val reduced = LocalReducedMotion.current
    val progress = remember { Animatable(0f) }
    LaunchedEffect(reduced) {
        if (reduced) progress.snapTo(1f)
        else progress.animateTo(1f, tween(420, easing = SignalEase))
    }
    Box(Modifier.fillMaxWidth().height(3.dp).drawBehind {
        drawRect(palette.mint, size = size.copy(width = size.width * progress.value))
    })
}
