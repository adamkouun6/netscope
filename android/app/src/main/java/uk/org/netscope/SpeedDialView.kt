package uk.org.netscope

import androidx.compose.animation.animateColorAsState
import androidx.compose.animation.core.tween
import androidx.compose.foundation.Canvas
import androidx.compose.foundation.background
import androidx.compose.foundation.layout.*
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material3.Text
import androidx.compose.runtime.*
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.graphics.graphicsLayer
import androidx.compose.ui.draw.drawWithCache
import androidx.compose.ui.geometry.Offset
import androidx.compose.ui.graphics.Path
import androidx.compose.ui.graphics.drawscope.Stroke
import androidx.compose.ui.text.font.FontFamily
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import java.util.Locale
import kotlin.math.exp
import kotlin.math.ln
import kotlin.random.Random

private const val STRANDS = 24
private fun strandOffset(index: Int): Float = 2f * index / (STRANDS - 1) - 1f

private class FiberPulse(
    var strand: Int,
    val side: Float,
    var t: Float,
    val speed: Float
)

// Exact Jetpack Compose port of NetScope website SpeedDial (src/components/speed-dial.tsx):
// 24 mirrored cubic Bezier strands on left & right converging to center + 56 data pulses
// flowing inward on Download (emerald) and outward on Upload (violet).
@Composable
fun NetScopeSpeedDial(
    phase: Int,          // 0=idle, 1=connecting, 2=ping, 3=download, 4=upload
    liveMbps: Double,
    idleMs: Double?,
    isEn: Boolean,
    modifier: Modifier = Modifier,
    measured: Boolean = false
) {
    val palette = LocalNetScopePalette.current
    val isUpload = phase == 4
    val targetColor = when {
        isUpload -> palette.violet
        phase == 2 -> palette.cyan
        else -> palette.mint
    }
    val reduced = LocalReducedMotion.current
    val strandColor by animateColorAsState(
        targetValue = targetColor,
        animationSpec = tween(if (reduced) 0 else 180, easing = SignalEase),
        label = "dialColor"
    )

    val pulses = remember {
        val rng = Random(42)
        List(56) { i ->
            FiberPulse(
                strand = rng.nextInt(STRANDS),
                side = if (i % 2 == 0) 1f else -1f,
                t = rng.nextFloat(),
                speed = 0.008f + rng.nextFloat() * 0.016f
            )
        }
    }

    var smoothedMbps by remember { mutableDoubleStateOf(0.0) }
    var frameTick by remember { mutableLongStateOf(0L) }
    val currentPhase by rememberUpdatedState(phase)
    val currentTargetMbps by rememberUpdatedState(liveMbps)

    LaunchedEffect(phase == 0, reduced) {
        if (phase == 0 || reduced) { smoothedMbps = 0.0; return@LaunchedEffect }
        var lastNs = 0L
        val rng = Random(System.nanoTime())
        while (true) {
            withFrameNanos { nowNs ->
                val dtMs = if (lastNs == 0L) 16f else ((nowNs - lastNs) / 1_000_000f).coerceIn(1f, 64f)
                lastNs = nowNs

                val target = if (currentPhase >= 3) currentTargetMbps.coerceAtLeast(0.0) else 0.0
                val alpha = 1.0 - exp(-dtMs / 115.0)
                smoothedMbps += (target - smoothedMbps) * alpha

                val ratio = (ln(1.0 + smoothedMbps) / ln(1001.0)).coerceIn(0.0, 1.0).toFloat()
                val dir = if (currentPhase == 4) -1f else 1f
                val pace = 0.4f + ratio * 2.8f

                for (p in pulses) {
                    p.t += dir * p.speed * pace * dtMs * 0.06f
                    if (p.t < 0f || p.t > 1f) {
                        p.t = (p.t + 1f) % 1f
                        p.strand = rng.nextInt(STRANDS)
                    }
                }
                frameTick++
            }
        }
    }

    Box(
        modifier = modifier
            .fillMaxWidth()
            .heightIn(min = ((LocalLayout.current.height / 24).coerceIn(28, 36) * 4).dp)
            .clip(RoundedCornerShape(16.dp))
            .background(palette.panel),
        contentAlignment = Alignment.Center
    ) {
        // Cache the strand geometry by size, independently of the moving pulses.
        Spacer(Modifier.matchParentSize().graphicsLayer().drawWithCache {
            val strandPath = Path()
            val w = size.width
            val h = size.height
            val cx = w * 0.5f
            val cy = h * 0.5f
            for (side in listOf(-1f, 1f)) {
                for (i in 0 until STRANDS) {
                    val y = strandOffset(i) * h
                    strandPath.moveTo(cx + side * w * 0.5f, cy + y * 0.48f)
                    strandPath.cubicTo(
                        cx + side * w * 0.28f, cy + y * 0.42f,
                        cx + side * w * 0.14f, cy + y * 0.08f,
                        cx, cy
                    )
                }
            }
            val stroke = Stroke(width = 1.dp.toPx())
            onDrawBehind {
                drawPath(strandPath, strandColor.copy(alpha = if (phase > 0) 0.26f else 0.14f), style = stroke)
            }
        })

        if (phase > 0 && !reduced) Canvas(Modifier.matchParentSize().graphicsLayer()) {
            @Suppress("UNUSED_VARIABLE")
            val tick = frameTick
            val ratio = (ln(1.0 + smoothedMbps) / ln(1001.0)).coerceIn(0.0, 1.0).toFloat()
            val w = size.width
            val h = size.height
            val cx = w * 0.5f
            val cy = h * 0.5f
            val activeCount = (14 + ratio * (pulses.size - 14)).toInt()
            val r = (2.1f + ratio * 1.5f).dp.toPx()
            val pulseColor = strandColor.copy(alpha = 0.95f)
            for (i in 0 until activeCount.coerceAtMost(pulses.size)) {
                val p = pulses[i]
                val t = p.t
                val u = 1f - t
                val x = cx + p.side * w * (0.5f * u * u * u + 3f * 0.28f * u * u * t + 3f * 0.14f * u * t * t)
                val y = cy + strandOffset(p.strand) * h * (0.48f * u * u * u + 3f * 0.42f * u * u * t + 3f * 0.08f * u * t * t)
                drawCircle(
                    color = pulseColor,
                    radius = r,
                    center = Offset(x, y)
                )
            }
        }

        // Center live readout matching website .meter-live
        Column(
            horizontalAlignment = Alignment.CenterHorizontally,
            verticalArrangement = Arrangement.spacedBy(2.dp),
            modifier = Modifier
                .clip(RoundedCornerShape(16.dp))
                .background(palette.panel)
                .padding(horizontal = 20.dp, vertical = 12.dp)
        ) {
            val phaseLabel = when (phase) {
                1 -> if (isEn) "Connecting" else "З’єднання"
                2 -> if (isEn) "Ping" else "Пінг"
                3 -> if (isEn) "↓ Download" else "↓ Завантаження"
                4 -> if (isEn) "↑ Upload" else "↑ Віддача"
                else -> if (measured) (if (isEn) "Last download" else "Останнє завантаження")
                    else if (isEn) "Ready to test" else "Готово до тесту"
            }
            Text(
                phaseLabel,
                color = strandColor,
                fontSize = 12.sp,
                fontWeight = FontWeight.Medium
            )
            val bigNumber = when {
                phase == 2 && idleMs != null -> "%.1f".format(if (isEn) Locale.US else Locale.forLanguageTag("uk"), idleMs)
                phase >= 3 -> "%.1f".format(if (isEn) Locale.US else Locale.forLanguageTag("uk"), liveMbps)
                phase > 0 -> "···"
                measured -> "%.1f".format(if (isEn) Locale.US else Locale.forLanguageTag("uk"), liveMbps)
                else -> "—"
            }
            Text(
                bigNumber,
                color = palette.onSurface,
                fontSize = 40.sp, lineHeight = 44.sp,
                fontWeight = FontWeight.Medium,
                style = androidx.compose.ui.text.TextStyle(fontFeatureSettings = "tnum")
            )
            Text(
                when {
                    phase == 0 && !measured -> ""
                    phase == 2 -> if (isEn) "ms" else "мс"
                    else -> if (isEn) "Mbps" else "Мбіт/с"
                },
                color = palette.muted,
                fontSize = 12.sp
            )
        }
    }
}
