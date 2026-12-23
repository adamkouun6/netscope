package uk.org.netscope

import androidx.compose.foundation.Canvas
import androidx.compose.foundation.background
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.*
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material3.Text
import androidx.compose.runtime.*
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.geometry.Offset
import androidx.compose.ui.graphics.Brush
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.PathEffect
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.selected
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.font.FontFamily
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp

// Normalized (lon -> 0..1, lat -> 0..1) coordinates for offline vector world map nodes.
data class GeoPoint(val code: String, val x: Float, val y: Float)

object WorldGeo {
    // Equirectangular normalized projection: x = (lon + 180) / 360, y = (90 - lat) / 180
    private val centroids: Map<String, Pair<Float, Float>> = mapOf(
        "UA" to (0.587f to 0.228f),
        "PL" to (0.553f to 0.211f),
        "DE" to (0.529f to 0.216f),
        "NL" to (0.515f to 0.210f),
        "GB" to (0.495f to 0.200f),
        "FR" to (0.506f to 0.244f),
        "IE" to (0.477f to 0.204f),
        "SE" to (0.548f to 0.165f),
        "FI" to (0.572f to 0.155f),
        "CH" to (0.523f to 0.240f),
        "AT" to (0.540f to 0.236f),
        "CZ" to (0.543f to 0.223f),
        "RO" to (0.569f to 0.245f),
        "IT" to (0.535f to 0.268f),
        "ES" to (0.490f to 0.278f),
        "TR" to (0.597f to 0.283f),
        "US" to (0.230f to 0.285f),
        "CA" to (0.235f to 0.185f),
        "BR" to (0.355f to 0.580f),
        "JP" to (0.884f to 0.300f),
        "SG" to (0.788f to 0.492f),
        "KR" to (0.855f to 0.300f),
        "IN" to (0.719f to 0.385f),
        "AU" to (0.872f to 0.640f),
        "ZA" to (0.569f to 0.665f),
        "AE" to (0.650f to 0.365f),
        "IL" to (0.597f to 0.325f),
        "CN" to (0.790f to 0.305f),
        "HK" to (0.817f to 0.376f),
        "TW" to (0.836f to 0.368f),
        "NO" to (0.524f to 0.162f),
        "DK" to (0.527f to 0.188f),
        "BE" to (0.512f to 0.218f),
        "BG" to (0.571f to 0.263f),
        "HU" to (0.554f to 0.238f),
        "SK" to (0.555f to 0.229f),
        "LT" to (0.566f to 0.193f),
        "LV" to (0.568f to 0.184f),
        "EE" to (0.570f to 0.174f)
    )

    // Stylized dot-matrix continents outline for clean obsidian radar/map background
    val landGrid: List<Pair<Float, Float>> = listOf(
        // North America
        0.16f to 0.20f, 0.20f to 0.18f, 0.24f to 0.18f, 0.28f to 0.20f,
        0.18f to 0.25f, 0.22f to 0.26f, 0.26f to 0.27f, 0.29f to 0.28f,
        0.21f to 0.32f, 0.25f to 0.34f, 0.27f to 0.38f,
        // South America
        0.31f to 0.48f, 0.35f to 0.50f, 0.38f to 0.54f, 0.36f to 0.60f, 0.34f to 0.66f, 0.33f to 0.72f,
        // Europe
        0.48f to 0.20f, 0.51f to 0.21f, 0.54f to 0.18f, 0.57f to 0.17f,
        0.49f to 0.25f, 0.52f to 0.24f, 0.55f to 0.23f, 0.58f to 0.23f,
        0.50f to 0.28f, 0.54f to 0.27f, 0.57f to 0.27f, 0.60f to 0.28f,
        // Africa
        0.48f to 0.36f, 0.52f to 0.36f, 0.56f to 0.37f, 0.60f to 0.39f,
        0.50f to 0.44f, 0.54f to 0.46f, 0.58f to 0.48f,
        0.54f to 0.55f, 0.57f to 0.60f, 0.56f to 0.66f,
        // Asia
        0.64f to 0.22f, 0.70f to 0.21f, 0.76f to 0.22f, 0.82f to 0.23f,
        0.66f to 0.30f, 0.72f to 0.30f, 0.78f to 0.31f, 0.84f to 0.30f, 0.88f to 0.30f,
        0.72f to 0.38f, 0.77f to 0.40f, 0.81f to 0.38f, 0.79f to 0.48f,
        // Australia
        0.82f to 0.62f, 0.86f to 0.62f, 0.89f to 0.65f, 0.85f to 0.67f
    )

    fun pointFor(code: String): GeoPoint {
        val up = code.uppercase()
        val (x, y) = centroids[up] ?: (0.50f to 0.50f)
        return GeoPoint(up, x, y)
    }
}

@Composable
fun CountryDestinationsMap(
    countries: List<Destination>,
    isEn: Boolean,
    onSelectCountry: (String) -> Unit
) {
    val palette = LocalNetScopePalette.current
    val maxBytes = (countries.maxOfOrNull { it.total } ?: 1L).coerceAtLeast(1L)
    var picked by remember(countries) { mutableStateOf(countries.firstOrNull()?.key) }

    Column(verticalArrangement = Arrangement.spacedBy(8.dp)) {
        Box(
            Modifier
                .fillMaxWidth()
                .height(155.dp)
                .clip(RoundedCornerShape(16.dp))
                .background(
                    Brush.radialGradient(
                        colors = listOf(palette.mint.copy(alpha = 0.08f), Color.Transparent)
                    )
                )
                .background(palette.pillBg)
        ) {
            Canvas(
                Modifier
                    .fillMaxSize()
                    .padding(12.dp)
                    .semantics {
                        val summary = countries.take(4).joinToString(", ") { "${countryName(it.key, isEn)} (${it.count})" }
                        contentDescription = if (isEn) "Destinations map: $summary" else "Карта напрямків: $summary"
                    }
            ) {
                val w = size.width
                val h = size.height
                // Subtle graticule lines
                val dash = PathEffect.dashPathEffect(floatArrayOf(6f, 10f))
                for (r in 1..3) {
                    val y = h * r / 4f
                    drawLine(palette.onSurface.copy(alpha = 0.05f), Offset(0f, y), Offset(w, y), pathEffect = dash)
                }
                // Dot-matrix world continents
                for ((lx, ly) in WorldGeo.landGrid) {
                    drawCircle(
                        color = palette.muted.copy(alpha = 0.22f),
                        radius = 2.6.dp.toPx(),
                        center = Offset(lx * w, ly * h)
                    )
                }
                // Origin point (Ukraine) subtle connection arcs to top countries
                val origin = WorldGeo.pointFor("UA")
                val oPt = Offset(origin.x * w, origin.y * h)
                for (dest in countries) {
                    val pt = WorldGeo.pointFor(dest.key)
                    val target = Offset(pt.x * w, pt.y * h)
                    val ratio = (dest.total.toFloat() / maxBytes.toFloat()).coerceIn(0.25f, 1f)
                    if (dest.key != "UA") {
                        drawLine(
                            color = palette.mint.copy(alpha = 0.24f),
                            start = oPt,
                            end = target,
                            strokeWidth = 1.2.dp.toPx()
                        )
                    }
                    val radius = (5f + 7f * ratio).dp.toPx()
                    drawCircle(
                        color = palette.mint.copy(alpha = if (picked == dest.key) 0.42f else 0.24f),
                        radius = radius * 1.6f,
                        center = target
                    )
                    drawCircle(
                        color = if (picked == dest.key) palette.mintBright else palette.mint,
                        radius = radius * 0.65f,
                        center = target
                    )
                }
            }
        }

        // Interactive country pills below map
        Row(Modifier.fillMaxWidth(), horizontalArrangement = Arrangement.spacedBy(8.dp)) {
            countries.take(4).forEach { c ->
                val active = picked == c.key
                val fullName = countryName(c.key, isEn)
                Box(
                    Modifier
                        .weight(1f)
                        .heightIn(min = 48.dp)
                        .clip(RoundedCornerShape(10.dp))
                        .background(if (active) palette.mintDeep else palette.pillBg)
                        .semantics {
                            selected = active
                            contentDescription = if (isEn) "$fullName, ${c.count} flows" else "$fullName, ${c.count} потоків"
                        }
                        .clickable(role = Role.Button) {
                            picked = c.key
                            onSelectCountry(c.key)
                        }
                        .padding(horizontal = 8.dp, vertical = 10.dp),
                    contentAlignment = Alignment.Center
                ) {
                    Text(
                        "${c.key} · ${c.count}",
                        color = if (active) palette.mintBright else palette.muted,
                        fontSize = 11.sp,
                        fontFamily = FontFamily.Monospace,
                        fontWeight = FontWeight.SemiBold,
                        maxLines = 1,
                        overflow = TextOverflow.Ellipsis
                    )
                }
            }
        }
        Text(
            if (isEn) "Tap a country pill to filter Journal • Approximate IP geo (CDN nodes may differ)"
            else "Натисніть країну, щоб відкрити її потоки в Журналі • Приблизна географія IP (вузли CDN)",
            color = palette.muted,
            fontSize = 11.sp
        )
    }
}
