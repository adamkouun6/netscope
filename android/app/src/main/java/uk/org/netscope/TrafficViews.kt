package uk.org.netscope

import androidx.compose.foundation.*
import androidx.compose.foundation.selection.toggleable
import androidx.compose.foundation.relocation.*
import androidx.compose.foundation.layout.*
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material3.*
import androidx.compose.runtime.*
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.draw.drawWithContent
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.semantics.*
import androidx.compose.ui.text.font.FontFamily
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.*

@Composable
fun Choices(labels: List<String>, index: Int, choose: (Int) -> Unit) {
    BoxWithConstraints(Modifier.fillMaxWidth()) {
        val longest = labels.maxOfOrNull { it.length } ?: 0
        val labelWidth = longest * 8f * androidx.compose.ui.platform.LocalDensity.current.fontScale
        ChoiceStrip(labels, index, maxWidth.value < labels.size * (labelWidth + 16), choose)
    }
}

@Composable
fun ScrollableChoices(labels: List<String>, index: Int, choose: (Int) -> Unit) {
    ChoiceStrip(labels, index, true, choose)
}

@Composable
private fun ChoiceStrip(labels: List<String>, index: Int, scrollable: Boolean, choose: (Int) -> Unit) {
    val p = LocalNetScopePalette.current
    val scroll = rememberScrollState()
    val track = Modifier.fillMaxWidth().clip(RoundedCornerShape(12.dp)).background(p.panel)
    Row(
        modifier = (if (scrollable) track.drawWithContent {
            drawContent()
            val edge = 24.dp.toPx()
            if (scroll.canScrollBackward) drawRect(androidx.compose.ui.graphics.Brush.horizontalGradient(
                listOf(p.panel, Color.Transparent), endX = edge))
            if (scroll.canScrollForward) drawRect(androidx.compose.ui.graphics.Brush.horizontalGradient(
                listOf(Color.Transparent, p.panel), startX = size.width - edge, endX = size.width))
        }.horizontalScroll(scroll) else track).padding(4.dp),
        horizontalArrangement = Arrangement.spacedBy(4.dp)
    ) {
        labels.forEachIndexed { i, label ->
            val active = i == index
            val shape = RoundedCornerShape(8.dp)
            val item = if (scrollable) {
                val requester = remember { BringIntoViewRequester() }
                LaunchedEffect(active) { if (active) requester.bringIntoView() }
                Modifier.bringIntoViewRequester(requester)
            } else Modifier.weight(1f)
            Box(
                item.heightIn(min = 48.dp).clip(shape)
                    .then(if (active) Modifier.background(p.panelTop).border(1.dp, p.panelBorder, shape) else Modifier)
                    .semantics { selected = active }
                    .clickable(role = Role.Tab) { choose(i) }
                    .padding(horizontal = if (scrollable) 8.dp else 4.dp, vertical = 8.dp),
                contentAlignment = Alignment.Center
            ) {
                Text(label, color = if (active) p.onSurface else p.muted, fontSize = 13.sp,
                    fontWeight = if (active) FontWeight.Medium else FontWeight.Normal,
                    maxLines = 1, overflow = TextOverflow.Ellipsis)
            }
        }
    }
}

@Composable
fun ReportCard(traffic: Traffic, transport: Transport, isEn: Boolean = false) {
    val palette = LocalNetScopePalette.current
    val usage = transport.usage(traffic)
    GlassCard(radius = 16.dp, padding = 20.dp) {
        Text(
            if (isEn) "Traffic volume" else "Обсяг трафіку",
            color = palette.muted,
            fontSize = 12.sp,
            fontWeight = FontWeight.Medium
        )
        Text(
            bytes(usage.total, isEn),
            fontSize = 34.sp,
            fontWeight = FontWeight.SemiBold,
            fontFamily = FontFamily.Monospace
        )
        Text(
            "↓ ${bytes(usage.down, isEn)}      ↑ ${bytes(usage.up, isEn)}",
            color = palette.muted,
            fontFamily = FontFamily.Monospace,
            fontSize = 13.sp
        )
        if (transport == Transport.BOTH) {
            LinearProgressIndicator(
                progress = { traffic.wifi.total.toFloat() / usage.total.coerceAtLeast(1) },
                modifier = Modifier.fillMaxWidth().height(6.dp).clip(RoundedCornerShape(99.dp)),
                color = palette.mint,
                trackColor = if (usage.total == 0L) palette.pillBg else palette.violet.copy(alpha = 0.55f)
            )
            Row(Modifier.fillMaxWidth(), horizontalArrangement = Arrangement.SpaceBetween) {
                Text("Wi-Fi  ${bytes(traffic.wifi.total, isEn)}", color = palette.mint, fontSize = 12.sp, fontFamily = FontFamily.Monospace)
                Text("${if (isEn) "Mobile" else "Мобільна"}  ${bytes(traffic.cellular.total, isEn)}", color = palette.violet, fontSize = 12.sp, fontFamily = FontFamily.Monospace)
            }
        }
        Text(
            if (isEn) "Android system stats may update with a slight delay." else "Системні дані Android можуть оновлюватися із затримкою.",
            color = palette.muted,
            fontSize = 11.sp
        )
    }
}

@Composable
fun RankedApps(snapshot: Snapshot, transport: Transport, isEn: Boolean = false, open: (Program) -> Unit) {
    val palette = LocalNetScopePalette.current
    val totals = snapshot.totals ?: return
    val report = remember(snapshot, transport) { ranking(snapshot.apps, totals, transport) }
    val total = transport.usage(snapshot.sum ?: Traffic()).total
    val maxApp = report.leaders.firstOrNull()?.let { transport.usage(totals.getValue(it.uid)).total }?.coerceAtLeast(1L) ?: 1L
    GlassCard(radius = 16.dp, padding = 16.dp) {
        Row(Modifier.fillMaxWidth(), horizontalArrangement = Arrangement.SpaceBetween, verticalAlignment = Alignment.CenterVertically) {
            Text(if (isEn) "Top apps" else "Найбільші витрати", fontSize = 12.sp, fontWeight = FontWeight.Medium, color = palette.muted)
            Text(if (isEn) "Top 5" else "Топ 5", fontSize = 11.sp, fontFamily = FontFamily.Monospace, color = palette.muted)
        }
        Column(verticalArrangement = Arrangement.spacedBy(4.dp)) {
            for (app in report.leaders) {
                val value = transport.usage(totals.getValue(app.uid)).total
                val shared = snapshot.apps.count { it.uid == app.uid } > 1
                val pct = (value.toFloat() / maxApp.toFloat()).coerceIn(0.06f, 1f)
                Box(
                    Modifier
                        .fillMaxWidth()
                        .clip(RoundedCornerShape(8.dp))
                        .clickable { open(app) }
                ) {
                    // Variant 5 inline translucent emerald fill bar behind app row
                    Box(
                        Modifier
                            .matchParentSize()
                            .fillMaxWidth(pct)
                            .background(palette.mint.copy(alpha = 0.13f))
                    )
                    Row(
                        Modifier.fillMaxWidth().padding(horizontal = 12.dp, vertical = 8.dp),
                        verticalAlignment = Alignment.CenterVertically
                    ) {
                        Text(
                            if (shared) "UID ${app.uid}" else app.name,
                            Modifier.weight(1f),
                            maxLines = 1,
                            overflow = TextOverflow.Ellipsis,
                            fontWeight = FontWeight.Medium,
                            fontSize = 13.sp
                        )
                        Text(bytes(value, isEn), color = palette.mint, fontFamily = FontFamily.Monospace, fontWeight = FontWeight.SemiBold, fontSize = 12.sp)
                    }
                }
            }
        }
        if (report.remaining > 0) {
            Text(
                "${if (isEn) "Other apps & system" else "Інші програми й система"} • ${bytes(report.remaining, isEn)}",
                color = palette.muted,
                fontFamily = FontFamily.Monospace,
                fontSize = 11.sp
            )
        }
        if (total == 0L) {
            Text(
                if (isEn) "No traffic recorded by Android for this period." else "Android не зафіксував трафіку за цей період.",
                color = palette.muted,
                fontSize = 12.sp
            )
        }
    }
}

@Composable
fun AppDetails(
    app: Program,
    snapshot: Snapshot,
    period: Period,
    status: Protection,
    mask: Int,
    appEvents: List<Connection>,
    isEn: Boolean,
    toggle: (Int) -> Unit,
    close: () -> Unit,
    journal: () -> Unit
) {
    val palette = LocalNetScopePalette.current
    val shared = snapshot.apps.filter { it.uid == app.uid }
    val appDomains = remember(appEvents) { topDestinations(appEvents, byBytes = false) { it.domain }.take(4) }
    val appCountries = remember(appEvents) { topDestinations(appEvents, byBytes = false) { it.country }.take(3) }

    AlertDialog(
        onDismissRequest = close,
        containerColor = palette.panel,
        title = { Text(app.name, fontWeight = FontWeight.SemiBold) },
        text = {
            Column(
                Modifier.fillMaxWidth().verticalScroll(rememberScrollState()),
                verticalArrangement = Arrangement.spacedBy(12.dp)
            ) {
                Text(app.pkg, color = palette.muted, fontFamily = FontFamily.Monospace, fontSize = 12.sp)
                if (app.isSystem) Text(if (isEn) "Android system component" else "Системний компонент Android", color = palette.muted, fontSize = 12.sp)
                if (shared.size > 1) {
                    Text(
                        if (isEn) "Shared UID ${app.uid} (${shared.size} apps): rule applies to group — ${shared.joinToString { it.name }}"
                        else "Спільний UID ${app.uid} (${shared.size} програм): правило застосовується до всієї групи — ${shared.joinToString { it.name }}",
                        color = palette.warn,
                        fontSize = 12.sp
                    )
                }
                BehaviorDetails(app.pkg, snapshot.installs[app.pkg], isEn)
                Text(period.title(isEn), color = palette.mint, fontWeight = FontWeight.SemiBold)
                val traffic = snapshot.totals?.let { it[app.uid] ?: Traffic() }
                if (traffic == null) Text(if (isEn) "Android usage access required." else "Потрібен доступ до статистики Android.", color = palette.muted)
                else for (type in Transport.entries) {
                    val amount = type.usage(traffic)
                    Text("${type.title(isEn)} • ${bytes(amount.total, isEn)}", fontWeight = FontWeight.SemiBold, fontSize = 13.sp)
                    Text("↓ ${bytes(amount.down, isEn)}     ↑ ${bytes(amount.up, isEn)}", color = palette.muted, fontFamily = FontFamily.Monospace, fontSize = 12.sp)
                }
                if (appDomains.isNotEmpty() || appCountries.isNotEmpty()) {
                    HorizontalDivider(color = palette.panelBorder)
                    Text(if (isEn) "Observed Destinations" else "Виявлені напрямки", color = palette.mint, fontWeight = FontWeight.SemiBold, fontSize = 13.sp)
                    for (d in appDomains) {
                        Row(Modifier.fillMaxWidth(), horizontalArrangement = Arrangement.SpaceBetween) {
                            Text(d.key, fontFamily = FontFamily.Monospace, fontSize = 11.sp, maxLines = 1, overflow = TextOverflow.Ellipsis, modifier = Modifier.weight(1f))
                            Text("${d.count}", color = palette.mint, fontFamily = FontFamily.Monospace, fontSize = 11.sp)
                        }
                    }
                    if (appCountries.isNotEmpty()) {
                        Text(
                            appCountries.joinToString(" • ") { "${countryName(it.key, isEn)} (${it.count})" },
                            color = palette.muted,
                            fontSize = 11.sp
                        )
                    }
                }
                HorizontalDivider(color = palette.panelBorder)
                val linkName = status.link.displayName(isEn)
                Text(
                    when {
                        status.error != null -> if (isEn) "Firewall error" else "Помилка фаєрвола"
                        status.snoozeUntilMs > android.os.SystemClock.elapsedRealtime() -> if (isEn) "Firewall paused" else "Фаєрвол на паузі"
                        !status.active -> if (isEn) "Firewall off" else "Фаєрвол вимкнено"
                        status.standby -> "${if (isEn) "Standby" else "Очікування"} • $linkName"
                        app.pkg in status.blocked -> "${if (isEn) "Blocked" else "Заблоковано"} • $linkName"
                        app.pkg in status.monitored -> "${if (isEn) "Monitoring" else "Моніторинг"} • $linkName"
                        else -> "${if (isEn) "Allowed" else "Дозволено"} • $linkName"
                    },
                    color = when {
                        status.error != null -> androidx.compose.material3.MaterialTheme.colorScheme.error
                        status.snoozeUntilMs > android.os.SystemClock.elapsedRealtime() -> palette.warn
                        !status.active || status.standby -> palette.muted
                        app.pkg in status.blocked -> palette.warn
                        else -> palette.mint
                    },
                    fontWeight = FontWeight.SemiBold
                )
                if (NativeStack.available) {
                    val monChecked = mask and 4 != 0
                    val monLabel = if (isEn) "Connection monitoring" else "Моніторинг з'єднань"
                    Row(
                        Modifier
                            .fillMaxWidth()
                            .heightIn(min = 48.dp)
                            .toggleable(value = monChecked, role = Role.Switch, onValueChange = { toggle(4) }),
                        verticalAlignment = Alignment.CenterVertically
                    ) {
                        Text(monLabel, Modifier.weight(1f))
                        Switch(checked = monChecked, onCheckedChange = null)
                    }
                    Text(
                        if (isEn) "Local VPN forwards TCP/UDP, resolves domains (TLS SNI, QUIC, cache) and IP country. HTTPS is never decrypted."
                        else "Локальний VPN пересилає TCP і UDP, визначає домени (TLS SNI, QUIC, кеш) і країну IP. HTTPS не розшифровується.",
                        fontSize = 12.sp,
                        color = palette.muted
                    )
                }
                for (bit in listOf(1, 2)) {
                    val allowedBit = mask and bit == 0
                    Row(
                        Modifier
                            .fillMaxWidth()
                            .heightIn(min = 48.dp)
                            .toggleable(value = allowedBit, role = Role.Switch, onValueChange = { toggle(bit) }),
                        verticalAlignment = Alignment.CenterVertically
                    ) {
                        Text(
                            if (bit == 1) (if (isEn) "Allow Wi-Fi" else "Дозволити Wi-Fi")
                            else (if (isEn) "Allow Mobile data" else "Дозволити мобільну мережу"),
                            Modifier.weight(1f)
                        )
                        Switch(checked = allowedBit, onCheckedChange = null)
                    }
                }
                val screenOffChecked = mask and 8 != 0
                Row(
                    Modifier
                        .fillMaxWidth()
                        .heightIn(min = 48.dp)
                        .toggleable(value = screenOffChecked, role = Role.Switch, onValueChange = { toggle(8) }),
                    verticalAlignment = Alignment.CenterVertically
                ) {
                    Column(Modifier.weight(1f)) {
                        Text(if (isEn) "Block when screen is off" else "Блокувати при вимкненому екрані")
                        Text(
                            if (isEn) "Cuts background access after the screen turns off."
                            else "Перекриває фоновий трафік після вимкнення екрана.",
                            color = palette.muted,
                            fontSize = 11.sp
                        )
                    }
                    Switch(checked = screenOffChecked, onCheckedChange = null)
                }
            }
        },
        confirmButton = { GlassActionButton(if (isEn) "Done" else "Готово", onClick = close) },
        dismissButton = { TextButton(onClick = journal) { Text(if (isEn) "App Journal" else "Журнал програми") } }
    )
}

@Composable
internal fun JournalControl(label: String, active: Boolean, onClick: () -> Unit) {
    val p = LocalNetScopePalette.current
    val shape = RoundedCornerShape(8.dp)
    Box(Modifier.heightIn(min = 48.dp).clip(shape)
        .background(if (active) p.mintDeep else p.panelTop)
        .border(1.dp, p.panelBorder, shape)
        .semantics { selected = active }
        .clickable(role = Role.Button, onClick = onClick)
        .padding(horizontal = 12.dp, vertical = 8.dp), contentAlignment = Alignment.Center) {
        Text(label, color = if (active) p.mint else p.secondary, fontSize = 13.sp, fontWeight = FontWeight.Medium)
    }
}

@Composable
fun EventRow(
    event: Connection,
    app: Program?,
    isEn: Boolean = false,
    repeatCount: Int = 1,
    globalDomain: Boolean = false,
    globalCountry: Boolean = false,
    isDomainBlocked: Boolean = false,
    isCountryBlocked: Boolean = false,
    onClick: () -> Unit,
    onLookup: ((String) -> Unit)? = null,
    onToggleBlockDomain: ((String) -> Unit)? = null,
    onToggleBlockCountry: ((String) -> Unit)? = null
) {
    val palette = LocalNetScopePalette.current
    GlassCard(radius = 16.dp, padding = 16.dp, onClick = if (app != null) onClick else null) {
        Row(Modifier.fillMaxWidth(), verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(8.dp)) {
            Column(Modifier.weight(1f), verticalArrangement = Arrangement.spacedBy(2.dp)) {
                Row(verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                    Text(
                        app?.name ?: event.pkg,
                        fontWeight = FontWeight.SemiBold,
                        fontSize = 14.sp,
                        maxLines = 1,
                        overflow = TextOverflow.Ellipsis,
                        modifier = Modifier.weight(1f, fill = false)
                    )
                    if (repeatCount > 1) {
                        Box(
                            Modifier
                                .clip(RoundedCornerShape(6.dp))
                                .background(palette.panelTop)
                                .padding(horizontal = 4.dp, vertical = 1.dp)
                        ) {
                            Text("×$repeatCount", color = palette.secondary, fontFamily = FontFamily.Monospace, fontSize = 11.sp, fontWeight = FontWeight.SemiBold)
                        }
                    }
                    val proto = if (event.protocol == 6) "TCP" else "UDP"
                    Text(
                        "$proto:${event.port}",
                        color = palette.muted,
                        fontFamily = FontFamily.Monospace,
                        fontSize = 11.sp
                    )
                    event.domainSource?.let { src ->
                        Box(
                            Modifier
                                .clip(RoundedCornerShape(6.dp))
                                .background(palette.mintDeep)
                                .padding(horizontal = 4.dp, vertical = 1.dp)
                        ) {
                            Text(src, color = palette.mintBright, fontSize = 11.sp, fontFamily = FontFamily.Monospace, fontWeight = FontWeight.SemiBold)
                        }
                    }
                }
                Text(
                    event.domain ?: event.address,
                    color = if (event.allowed) palette.mint else palette.warn,
                    fontFamily = FontFamily.Monospace,
                    fontSize = 12.sp,
                    maxLines = 1,
                    overflow = TextOverflow.Ellipsis
                )
                val meta = buildString {
                    append(android.text.format.DateFormat.format("HH:mm:ss", event.time))
                    append(" • ")
                    append(event.link.displayName(isEn))
                    event.country?.let { append(" • ${countryName(it, isEn)}") }
                }
                Text(meta, color = palette.muted, fontSize = 11.sp, maxLines = 1, overflow = TextOverflow.Ellipsis)
            }

            Column(horizontalAlignment = Alignment.End, verticalArrangement = Arrangement.spacedBy(4.dp)) {
                Box(
                    Modifier
                        .clip(RoundedCornerShape(8.dp))
                        .background(if (event.allowed) palette.mintDeep else palette.warnBg)
                        .padding(horizontal = 8.dp, vertical = 4.dp)
                ) {
                    Text(
                        if (event.allowed) "OK" else "DROP",
                        color = if (event.allowed) palette.mintBright else palette.warn,
                        fontFamily = FontFamily.Monospace,
                        fontWeight = FontWeight.SemiBold,
                        fontSize = 11.sp
                    )
                }
                Text(
                    if (event.allowed) bytes(event.usage.total, isEn) else "${event.packets} " + (if (isEn) "pkt" else "пак."),
                    color = palette.muted,
                    fontFamily = FontFamily.Monospace,
                    fontSize = 11.sp
                )
            }
        }
        if (onLookup != null || onToggleBlockDomain != null || onToggleBlockCountry != null) {
            FlowRow(
                Modifier.fillMaxWidth().padding(top = 2.dp),
                horizontalArrangement = Arrangement.spacedBy(12.dp),
                verticalArrangement = Arrangement.spacedBy(4.dp)
            ) {
                if (onToggleBlockDomain != null && event.domain != null) {
                    Box(
                        Modifier
                            .heightIn(min = 48.dp)
                            .clip(RoundedCornerShape(8.dp))
                            .clickable(role = Role.Button) { onToggleBlockDomain(event.domain) }
                            .padding(horizontal = 6.dp, vertical = 10.dp),
                        contentAlignment = Alignment.Center
                    ) {
                        Text(
                            if (globalDomain) (if (isEn) "Global domain rule ›" else "Спільне правило домену ›")
                            else if (isDomainBlocked) (if (isEn) "Unblock domain" else "Розблокувати домен")
                            else (if (isEn) "Block domain" else "Блок. домен"),
                            color = if (isDomainBlocked) palette.mint else palette.warn,
                            fontSize = 12.sp,
                            fontWeight = FontWeight.SemiBold
                        )
                    }
                }
                if (onToggleBlockCountry != null && event.country != null) {
                    Box(
                        Modifier
                            .heightIn(min = 48.dp)
                            .clip(RoundedCornerShape(8.dp))
                            .clickable(role = Role.Button) { onToggleBlockCountry(event.country) }
                            .padding(horizontal = 6.dp, vertical = 10.dp),
                        contentAlignment = Alignment.Center
                    ) {
                        Text(
                            if (globalCountry) (if (isEn) "Global country rule ›" else "Спільне правило країни ›")
                            else if (isCountryBlocked) (if (isEn) "Unblock ${event.country}" else "Розбл. ${event.country}")
                            else (if (isEn) "Block ${event.country}" else "Блок. ${event.country}"),
                            color = if (isCountryBlocked) palette.mint else palette.warn,
                            fontSize = 12.sp,
                            fontWeight = FontWeight.SemiBold
                        )
                    }
                }
                if (onLookup != null) {
                    val target = event.domain ?: event.address
                    Box(
                        Modifier
                            .heightIn(min = 48.dp)
                            .clip(RoundedCornerShape(8.dp))
                            .clickable(role = Role.Button) { onLookup(target) }
                            .padding(horizontal = 6.dp, vertical = 10.dp),
                        contentAlignment = Alignment.Center
                    ) {
                        Text(
                            if (isEn) "Inspect ↗" else "Перевірити ↗",
                            color = palette.mint,
                            fontSize = 12.sp,
                            fontWeight = FontWeight.SemiBold
                        )
                    }
                }
            }
        }
    }
}
