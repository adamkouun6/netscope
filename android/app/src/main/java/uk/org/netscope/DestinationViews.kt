package uk.org.netscope

import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.*
import androidx.compose.material3.HorizontalDivider
import androidx.compose.material3.Text
import androidx.compose.runtime.*
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.ui.Modifier
import androidx.compose.ui.text.font.FontFamily
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import kotlinx.coroutines.delay
import java.time.Instant
import java.time.ZoneId
import java.time.format.DateTimeFormatter

fun Transport.accepts(link: Link) = this == Transport.BOTH ||
    this == Transport.WIFI && link == Link.WIFI || this == Transport.CELL && link == Link.CELL

@Composable
fun DestinationCard(
    events: List<Connection>,
    transport: Transport,
    period: Period,
    historySummary: HistorySummary?,
    firewallActive: Boolean,
    isEn: Boolean = false,
    open: (String, Boolean) -> Unit
) {
    val palette = LocalNetScopePalette.current
    var metric by rememberSaveable { mutableIntStateOf(0) }
    var moment by remember { mutableLongStateOf(System.currentTimeMillis()) }
    LaunchedEffect(Unit) {
        while (true) {
            delay(5000)
            moment = System.currentTimeMillis()
        }
    }
    val matching = remember(events, transport) { events.filter { it.allowed && transport.accepts(it.link) } }
    val volumes = remember(events, transport, moment) {
        val data = Firewall.volumes(moment).filterKeys { transport.accepts(it) }
        List(12) { i -> data.values.sumOf { it[i] } }
    }
    val slot = moment / INTERVAL
    var focus by remember(slot, transport) { mutableIntStateOf(11) }
    val clock = remember { DateTimeFormatter.ofPattern("HH:mm").withZone(ZoneId.systemDefault()) }
    fun time(index: Int) = clock.format(Instant.ofEpochMilli((slot - 11 + index) * INTERVAL))

    val hasAnyTraffic = volumes.any { it > 0L } || (historySummary?.totalFlows ?: 0L) > 0L || matching.isNotEmpty()

    GlassCard(radius = 16.dp, padding = 16.dp) {
        Row(Modifier.fillMaxWidth(), horizontalArrangement = Arrangement.SpaceBetween) {
            Text(
                if (isEn) "VPN • last hour" else "Трафік VPN • за годину",
                color = palette.muted,
                fontSize = 12.sp,
                fontWeight = FontWeight.Medium
            )
            Text(
                if (!firewallActive && !hasAnyTraffic) (if (isEn) "Not started" else "Не розпочато")
                else bytes(volumes.sum(), isEn),
                color = if (!firewallActive && !hasAnyTraffic) palette.muted else palette.mint,
                fontFamily = FontFamily.Monospace,
                fontSize = 12.sp,
                fontWeight = FontWeight.SemiBold
            )
        }

        // Smooth Variant-1 emerald wave Canvas chart
        SmoothTrafficWave(
            values = volumes,
            selectedIndex = focus,
            onSelect = { focus = it }
        )

        Row(Modifier.fillMaxWidth(), horizontalArrangement = Arrangement.SpaceBetween) {
            Text(time(0), color = palette.muted, fontSize = 11.sp, fontFamily = FontFamily.Monospace)
            Text("${time(focus)} • ${bytes(volumes[focus], isEn)}", color = palette.mint, fontSize = 12.sp, fontFamily = FontFamily.Monospace)
            Text(if (isEn) "Now" else "Зараз", color = palette.muted, fontSize = 11.sp, fontFamily = FontFamily.Monospace)
        }

        if (!firewallActive) {
            Text(
                if (isEn) "⏸ Accounting paused while firewall is off (zero slots reflect pause, not zero traffic)."
                else "⏸ Облік на паузі, поки фаєрвол вимкнено (нульові проміжки означають відсутність моніторингу).",
                color = palette.muted.copy(alpha = 0.8f),
                fontSize = 11.sp
            )
        }

        if (historySummary != null && historySummary.totalFlows > 0) {
            HorizontalDivider(color = palette.panelBorder)
            val ratio = (historySummary.knownDomainFlows * 100 / historySummary.totalFlows.coerceAtLeast(1))
            Text(
                if (isEn) "Local History (${period.labelEn})" else "Локальна історія (${period.label})",
                fontSize = 15.sp,
                fontWeight = FontWeight.SemiBold
            )
            Text(
                "↓ ${bytes(historySummary.totalRx, isEn)}  ↑ ${bytes(historySummary.totalTx, isEn)}  •  " +
                    (if (isEn) "Flows" else "Потоків") + ": ${historySummary.totalFlows}  •  " +
                    (if (isEn) "Domains" else "Домени") + ": $ratio%",
                color = palette.muted,
                fontSize = 12.sp,
                fontFamily = FontFamily.Monospace
            )
        }

        val useDisk = historySummary != null && historySummary.totalFlows > 0
        if (useDisk || matching.isNotEmpty()) {
            HorizontalDivider(color = palette.panelBorder)
            Text(if (isEn) "Destinations" else "Напрямки", fontSize = 16.sp, fontWeight = FontWeight.SemiBold)
            Choices(
                if (isEn) listOf("By count", "By bytes") else listOf("За кількістю", "За обсягом"),
                metric
            ) { metric = it }

            val countryRows = remember(matching, historySummary, metric) {
                if (useDisk) {
                    historySummary.topCountries.sortedWith(
                        compareByDescending<Destination> { if (metric == 1) it.total else it.count.toLong() }
                            .thenBy { it.key }
                    ).take(5)
                } else {
                    topDestinations(matching, metric == 1) { it.country }
                }
            }
            if (countryRows.isNotEmpty()) {
                CountryDestinationsMap(countryRows, isEn) { code -> open(code, true) }
            }

            for (geo in listOf(false, true)) {
                val rows = remember(matching, historySummary, metric, geo) {
                    if (useDisk) {
                        val src = if (geo) historySummary.topCountries else historySummary.topDomains
                        src.sortedWith(
                            compareByDescending<Destination> { if (metric == 1) it.total else it.count.toLong() }
                                .thenBy { it.key }
                        ).take(5)
                    } else {
                        topDestinations(matching, metric == 1) { if (geo) it.country else it.domain }
                    }
                }
                val foundText = if (useDisk) {
                    if (geo) "${rows.size}" else "${historySummary.knownDomainFlows} / ${historySummary.totalFlows}"
                } else {
                    val found = matching.count { if (geo) it.country != null else it.domain != null }
                    "$found / ${matching.size}"
                }
                val label = if (geo) (if (isEn) "IP Countries" else "Країни IP") else (if (isEn) "Domains (TLS / QUIC / DNS)" else "Домени (TLS / QUIC / DNS)")
                Text("$label  ·  $foundText", fontWeight = FontWeight.SemiBold, fontSize = 13.sp, color = palette.muted)
                if (rows.isEmpty()) Text(
                    if (geo) (if (isEn) "Country unknown" else "Країну не визначено")
                    else (if (isEn) "No visible domains" else "Немає визначених доменів"),
                    color = palette.muted,
                    fontSize = 12.sp
                )
                for (row in rows) {
                    Row(Modifier.fillMaxWidth().clickable { open(row.key, geo) }.padding(vertical = 4.dp)) {
                        Text(
                            if (geo) countryName(row.key, isEn) else row.key,
                            Modifier.weight(1f),
                            maxLines = 1,
                            overflow = TextOverflow.Ellipsis,
                            fontSize = 13.sp
                        )
                        Text(
                            if (metric == 0) row.count.toString() else bytes(row.total, isEn),
                            color = palette.mint,
                            fontFamily = FontFamily.Monospace,
                            fontSize = 13.sp
                        )
                    }
                }
            }
            Text("IP Geolocation by DB-IP.com", color = palette.muted.copy(alpha = 0.75f), fontSize = 11.sp)
        }
    }
}
