package uk.org.netscope

import androidx.compose.foundation.Canvas
import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.*
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material3.*
import androidx.compose.runtime.*
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.Path
import androidx.compose.ui.graphics.StrokeCap
import androidx.compose.ui.graphics.drawscope.Stroke
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.font.FontFamily
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import kotlinx.coroutines.launch

@Composable
fun WebsiteOutagesSection(
    apiBaseUrl: String,
    isEn: Boolean,
    fieldColors: TextFieldColors
) {
    val palette = LocalNetScopePalette.current
    val scope = rememberCoroutineScope()

    var signals by remember { mutableStateOf<ServiceSignalsData?>(null) }
    var outages by remember { mutableStateOf<List<OutageItem>?>(null) }
    var loading by remember { mutableStateOf(false) }
    var err by remember { mutableStateOf<String?>(null) }
    var search by rememberSaveable { mutableStateOf("") }
    var selectedName by rememberSaveable { mutableStateOf<String?>(null) }
    var showAllTiles by rememberSaveable { mutableStateOf(false) }

    // Quick domain DNS check (matches website /outages)
    var dnsInput by rememberSaveable { mutableStateOf("") }
    var dnsBusy by remember { mutableStateOf(false) }
    var dnsResult by remember { mutableStateOf<Pair<String, Boolean?>?>(null) }

    fun refreshAll() {
        loading = true
        err = null
        scope.launch {
            val sigRes = NetScopeApi.fetchServiceSignals(apiBaseUrl)
            val outRes = NetScopeApi.fetchOutages(apiBaseUrl)
            sigRes.onSuccess {
                signals = it
                if (selectedName == null) selectedName = it.tiles.maxByOrNull { t -> t.downCount ?: t.zbiyCount ?: 0 }?.name
            }.onFailure { err = it.message }
            outRes.onSuccess { outages = it }.onFailure { if (err == null) err = it.message }
            loading = false
        }
    }

    LaunchedEffect(apiBaseUrl) {
        if (signals == null && outages == null && !loading) refreshAll()
    }

    // 1. Service Tiles + Sparklines
    GlassCard(radius = 16.dp, padding = 16.dp) {
        Row(Modifier.fillMaxWidth(), horizontalArrangement = Arrangement.SpaceBetween, verticalAlignment = Alignment.CenterVertically) {
            Text(if (isEn) "Services and outages" else "Стан сервісів і збої", fontSize = 17.sp, fontWeight = FontWeight.SemiBold)
            TextButton(onClick = { refreshAll() }, enabled = !loading) {
                Text(if (loading) "…" else (if (isEn) "Refresh" else "Оновити"), color = palette.onSurface)
            }
        }
        signals?.let { sig ->
            Text(
                (if (isEn) "Updated " else "Оновлено о ") +
                    android.text.format.DateFormat.format("HH:mm", sig.atMs).toString() +
                    " · Down.com.ua, Збій, OONI",
                color = palette.muted,
                fontSize = 12.sp
            )
        }
        OutlinedTextField(
            value = search,
            onValueChange = { search = it },
            singleLine = true,
            modifier = Modifier.fillMaxWidth(),
            placeholder = { Text(if (isEn) "Search services" else "Пошук сервісу", color = palette.muted) },
            shape = RoundedCornerShape(12.dp),
            colors = fieldColors
        )
        err?.let { ErrorLine(it, isEn) { refreshAll() } }

        // Busiest services first, so a live outage is at the top
        val tiles = signals?.tiles.orEmpty().filter {
            search.isBlank() || it.name.contains(search, true) || it.host.contains(search, true)
        }.sortedByDescending { it.downCount ?: it.zbiyCount ?: 0 }
        val visible = if (showAllTiles || search.isNotBlank()) tiles else tiles.take(10)

        if (loading && tiles.isEmpty()) {
            Text(if (isEn) "Loading service signals…" else "Завантажуємо стан сервісів…", color = palette.muted, fontSize = 13.sp)
        } else if (visible.isNotEmpty()) {
            Column(verticalArrangement = Arrangement.spacedBy(8.dp)) {
                visible.chunked(2).forEach { pair ->
                    Row(Modifier.fillMaxWidth(), horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                        pair.forEach { tile ->
                            val picked = selectedName == tile.name
                            val count = tile.downCount ?: tile.zbiyCount
                            val warnTone = isSpike(tile)
                            Column(
                                Modifier
                                    .weight(1f)
                                    .clip(RoundedCornerShape(12.dp))
                                    .background(if (picked) palette.panelTop else palette.pillBg)
                                    .border(
                                        width = 1.dp,
                                        color = if (picked) palette.onSurface.copy(alpha = 0.24f) else palette.panelBorder,
                                        shape = RoundedCornerShape(12.dp)
                                    )
                                    .clickable { selectedName = tile.name }
                                    .padding(12.dp),
                                verticalArrangement = Arrangement.spacedBy(4.dp)
                            ) {
                                Row(verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                                    Box(Modifier.size(8.dp).clip(androidx.compose.foundation.shape.CircleShape)
                                        .background(if (warnTone) palette.warn else palette.mint.copy(alpha = 0.6f)))
                                    Text((if (picked) "✓ " else "") + tile.name, fontWeight = FontWeight.Medium, fontSize = 13.sp, maxLines = 1, overflow = TextOverflow.Ellipsis)
                                }
                                Text(
                                    when {
                                        count != null -> (if (isEn) "Reports: " else "Скарг: ") + count
                                        tile.ooniTotal != null -> "OONI: ${tile.ooniOk}/${tile.ooniTotal}"
                                        else -> if (isEn) "No data" else "Немає даних"
                                    },
                                    color = if (warnTone) palette.warn else palette.muted,
                                    fontSize = 12.sp,
                                    style = androidx.compose.ui.text.TextStyle(fontFeatureSettings = "tnum"),
                                    maxLines = 1
                                )
                            }
                        }
                        if (pair.size == 1) Spacer(Modifier.weight(1f))
                    }
                }
            }
            if (tiles.size > 10 && search.isBlank()) {
                GlassActionButton(
                    text = if (showAllTiles) (if (isEn) "Show fewer" else "Згорнути список") else (if (isEn) "Show all ${tiles.size}" else "Показати всі (${tiles.size})"),
                    accent = false,
                    modifier = Modifier.fillMaxWidth(),
                    onClick = { showAllTiles = !showAllTiles }
                )
            }
        }
    }

    // 2. Selected Service Detail Card
    val activeTile = signals?.tiles?.firstOrNull { it.name == selectedName }
    activeTile?.let { t ->
        GlassCard(radius = 16.dp, padding = 16.dp) {
            Text(t.name + if (t.host.isNotBlank()) " · ${t.host}" else "", fontSize = 16.sp, fontWeight = FontWeight.SemiBold)
            if (t.points.size >= 2) {
                val first = t.points.first()
                val last = t.points.last()
                SparklineCanvas(
                    t.points,
                    if (isSpike(t)) palette.warn else palette.mint,
                    Modifier.fillMaxWidth().height(48.dp).semantics {
                        contentDescription = if (isEn) "Reports changed from $first to $last" else "Скарги змінилися з $first до $last"
                    }
                )
            }
            listOf(
                (if (isEn) "Reports on Down.com.ua" else "Скарги на Down.com.ua") to (t.downCount?.toString() ?: "—"),
                (if (isEn) "Reports on Zbiy" else "Скарги на Збій") to (t.zbiyCount?.toString() ?: "—"),
                (if (isEn) "OONI tests in Ukraine, successful" else "Тести OONI в Україні, успішні") to
                    (if (t.ooniTotal != null) (if (isEn) "${t.ooniOk} of ${t.ooniTotal}" else "${t.ooniOk} з ${t.ooniTotal}") else "—")
            ).forEach { (label, value) ->
                Row(Modifier.fillMaxWidth().padding(vertical = 4.dp), horizontalArrangement = Arrangement.SpaceBetween) {
                    Text(label, color = palette.muted, fontSize = 13.sp)
                    Text(value, fontSize = 13.sp, style = androidx.compose.ui.text.TextStyle(fontFeatureSettings = "tnum"))
                }
            }
            Text(
                if (isEn) "User reports alone do not confirm an official outage."
                else "Скарги користувачів самі по собі не підтверджують офіційний збій.",
                color = palette.muted,
                fontSize = 12.sp
            )
        }
    }

    // 3. Quick Domain DNS Check
    GlassCard(radius = 16.dp, padding = 16.dp) {
        Text(if (isEn) "Does the site resolve?" else "Чи відкривається сайт", fontSize = 15.sp, fontWeight = FontWeight.SemiBold)
        Text(
            if (isEn) "Checks whether DNS returns an address for the domain." else "Перевіряє, чи DNS повертає адресу для домену.",
            color = palette.muted,
            fontSize = 12.sp
        )
        Row(Modifier.fillMaxWidth(), horizontalArrangement = Arrangement.spacedBy(8.dp), verticalAlignment = Alignment.CenterVertically) {
            OutlinedTextField(
                value = dnsInput,
                onValueChange = { dnsInput = it; dnsResult = null },
                singleLine = true,
                modifier = Modifier.weight(1f),
                placeholder = { Text("youtube.com", color = palette.muted) },
                shape = RoundedCornerShape(12.dp),
                colors = fieldColors
            )
            GlassActionButton(
                text = if (dnsBusy) "…" else (if (isEn) "Check" else "Перевірити"),
                enabled = !dnsBusy && dnsInput.isNotBlank(),
                onClick = {
                    val host = dnsInput.trim()
                    dnsBusy = true
                    scope.launch {
                        val res = NetScopeApi.checkDomainDns(apiBaseUrl, host).getOrNull()
                        dnsResult = host to res
                        dnsBusy = false
                    }
                }
            )
        }
        dnsResult?.let { (host, ok) ->
            Text(
                when (ok) {
                    true -> "$host · " + (if (isEn) "DNS address found. Try another network if site fails." else "DNS знайшов адресу. Спробуйте іншу мережу, якщо сайт не відкривається.")
                    false -> "$host · " + (if (isEn) "No DNS record found. Check domain spelling." else "Адреси немає у відповіді DNS. Перевірте написання домену.")
                    null -> "$host · " + (if (isEn) "DNS check inconclusive." else "Недостатньо даних DNS.")
                },
                color = if (ok == true) palette.mint else palette.warn,
                fontSize = 12.sp
            )
        }
    }

    // 4. Official & World Incidents Feed
    GlassCard(radius = 16.dp, padding = 16.dp) {
        Text(if (isEn) "Official and global incidents" else "Офіційні та світові інциденти", fontSize = 16.sp, fontWeight = FontWeight.SemiBold)
        val list = outages
        if (list == null) {
            Text(if (loading) (if (isEn) "Loading…" else "Завантаження…") else (if (isEn) "No data yet." else "Даних поки немає."),
                color = palette.muted, fontSize = 13.sp)
        } else if (list.isEmpty()) {
            Text(if (isEn) "No active incidents recorded." else "Активних інцидентів не зафіксовано.", color = palette.muted, fontSize = 13.sp)
        } else {
            for (item in list.take(20)) {
                HorizontalDivider(color = palette.panelBorder)
                Column(Modifier.padding(vertical = 4.dp), verticalArrangement = Arrangement.spacedBy(2.dp)) {
                    Text(item.title, fontWeight = FontWeight.Medium, fontSize = 13.sp)
                    Text(listOf(item.region, item.detail).filter { it.isNotBlank() }.joinToString(" · "), color = palette.muted, fontSize = 12.sp)
                }
            }
        }
    }
}

/** A spike: the latest point is three times the usual level and at least 5 reports. */
private fun isSpike(t: ServiceSignalTile): Boolean {
    val count = t.downCount ?: t.zbiyCount ?: 0
    if (t.points.size < 4) return count >= 15
    val usual = t.points.dropLast(1).sorted()[(t.points.size - 1) / 2].coerceAtLeast(1)
    return t.points.last() >= 5 && t.points.last() >= usual * 3
}

@Composable
private fun SparklineCanvas(points: List<Int>, color: Color, modifier: Modifier) {
    val max = (points.maxOrNull() ?: 1).coerceAtLeast(1)
    Canvas(modifier) {
        val w = size.width
        val h = size.height
        val step = w / (points.size - 1).coerceAtLeast(1)
        val path = Path()
        points.forEachIndexed { idx, v ->
            val x = idx * step
            val y = h - (v.toFloat() / max.toFloat()) * (h - 4f) - 2f
            if (idx == 0) path.moveTo(x, y) else path.lineTo(x, y)
        }
        drawPath(path, color = color, style = Stroke(width = 1.5.dp.toPx(), cap = StrokeCap.Round))
    }
}
