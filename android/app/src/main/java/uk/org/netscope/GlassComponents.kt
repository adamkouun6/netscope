package uk.org.netscope

import androidx.compose.ui.semantics.*
import androidx.compose.animation.animateColorAsState
import androidx.compose.animation.core.*
import androidx.compose.foundation.border
import androidx.compose.foundation.Canvas
import androidx.compose.foundation.background
import androidx.compose.foundation.clickable
import androidx.compose.foundation.interaction.MutableInteractionSource
import androidx.compose.foundation.interaction.collectIsPressedAsState
import androidx.compose.foundation.interaction.collectIsFocusedAsState
import androidx.compose.foundation.layout.*
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material3.Text
import androidx.compose.runtime.*
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.draw.drawBehind
import androidx.compose.ui.geometry.CornerRadius
import androidx.compose.ui.geometry.Offset
import androidx.compose.ui.geometry.Size
import androidx.compose.ui.graphics.*
import androidx.compose.ui.graphics.drawscope.Stroke
import androidx.compose.ui.text.font.FontFamily
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextAlign
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.Dp
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp

internal val SignalEase = CubicBezierEasing(.22f, 1f, .36f, 1f)

@Composable
fun GlassCard(
    modifier: Modifier = Modifier,
    radius: Dp = 16.dp,
    padding: Dp = 16.dp,
    tint: Color? = null,
    onClick: (() -> Unit)? = null,
    content: @Composable ColumnScope.() -> Unit
) {
    val palette = LocalNetScopePalette.current
    val sensory = LocalSensory.current
    val interactionSource = remember { MutableInteractionSource() }
    val pressed by interactionSource.collectIsPressedAsState()
    val focused by interactionSource.collectIsFocusedAsState()

    LaunchedEffect(pressed) {
        if (pressed) {
            sensory?.fire(SensoryEvent.CLOCK_TICK)
        }
    }

    val scale by animateFloatAsState(
        targetValue = if (pressed) 0.982f else 1f,
        animationSpec = if (LocalReducedMotion.current) snap() else tween(140, easing = SignalEase),
        label = "cardScale"
    )
    val shape = RoundedCornerShape(radius)
    val baseModifier = modifier
        .fillMaxWidth()
        .then(if (onClick == null) Modifier else Modifier.graphicsLayer {
            scaleX = scale
            scaleY = scale
        })
        .clip(shape)
        .background(tint ?: palette.panel)
        .border(if (focused) 2.dp else 1.dp, when {
            focused -> palette.mint
            pressed -> palette.onSurface.copy(alpha = 0.16f)
            else -> palette.panelBorder
        }, shape)
        .then(if (onClick == null) Modifier else Modifier.clickable(
            interactionSource = interactionSource,
            indication = null,
            onClick = onClick
        ))
        .padding(padding)

    Column(modifier = baseModifier, verticalArrangement = Arrangement.spacedBy(8.dp), content = content)
}

@Composable
fun ShieldVectorIcon(color: Color, filled: Boolean, modifier: Modifier = Modifier) {
    Canvas(modifier = modifier) {
        val w = size.width
        val h = size.height
        val path = Path().apply {
            moveTo(w * 0.5f, h * 0.08f)
            lineTo(w * 0.88f, h * 0.24f)
            lineTo(w * 0.88f, h * 0.52f)
            cubicTo(w * 0.88f, h * 0.76f, w * 0.68f, h * 0.89f, w * 0.5f, h * 0.94f)
            cubicTo(w * 0.32f, h * 0.89f, w * 0.12f, h * 0.76f, w * 0.12f, h * 0.52f)
            lineTo(w * 0.12f, h * 0.24f)
            close()
        }
        if (filled) drawPath(path, color = color.copy(alpha = 0.24f))
        drawPath(path, color = color, style = Stroke(width = w * 0.09f, cap = StrokeCap.Round, join = StrokeJoin.Round))
        val check = Path().apply {
            moveTo(w * 0.34f, h * 0.52f)
            lineTo(w * 0.46f, h * 0.64f)
            lineTo(w * 0.68f, h * 0.40f)
        }
        if (filled) drawPath(check, color = color, style = Stroke(width = w * 0.09f, cap = StrokeCap.Round, join = StrokeJoin.Round))
    }
}

// Compact figure tile: label, value. Raised surface and a hairline, no glow.
@Composable
fun GlassKpiTile(
    label: String,
    value: String,
    valueColor: Color,
    modifier: Modifier = Modifier
) {
    val palette = LocalNetScopePalette.current
    val shape = RoundedCornerShape(12.dp)
    Column(
        modifier = modifier
            .clip(shape)
            .background(palette.panelTop)
            .border(1.dp, palette.panelBorder, shape)
            .padding(horizontal = 8.dp, vertical = 12.dp),
        horizontalAlignment = Alignment.CenterHorizontally,
        verticalArrangement = Arrangement.spacedBy(4.dp)
    ) {
        Text(
            label,
            color = palette.muted,
            fontSize = 12.sp,
            maxLines = 1,
            overflow = TextOverflow.Ellipsis
        )
        Text(
            value,
            color = valueColor,
            fontSize = 16.sp,
            fontWeight = FontWeight.Medium,
            style = androidx.compose.ui.text.TextStyle(fontFeatureSettings = "tnum"),
            textAlign = TextAlign.Center,
            maxLines = 1,
            overflow = TextOverflow.Ellipsis
        )
    }
}

// Traffic line on a muted grid with a soft fill under it
@Composable
fun SmoothTrafficWave(
    values: List<Long>,
    selectedIndex: Int,
    onSelect: (Int) -> Unit,
    modifier: Modifier = Modifier
) {
    val palette = LocalNetScopePalette.current
    val haptic = LocalSensory.current
    val peak = (values.maxOrNull() ?: 0L).coerceAtLeast(1L)
    val linePath = remember { Path() }
    val fillPath = remember { Path() }

    Box(modifier = modifier.fillMaxWidth().height(if (LocalLayout.current.tallCharts) 164.dp else 104.dp)) {
        Canvas(modifier = Modifier.fillMaxSize()) {
            val count = values.size.coerceAtLeast(2)
            val stepX = size.width / (count - 1).coerceAtLeast(1)
            val padTop = 10.dp.toPx()
            val padBottom = 10.dp.toPx()
            val usableH = (size.height - padTop - padBottom).coerceAtLeast(1f)

            val pts = values.mapIndexed { idx, v ->
                val ratio = (v.toFloat() / peak.toFloat()).coerceIn(0f, 1f)
                Offset(idx * stepX, size.height - padBottom - ratio * usableH)
            }

            for (g in 1..2) {
                val y = padTop + usableH * (g / 3f)
                drawLine(
                    color = palette.onSurface.copy(alpha = 0.05f),
                    start = Offset(0f, y),
                    end = Offset(size.width, y),
                    strokeWidth = 1.dp.toPx()
                )
            }

            linePath.rewind()
            linePath.moveTo(pts.first().x, pts.first().y)
            for (i in 0 until pts.size - 1) {
                val midX = (pts[i].x + pts[i + 1].x) / 2f
                linePath.cubicTo(midX, pts[i].y, midX, pts[i + 1].y, pts[i + 1].x, pts[i + 1].y)
            }

            fillPath.rewind()
            fillPath.addPath(linePath)
            fillPath.lineTo(pts.last().x, size.height)
            fillPath.lineTo(pts.first().x, size.height)
            fillPath.close()

            drawPath(
                path = fillPath,
                brush = Brush.verticalGradient(
                    colors = listOf(
                        palette.mint.copy(alpha = if (palette.isDark) 0.16f else 0.12f),
                        palette.mint.copy(alpha = 0.02f),
                        Color.Transparent
                    )
                )
            )
            drawPath(
                path = linePath,
                color = palette.mint,
                style = Stroke(width = 2.dp.toPx(), cap = StrokeCap.Round, join = StrokeJoin.Round)
            )

            val sel = pts.getOrNull(selectedIndex)
            if (sel != null) {
                drawLine(
                    color = palette.onSurface.copy(alpha = 0.12f),
                    start = Offset(sel.x, padTop),
                    end = Offset(sel.x, size.height),
                    strokeWidth = 1.4.dp.toPx()
                )
                drawCircle(color = palette.panel, radius = 6.dp.toPx(), center = sel)
                drawCircle(color = palette.mint, radius = 4.dp.toPx(), center = sel)
            }
        }

        Row(Modifier.fillMaxSize()) {
            values.indices.forEach { idx ->
                val activeSlot = idx == selectedIndex
                Box(
                    Modifier
                        .weight(1f)
                        .fillMaxHeight()
                        .semantics {
                            selected = activeSlot
                            contentDescription = "${idx + 1}/${values.size}: ${bytes(values[idx])}"
                        }
                        .clickable(role = Role.Button) {
                            haptic?.fire(SensoryEvent.CLOCK_TICK)
                            onSelect(idx)
                        }
                )
            }
        }
    }
}

// Per-app rule toggle: Wi-Fi, mobile data, monitoring
@Composable
fun RuleMicroButton(
    label: String,
    active: Boolean,
    onClick: () -> Unit,
    modifier: Modifier = Modifier,
    dangerWhenOff: Boolean = true,
    symbol: Int = 0
) {
    val palette = LocalNetScopePalette.current
    val haptic = LocalSensory.current
    val interactionSource = remember { MutableInteractionSource() }
    val pressed by interactionSource.collectIsPressedAsState()
    val focused by interactionSource.collectIsFocusedAsState()
    val scale by animateFloatAsState(
        targetValue = if (pressed) 0.97f else 1f,
        animationSpec = if (LocalReducedMotion.current) snap() else tween(140, easing = SignalEase),
        label = "microScale"
    )
    val bg = when {
        !dangerWhenOff && active -> palette.cyan.copy(alpha = 0.16f)
        active -> palette.pillBg
        dangerWhenOff -> palette.warnBg
        else -> palette.pillBg
    }
    val fg = when {
        !dangerWhenOff && active -> palette.cyan
        active -> palette.mintBright
        dangerWhenOff -> palette.warn
        else -> palette.muted
    }
    val prefix = when {
        !dangerWhenOff -> if (active) "● " else ""
        active -> ""
        else -> "✕ "
    }
    Box(
        modifier = modifier
            .graphicsLayer { scaleX = scale; scaleY = scale }
            .semantics { role = Role.Switch; if (symbol != 0) contentDescription = label; toggleableState = androidx.compose.ui.state.ToggleableState(active) }
            .height(48.dp)
            .widthIn(min = 48.dp)
            .clip(RoundedCornerShape(8.dp))
            .background(bg)
            .then(if (focused) Modifier.border(2.dp, palette.onSurface, RoundedCornerShape(8.dp)) else Modifier)
            .clickable(interactionSource = interactionSource, indication = null) {
                haptic?.fire(SensoryEvent.CLOCK_TICK)
                onClick()
            }
            .padding(horizontal = 4.dp),
        contentAlignment = Alignment.Center
    ) {
        if (symbol != 0) Canvas(Modifier.size(20.dp)) {
            val u = size.width / 24
            val stroke = Stroke(2*u)
            when (symbol) {
                1 -> {
                    for (r in listOf(6, 10, 14)) drawArc(fg, 225f, 90f, false,
                        Offset((12-r)*u, (19-r)*u), Size(2*r*u, 2*r*u), style = stroke)
                    drawCircle(fg, 2*u, Offset(12*u, 19*u))
                }
                2 -> repeat(4) { i ->
                    drawRect(fg, Offset((3+5*i)*u, (16-4*i)*u), Size(3*u, (4+4*i)*u))
                }
                else -> {
                    drawOval(fg, Offset(2*u, 5*u), Size(20*u, 14*u), style = stroke)
                    if (active) drawCircle(fg, 4*u)
                }
            }
            if (!active && dangerWhenOff) {
                drawLine(palette.background, Offset(2*u, 2*u), Offset(22*u, 22*u), 5*u)
                drawLine(fg, Offset(2*u, 2*u), Offset(22*u, 22*u), 2.5f*u)
            }
        } else Text(
            prefix + label,
            color = fg,
            fontSize = 12.sp,
            fontWeight = FontWeight.Medium,
            maxLines = 1
        )
    }
}

// Shared action with tactile feedback
@Composable
fun GlassActionButton(
    text: String,
    onClick: () -> Unit,
    modifier: Modifier = Modifier,
    enabled: Boolean = true,
    accent: Boolean = true
) {
    val palette = LocalNetScopePalette.current
    val haptic = LocalSensory.current
    val interactionSource = remember { MutableInteractionSource() }
    val pressed by interactionSource.collectIsPressedAsState()
    val focused by interactionSource.collectIsFocusedAsState()
    val scale by animateFloatAsState(
        targetValue = if (pressed && enabled) 0.98f else 1f,
        animationSpec = if (LocalReducedMotion.current) snap() else tween(140, easing = SignalEase),
        label = "btnScale"
    )
    val shape = RoundedCornerShape(10.dp)
    val bg = when {
        !enabled -> palette.panelTop
        accent -> palette.mint
        else -> palette.pillBg
    }
    val fg = when {
        !enabled -> palette.muted
        accent -> palette.onAccent
        else -> palette.onSurface
    }
    Box(
        modifier = modifier
            .heightIn(min = 48.dp)
            .semantics { role = Role.Button }
            .graphicsLayer { scaleX = scale; scaleY = scale }
            .clip(shape)
            .background(bg)
            .then(if (focused) Modifier.border(2.dp, palette.onSurface, RoundedCornerShape(8.dp)) else Modifier)
            .clickable(interactionSource = interactionSource, indication = null, enabled = enabled) {
                haptic?.fire(SensoryEvent.CLOCK_TICK)
                onClick()
            }
            .padding(horizontal = 16.dp, vertical = 12.dp),
        contentAlignment = Alignment.Center
    ) {
        Text(text, color = fg, fontWeight = FontWeight.Medium, fontSize = 14.sp, textAlign = TextAlign.Center)
    }
}
