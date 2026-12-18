package uk.org.netscope

import androidx.compose.foundation.layout.*
import androidx.compose.runtime.*
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.LocalDensity
import androidx.compose.ui.unit.dp

internal data class WindowLayout(val width: Int, val height: Int, val font: Float) {
    val rail = width >= 600 && height >= 320
    val expanded = rail && width >= 1200 && height >= 500
    val railWidth = if (expanded) 200 else if (rail) 88 else 0
    val content = width - railWidth
    val split = content >= 752 && height >= 450 && content >= 580 * font
    val dashboard = content >= 672 && height >= 450 && font <= 1.45f
    val tallCharts = width >= 600 && height >= 540
    fun stackApps(pane: Int) = pane < 350 || pane < 216 + 132 * font
}

internal val LocalLayout = staticCompositionLocalOf { WindowLayout(360, 720, 1f) }

@Composable
internal fun AdaptivePair(pair: Boolean, first: @Composable () -> Unit, second: @Composable () -> Unit) {
    if (pair) Row(Modifier.fillMaxWidth(), horizontalArrangement = Arrangement.spacedBy(16.dp)) {
        Column(Modifier.weight(1f), verticalArrangement = Arrangement.spacedBy(12.dp)) { first() }
        Column(Modifier.weight(1f), verticalArrangement = Arrangement.spacedBy(12.dp)) { second() }
    } else {
        Column(Modifier.fillMaxWidth(), verticalArrangement = Arrangement.spacedBy(12.dp)) {
            first()
            second()
        }
    }
}

internal fun compactCount(n: Long, en: Boolean): String {
    if (n < 10000) return n.toString()
    val (unit, suffix) = when {
        n >= 1000000000 -> 1000000000 to if (en) "B" else " млрд"
        n >= 1000000 -> 1000000 to if (en) "M" else " млн"
        else -> 1000 to if (en) "K" else " тис."
    }
    return "%.1f".format(if (en) java.util.Locale.US else java.util.Locale.forLanguageTag("uk"), n.toDouble() / unit) + suffix
}
