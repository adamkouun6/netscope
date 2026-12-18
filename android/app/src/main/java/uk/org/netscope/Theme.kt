package uk.org.netscope

import androidx.compose.foundation.isSystemInDarkTheme
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.darkColorScheme
import androidx.compose.material3.lightColorScheme
import androidx.compose.runtime.Composable
import androidx.compose.runtime.CompositionLocalProvider
import androidx.compose.runtime.staticCompositionLocalOf
import androidx.compose.ui.graphics.Color
import androidx.compose.material3.Typography
import androidx.compose.ui.graphics.compositeOver
import androidx.compose.ui.unit.sp

data class NetScopePalette(
    val mint: Color,
    val mintBright: Color,
    val mintDeep: Color,
    val onAccent: Color,
    val secondary: Color,
    val muted: Color,
    val panel: Color,
    val panelTop: Color,
    val panelBorder: Color,
    val pillBg: Color,
    val violet: Color,
    val cyan: Color,
    val warn: Color,
    val warnBg: Color,
    val background: Color,
    val spotlight: Color,
    val onSurface: Color,
    val navGlass: Color,
    val isDark: Boolean
)

// Quiet instrument: graphite neutrals, one signal green, amber only for real warnings.
val DarkNetScopePalette = NetScopePalette(
    mint = Color(0xFF45D483),        // Signal green, the only accent
    mintBright = Color(0xFF45D483),  // Same as mint, kept for API compatibility
    mintDeep = Color(0x1F45D483),    // Selected surface, accent at 12%
    onAccent = Color(0xFF0B1F14),
    secondary = Color(0xFFB9BBBF),
    muted = Color(0xFF95979B),
    panel = Color(0xFF1A1A1C),
    panelTop = Color(0xFF232325),    // Raised: inputs, sheets
    panelBorder = Color(0x14FFFFFF), // Hairline, 8%
    pillBg = Color(0x0FFFFFFF),
    violet = Color(0xFFB4ABD6),      // Upload series only
    cyan = Color(0xFF8FB2C4),        // Standby, secondary series
    warn = Color(0xFFE8A04A),        // Real warnings only
    warnBg = Color(0x1FE8A04A),
    background = Color(0xFF141415),
    spotlight = Color(0xFF141415),
    onSurface = Color(0xFFEDEDED),
    navGlass = Color(0xFF0F0F10),
    isDark = true
)

val LightNetScopePalette = NetScopePalette(
    mint = Color(0xFF076C3D),
    mintBright = Color(0xFF076C3D),
    mintDeep = Color(0x170A7A45),
    onAccent = Color(0xFFFFFFFF),
    secondary = Color(0xFF45484C),
    muted = Color(0xFF62656A),
    panel = Color(0xFFFFFFFF),
    panelTop = Color(0xFFF4F4F5),
    panelBorder = Color(0x14171717),
    pillBg = Color(0x0A171717),
    violet = Color(0xFF6B5FA8),
    cyan = Color(0xFF3F6B80),
    warn = Color(0xFFA8560A),
    warnBg = Color(0x17A8560A),
    background = Color(0xFFF7F7F8),
    spotlight = Color(0xFFF7F7F8),
    onSurface = Color(0xFF171717),
    navGlass = Color(0xFFFFFFFF),
    isDark = false
)

val LocalReducedMotion = staticCompositionLocalOf { false }
val LocalNetScopePalette = staticCompositionLocalOf { DarkNetScopePalette }

// Keep Android’s system typeface and font scaling. Stable digits avoid jitter in live readings.
private val instrumentType = Typography().run {
    copy(
        bodyLarge = bodyLarge.copy(fontSize = 15.sp, lineHeight = 20.sp, letterSpacing = 0.sp, fontFeatureSettings = "tnum"),
        bodyMedium = bodyMedium.copy(letterSpacing = 0.sp, fontFeatureSettings = "tnum"),
        labelLarge = labelLarge.copy(letterSpacing = 0.sp, fontFeatureSettings = "tnum")
    )
}

@Composable
fun NetScopeTheme(mode: ThemeMode, content: @Composable () -> Unit) {
    val dark = when (mode) {
        ThemeMode.DARK -> true
        ThemeMode.LIGHT -> false
        ThemeMode.SYSTEM -> isSystemInDarkTheme()
    }
    val palette = if (dark) DarkNetScopePalette else LightNetScopePalette
    val scheme = (if (dark) darkColorScheme() else lightColorScheme()).copy(
        primary = palette.mint, onPrimary = palette.onAccent,
        primaryContainer = palette.mintDeep.compositeOver(palette.panel), onPrimaryContainer = palette.mint,
        secondary = palette.secondary, onSecondary = palette.background,
        secondaryContainer = palette.panelTop, onSecondaryContainer = palette.onSurface,
        background = palette.background, onBackground = palette.onSurface,
        surface = palette.panel, onSurface = palette.onSurface,
        surfaceVariant = palette.panelTop, onSurfaceVariant = palette.secondary,
        surfaceContainerLowest = palette.background, surfaceContainerLow = palette.panel,
        surfaceContainer = palette.panel, surfaceContainerHigh = palette.panelTop,
        surfaceContainerHighest = palette.panelTop, surfaceTint = palette.onSurface,
        outline = palette.muted, outlineVariant = palette.panelBorder
    )
    CompositionLocalProvider(LocalNetScopePalette provides palette) {
        MaterialTheme(colorScheme = scheme, typography = instrumentType, content = content)
    }
}

@androidx.compose.runtime.Composable
internal fun networkFieldColors(): androidx.compose.material3.TextFieldColors {
    val palette = LocalNetScopePalette.current
    return androidx.compose.material3.OutlinedTextFieldDefaults.colors(
        unfocusedContainerColor = palette.pillBg,
        focusedContainerColor = palette.panelTop,
        unfocusedBorderColor = palette.onSurface.copy(alpha = 0.22f),
        focusedBorderColor = palette.mint
    )
}
