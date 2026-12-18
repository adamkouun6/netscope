package uk.org.netscope

import androidx.compose.foundation.background
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.*
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material3.*
import androidx.compose.runtime.*
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.text.TextStyle
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextAlign
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import kotlinx.coroutines.launch
import java.util.Locale

/** Column labels and source for each website dataset; mirrors components/analytics.tsx. */
private data class TableSpec(val cols: List<String>, val colsEn: List<String>, val source: String)

private val tableSpecs = mapOf(
    "atlas" to TableSpec(
        listOf("Країна", "ASN", "IPv4-адреси", "Виділення IPv6"),
        listOf("Country", "ASN", "IPv4 addresses", "IPv6 allocations"),
        "NRO"
    ),
    "asn" to TableSpec(listOf("ASN", "Організація", "Видно у BGP"), listOf("ASN", "Organisation", "Seen in BGP"), "RIPEstat"),
    "zones" to TableSpec(listOf("Зона", "Тип", "Адміністратор"), listOf("Zone", "Type", "Manager"), "IANA"),
    "top_level_domain" to TableSpec(listOf("Зона", "Сайтів, %"), listOf("Zone", "Sites, %"), "W3Techs"),
    "content_management" to TableSpec(
        listOf("CMS", "Усі сайти, %", "Серед CMS, %"),
        listOf("CMS", "All sites, %", "Among CMS, %"),
        "W3Techs"
    ),
    "email_server" to TableSpec(listOf("Провайдер", "Сайтів, %"), listOf("Provider", "Sites, %"), "W3Techs"),
    "dns_server" to TableSpec(listOf("Провайдер", "Сайтів, %"), listOf("Provider", "Sites, %"), "W3Techs"),
    "web_hosting" to TableSpec(listOf("Провайдер", "Сайтів, %"), listOf("Provider", "Sites, %"), "W3Techs")
)

private val yesValues = setOf("Так", "Yes", "true")

/** "Updated 14:20 · Ookla" or "Offline copy from 17.12 14:20 · Ookla". */
@Composable
internal fun FreshnessLine(url: String, source: String, isEn: Boolean, data: Any?) {
    val palette = LocalNetScopePalette.current
    // `data` is the loaded dataset; it makes this line recompose when the data arrives.
    if (data == null) return
    val info = NetScopeApi.freshness(url) ?: return
    val (at, stale) = info
    val time = android.text.format.DateFormat.format(if (stale) "dd.MM HH:mm" else "HH:mm", at).toString()
    Text(
        (if (stale) (if (isEn) "Offline copy from $time" else "Офлайн-копія від $time")
        else (if (isEn) "Updated $time" else "Оновлено о $time")) + " · $source",
        color = if (stale) palette.warn else palette.muted,
        fontSize = 12.sp,
        style = TextStyle(fontFeatureSettings = "tnum")
    )
}


private fun fmt0(v: Double) = "%.0f".format(Locale.US, v)

@Composable
fun WebsiteAnalyticsSection(
    vm: NetScopeViewModel,
    apiBaseUrl: String,
    isEn: Boolean,
    ownLastSpeed: SpeedMeasurement?,
    fieldColors: TextFieldColors
) {
    val palette = LocalNetScopePalette.current
    val scope = rememberCoroutineScope()

    // 0=Ukraine, 1=World, 2=Compare, 3=Providers, 4=Atlas+Backbone, 5=ASN, 6=Zones, 7=WebTech
    // Shown as three groups: Speed (0-2), Providers (3), References (4-7).
    var topic by vm.analyticsTopic
    var search by rememberSaveable(topic) { mutableStateOf("") }

    var speedData by remember { mutableStateOf<SpeedAnalyticsDataset?>(null) }
    var speedLoading by remember { mutableStateOf(false) }
    var speedErr by remember { mutableStateOf<String?>(null) }
    var mobileMode by rememberSaveable { mutableStateOf(false) }
    var citiesMode by rememberSaveable { mutableStateOf(false) }
    var sortMetric by rememberSaveable { mutableIntStateOf(0) } // 0=Down, 1=Up, 2=Ping

    var providers by remember { mutableStateOf<List<OoklaProviderPlace>?>(null) }
    var community by remember { mutableStateOf<List<ProviderRankItem>?>(null) }
    var provLoading by remember { mutableStateOf(false) }
    var provErr by remember { mutableStateOf<String?>(null) }

    var backbone by remember { mutableStateOf<List<BackboneItem>?>(null) }
    var tableRows by remember { mutableStateOf<Map<String, List<List<String>>>>(emptyMap()) }
    var tableLoading by remember { mutableStateOf<Set<String>>(emptySet()) }
    var tableErr by remember { mutableStateOf<Map<String, String>>(emptyMap()) }
    var webTechKind by rememberSaveable { mutableIntStateOf(0) } // 0=CMS, 1=Email, 2=DNS, 3=Hosting
    var zonesMarket by rememberSaveable { mutableStateOf(false) }

    var identity by remember { mutableStateOf<IpIdentity?>(null) }
    var reload by remember { mutableIntStateOf(0) }
    var pickedArea by rememberSaveable { mutableStateOf<String?>(null) }

    fun fmt1(v: Double) = "%.1f".format(if (isEn) Locale.US else Locale.forLanguageTag("uk"), v)
    fun ensureSpeedData() {
        if (speedData != null || speedLoading) return
        speedLoading = true; speedErr = null
        scope.launch {
            NetScopeApi.fetchSpeedAnalytics(apiBaseUrl)
                .onSuccess { speedData = it }
                .onFailure { speedErr = it.message }
            speedLoading = false
        }
    }

    fun ensureTable(key: String) {
        if (tableRows.containsKey(key) || key in tableLoading) return
        tableLoading = tableLoading + key
        tableErr = tableErr - key
        scope.launch {
            NetScopeApi.fetchTableAnalytics(apiBaseUrl, key)
                .onSuccess { rows -> tableRows = tableRows + (key to rows) }
                .onFailure { tableErr = tableErr + (key to (it.message ?: "")) }
            tableLoading = tableLoading - key
        }
    }

    LaunchedEffect(topic, webTechKind, zonesMarket, apiBaseUrl, reload) {
        when (topic) {
            0, 1 -> ensureSpeedData()
            2 -> {
                ensureSpeedData()
                if (identity == null) NetScopeApi.fetchIdentity(apiBaseUrl).onSuccess { identity = it }
            }
            3 -> if (providers == null && community == null && !provLoading) {
                provLoading = true; provErr = null
                scope.launch {
                    NetScopeApi.fetchProvidersAnalytics(apiBaseUrl).onSuccess { providers = it }.onFailure { provErr = it.message }
                    NetScopeApi.fetchSpeedCommunity(apiBaseUrl).onSuccess { community = it }
                    provLoading = false
                }
            }
            4 -> {
                if (backbone == null) {
                    scope.launch { NetScopeApi.fetchBackbone(apiBaseUrl).onSuccess { backbone = it } }
                }
                ensureTable("atlas")
            }
            5 -> ensureTable("asn")
            6 -> ensureTable(if (zonesMarket) "top_level_domain" else "zones")
            7 -> ensureTable(listOf("content_management", "email_server", "dns_server", "web_hosting")[webTechKind])
        }
    }

    val group = when (topic) { in 0..2 -> 0; 3 -> 1; else -> 2 }
    Choices(
        if (isEn) listOf("Speed", "ISPs", "References") else listOf("Швидкість", "Провайдери", "Довідники"),
        group
    ) { g -> topic = when (g) { 0 -> 0; 1 -> 3; else -> 4 } }
    when (group) {
        0 -> Choices(if (isEn) listOf("Ukraine", "World", "Mine") else listOf("Україна", "Світ", "Моя"), topic) { topic = it }
        2 -> ScrollableChoices(
            if (isEn) listOf("Atlas", "ASN", "Zones", "Web") else listOf("Атлас", "ASN", "Зони", "Веб"),
            topic - 4
        ) { topic = it + 4 }
    }

    when (topic) {
        0, 1 -> {
            val isGlobal = topic == 1
            GlassCard(radius = 16.dp, padding = 16.dp) {
                Text(
                    if (isGlobal) (if (isEn) "Global speed ranking" else "Світовий рейтинг швидкості")
                    else (if (isEn) "Internet speed in Ukraine" else "Швидкість інтернету в Україні"),
                    fontSize = 17.sp,
                    fontWeight = FontWeight.SemiBold
                )
                FreshnessLine("$apiBaseUrl/analytics/speed.json",
                    "Ookla Open Data" + (speedData?.period?.takeIf { it.isNotBlank() }?.let { " · $it" } ?: ""), isEn, speedData)
                var filters by rememberSaveable { mutableStateOf(false) }
                val connection = if (mobileMode) (if (isEn) "Mobile" else "Мобільний") else (if (isEn) "Fixed" else "Фіксований")
                val area = if (isGlobal) "" else if (citiesMode) (if (isEn) " · Cities" else " · Міста") else (if (isEn) " · Regions" else " · Області")
                TextButton(onClick = { filters = !filters }) { Text(connection + area + if (filters) " ▴" else " ▾") }
                if (filters) {
                Choices(if (isEn) listOf("Fixed", "Mobile") else listOf("Фіксований", "Мобільний"), if (mobileMode) 1 else 0) { mobileMode = it == 1 }
                if (!isGlobal) {
                    Choices(if (isEn) listOf("Regions", "Cities") else listOf("Області", "Міста"), if (citiesMode) 1 else 0) { citiesMode = it == 1 }
                }

                }
                OutlinedTextField(
                    value = search,
                    onValueChange = { search = it },
                    singleLine = true,
                    modifier = Modifier.fillMaxWidth(),
                    placeholder = { Text(if (isEn) "Search" else "Пошук", color = palette.muted) },
                    shape = RoundedCornerShape(12.dp),
                    colors = fieldColors
                )

                speedErr?.let { ErrorLine(it, isEn) { speedErr = null; ensureSpeedData() } }
                if (speedLoading && speedData == null) {
                    Text(if (isEn) "Loading Ookla data…" else "Завантажуємо дані Ookla…", color = palette.muted, fontSize = 13.sp)
                }

                speedData?.let { ds ->
                    val raw = when {
                        isGlobal -> ds.world
                        citiesMode -> ds.cities
                        else -> ds.areas
                    }
                    fun down(r: SpeedRankRow) = if (mobileMode) r.mobileDown else r.fixedDown
                    fun up(r: SpeedRankRow) = if (mobileMode) r.mobileUp else r.fixedUp
                    fun ping(r: SpeedRankRow) = if (mobileMode) r.mobilePing else r.fixedPing
                    val filtered = raw.filter { (search.isBlank() || it.name.contains(search, true)) && down(it) > 0 }
                    val sorted = when (sortMetric) {
                        1 -> filtered.sortedByDescending { up(it) }
                        2 -> filtered.sortedBy { ping(it).takeIf { p -> p > 0 } ?: 9999.0 }
                        else -> filtered.sortedByDescending { down(it) }
                    }
                    if (!isGlobal) ds.world.firstOrNull { it.id == "UA" }?.let { ua ->
                        Text(
                            (if (isEn) "Ukraine overall: " else "Україна загалом: ") +
                                "↓ ${fmt1(down(ua))} · ↑ ${fmt1(up(ua))} ${if (isEn) "Mbps" else "Мбіт/с"} · " +
                                "${if (isEn) "ping" else "пінг"} ${fmt0(ping(ua))} ${if (isEn) "ms" else "мс"}",
                            color = palette.muted,
                            fontSize = 12.sp,
                            style = TextStyle(fontFeatureSettings = "tnum")
                        )
                    }

                    // Header doubles as the sort control
                    Row(Modifier.fillMaxWidth().padding(top = 4.dp), verticalAlignment = Alignment.CenterVertically) {
                        Text(if (isEn) "Name" else "Назва", color = palette.muted, fontSize = 12.sp, modifier = Modifier.weight(1f))
                        listOf(
                            if (isEn) "Down" else "Завант.",
                            if (isEn) "Up" else "Віддача",
                            if (isEn) "Ping" else "Пінг"
                        ).forEachIndexed { i, label ->
                            Text(
                                label + if (sortMetric == i) (if (i == 2) " ↑" else " ↓") else "",
                                color = if (sortMetric == i) palette.onSurface else palette.muted,
                                fontSize = 12.sp,
                                fontWeight = if (sortMetric == i) FontWeight.Medium else FontWeight.Normal,
                                textAlign = TextAlign.End,
                                modifier = Modifier
                                    .width(68.dp)
                                    .clickable(role = Role.Button) { sortMetric = i }
                                    .padding(vertical = 12.dp)
                            )
                        }
                    }

                    for ((idx, row) in sorted.take(30).withIndex()) {
                        HorizontalDivider(color = palette.panelBorder)
                        val highlight = row.id == "UA" || row.name.contains("Київ", true)
                        Row(Modifier.fillMaxWidth().padding(vertical = 8.dp), verticalAlignment = Alignment.CenterVertically) {
                            Text(
                                "${idx + 1}. ${row.name}",
                                fontSize = 13.sp,
                                fontWeight = if (highlight) FontWeight.Medium else FontWeight.Normal,
                                color = if (highlight) palette.mint else palette.onSurface,
                                modifier = Modifier.weight(1f),
                                maxLines = 1,
                                overflow = TextOverflow.Ellipsis
                            )
                            listOf(fmt1(down(row)), fmt1(up(row)), fmt0(ping(row))).forEachIndexed { i, v ->
                                Text(
                                    v,
                                    color = if (sortMetric == i) palette.onSurface else palette.muted,
                                    fontSize = if (sortMetric == i) 13.sp else 12.sp,
                                    textAlign = TextAlign.End,
                                    style = TextStyle(fontFeatureSettings = "tnum"),
                                    modifier = Modifier.width(68.dp)
                                )
                            }
                        }
                    }
                    Text(
                        if (isEn) "Mbps for speed, ms for ping" else "Швидкість у Мбіт/с, пінг у мс",
                        color = palette.muted,
                        fontSize = 12.sp
                    )
                }
            }
        }

        2 -> {
            GlassCard(radius = 16.dp, padding = 16.dp) {
                Text(if (isEn) "Compare your speed" else "Порівняння вашої швидкості", fontSize = 17.sp, fontWeight = FontWeight.SemiBold)
                if (ownLastSpeed == null) {
                    Text(
                        if (isEn) "Run a speed test in the Tests tab first to compare your connection with your region and Ukraine."
                        else "Спочатку запустіть спідтест у вкладці «Тести», щоб порівняти результат із вашим регіоном і Україною.",
                        color = palette.muted,
                        fontSize = 13.sp
                    )
                } else speedData?.let { ds ->
                    val isMob = ownLastSpeed.radio.isCellular
                    val city = detectUaCity(identity)
                    val areaCode = pickedArea ?: city?.let { uaCityRegions[it]?.first }
                    val places = listOfNotNull(
                        city?.let { c -> ds.cities.firstOrNull { it.id == c || it.name == c } },
                        areaCode?.let { code -> ds.areas.firstOrNull { it.id == code } },
                        ds.world.firstOrNull { it.id == "UA" }
                    )
                    FreshnessLine("$apiBaseUrl/analytics/speed.json", "Ookla Open Data", isEn, ds)
                    Text(
                        (if (isEn) "Your result · " else "Ваш результат · ") +
                            (if (isMob) (if (isEn) "mobile" else "мобільний") else (if (isEn) "fixed" else "фіксований")),
                        color = palette.muted,
                        fontSize = 12.sp
                    )
                    val mine = listOf(ownLastSpeed.downloadMbps, ownLastSpeed.uploadMbps, ownLastSpeed.idleMs ?: 0.0)
                    Row(Modifier.fillMaxWidth()) {
                        Spacer(Modifier.weight(1f))
                        listOf(if (isEn) "Down" else "Завант.", if (isEn) "Up" else "Віддача", if (isEn) "Ping" else "Пінг").forEach {
                            Text(it, color = palette.muted, fontSize = 12.sp, textAlign = TextAlign.End, modifier = Modifier.width(76.dp))
                        }
                    }
                    Row(Modifier.fillMaxWidth(), verticalAlignment = Alignment.CenterVertically) {
                        Text(if (isEn) "You" else "Ви", fontWeight = FontWeight.Medium, fontSize = 14.sp, modifier = Modifier.weight(1f))
                        listOf(fmt1(mine[0]), fmt1(mine[1]), if (mine[2] > 0) fmt0(mine[2]) else "—").forEach {
                            Text(it, fontSize = 14.sp, fontWeight = FontWeight.Medium, textAlign = TextAlign.End,
                                style = TextStyle(fontFeatureSettings = "tnum"), modifier = Modifier.width(76.dp))
                        }
                    }
                    for (p in places) {
                        HorizontalDivider(color = palette.panelBorder)
                        val ref = if (isMob) listOf(p.mobileDown, p.mobileUp, p.mobilePing) else listOf(p.fixedDown, p.fixedUp, p.fixedPing)
                        Row(Modifier.fillMaxWidth().padding(vertical = 4.dp), verticalAlignment = Alignment.Top) {
                            Text(if (p.id == "UA") (if (isEn) "Ukraine" else "Україна") else p.name,
                                fontSize = 13.sp, modifier = Modifier.weight(1f), maxLines = 1, overflow = TextOverflow.Ellipsis)
                            ref.forEachIndexed { i, r ->
                                val m = mine[i]
                                // For ping lower is better, so the sign flips
                                val diff = if (r > 0 && m > 0) ((m - r) / r * 100.0) * (if (i == 2) -1 else 1) else null
                                Column(Modifier.width(76.dp), horizontalAlignment = Alignment.End) {
                                    Text(if (r > 0) (if (i == 2) fmt0(r) else fmt1(r)) else "—", fontSize = 13.sp, color = palette.muted,
                                        style = TextStyle(fontFeatureSettings = "tnum"))
                                    diff?.let {
                                        Text("${if (it >= 0) "+" else ""}${fmt0(it)}%", fontSize = 12.sp,
                                            color = if (it >= 0) palette.mint else palette.warn,
                                            style = TextStyle(fontFeatureSettings = "tnum"))
                                    }
                                }
                            }
                        }
                    }
                    Text(
                        if (isEn) "Percent shows how much better (+) or worse (−) you are."
                        else "Відсоток показує, наскільки ваш результат кращий (+) чи гірший (−).",
                        color = palette.muted,
                        fontSize = 12.sp
                    )
                    // Region picker when the city could not be detected or the user wants another one
                    var open by remember { mutableStateOf(false) }
                    Box {
                        TextButton(onClick = { open = true }) {
                            Text(
                                areaCode?.let { c -> ds.areas.firstOrNull { it.id == c }?.name }?.let { (if (isEn) "Region: " else "Регіон: ") + it }
                                    ?: (if (isEn) "Choose your region" else "Виберіть свій регіон"),
                                color = palette.onSurface
                            )
                        }
                        DropdownMenu(expanded = open, onDismissRequest = { open = false }) {
                            ds.areas.filter { it.fixedDown > 0 || it.mobileDown > 0 }.sortedBy { it.name }.forEach { a ->
                                DropdownMenuItem(text = { Text(a.name) }, onClick = { pickedArea = a.id; open = false })
                            }
                        }
                    }
                }
            }
        }

        3 -> {
            GlassCard(radius = 16.dp, padding = 16.dp) {
                Text(if (isEn) "Ukrainian ISP rankings" else "Рейтинг провайдерів України", fontSize = 17.sp, fontWeight = FontWeight.SemiBold)
                FreshnessLine("$apiBaseUrl/analytics/providers.json", "Ookla SpeedGeo", isEn, providers)
                provErr?.let { ErrorLine(it, isEn) { provErr = null; providers = null; community = null; reload++ } }
                if (provLoading) Text(if (isEn) "Loading…" else "Завантаження…", color = palette.muted, fontSize = 13.sp)
                providers?.take(6)?.forEach { place ->
                    if (place.rows.isNotEmpty()) {
                        HorizontalDivider(color = palette.panelBorder)
                        Text(place.city, fontWeight = FontWeight.Medium, fontSize = 14.sp)
                        place.rows.take(5).forEachIndexed { idx, r ->
                            RankRow("${idx + 1}. ${r.name}", "↓ ${fmt0(r.downMbps)} · ↑ ${fmt0(r.upMbps)}")
                        }
                    }
                }
                community?.takeIf { it.isNotEmpty() }?.let { list ->
                    HorizontalDivider(color = palette.panelBorder)
                    Text(if (isEn) "NetScope community" else "Спільнота NetScope", fontWeight = FontWeight.Medium, fontSize = 14.sp)
                    Text(
                        if (isEn) "Medians over 30 days, groups with at least 10 results" else "Медіани за 30 днів, групи від 10 вимірів",
                        color = palette.muted, fontSize = 12.sp
                    )
                    for (r in list.take(10)) {
                        RankRow(r.provider, "↓ ${fmt0(r.downloadMbps)} · ↑ ${fmt0(r.uploadMbps)}")
                    }
                }
                Text(if (isEn) "Mbps" else "Мбіт/с", color = palette.muted, fontSize = 12.sp)
            }
        }

        4 -> {
            GlassCard(radius = 16.dp, padding = 16.dp) {
                Text(if (isEn) "Ukraine backbone" else "Магістралі України", fontSize = 17.sp, fontWeight = FontWeight.SemiBold)
                backbone?.forEach { item ->
                    HorizontalDivider(color = palette.panelBorder)
                    val tone = when (item.state) {
                        "down" -> palette.warn
                        "degraded" -> palette.warn
                        "up" -> palette.mint
                        else -> palette.muted
                    }
                    Row(Modifier.fillMaxWidth().padding(vertical = 4.dp), verticalAlignment = Alignment.CenterVertically,
                        horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                        Box(Modifier.size(8.dp).clip(CircleShape).background(tone))
                        Text(item.name, fontWeight = FontWeight.Medium, fontSize = 13.sp, modifier = Modifier.weight(1f))
                        Text(
                            when (item.state) {
                                "down" -> if (isEn) "Down" else "Не працює"
                                "degraded" -> if (isEn) "Degraded" else "З перебоями"
                                else -> item.status
                            },
                            color = if (item.state == "down" || item.state == "degraded") palette.warn else palette.muted,
                            fontSize = 12.sp,
                            style = TextStyle(fontFeatureSettings = "tnum")
                        )
                    }
                    if (item.detail.isNotBlank()) Text(item.detail, color = palette.muted, fontSize = 12.sp)
                } ?: Text(if (isEn) "Loading backbone…" else "Завантаження магістралей…", color = palette.muted, fontSize = 13.sp)
            }
            ReferenceTableCard(
                key = "atlas",
                title = if (isEn) "Internet atlas (IPv4 / IPv6 / ASN)" else "Атлас інтернету (IPv4 / IPv6 / ASN)",
                rows = tableRows["atlas"], loading = "atlas" in tableLoading, err = tableErr["atlas"],
                onRetry = { tableErr = tableErr - "atlas"; ensureTable("atlas") },
                apiBaseUrl = apiBaseUrl, search = search, onSearch = { search = it }, isEn = isEn, fieldColors = fieldColors
            )
        }

        5 -> {
            val rows = tableRows["asn"]
            ReferenceTableCard(
                key = "asn",
                title = if (isEn) "Ukrainian autonomous systems" else "Автономні системи України",
                subtitle = rows?.let {
                    val bgp = it.count { r -> r.getOrNull(2) in yesValues }
                    if (isEn) "Registered: ${it.size} · seen in BGP: $bgp" else "Зареєстровано: ${it.size} · видно у BGP: $bgp"
                },
                rows = rows, loading = "asn" in tableLoading, err = tableErr["asn"],
                onRetry = { tableErr = tableErr - "asn"; ensureTable("asn") },
                apiBaseUrl = apiBaseUrl, search = search, onSearch = { search = it }, isEn = isEn, fieldColors = fieldColors
            )
        }

        6 -> {
            Choices(if (isEn) listOf("IANA registry", "Share of sites") else listOf("Реєстр IANA", "Частка сайтів"), if (zonesMarket) 1 else 0) { zonesMarket = it == 1 }
            val key = if (zonesMarket) "top_level_domain" else "zones"
            ReferenceTableCard(
                key = key,
                title = if (isEn) "Top-level domain zones" else "Доменні зони світу",
                rows = tableRows[key], loading = key in tableLoading, err = tableErr[key],
                onRetry = { tableErr = tableErr - key; ensureTable(key) },
                apiBaseUrl = apiBaseUrl, search = search, onSearch = { search = it }, isEn = isEn, fieldColors = fieldColors
            )
        }

        7 -> {
            Choices(if (isEn) listOf("CMS", "Email", "DNS", "Hosting") else listOf("CMS", "Пошта", "DNS", "Хостинг"), webTechKind) { webTechKind = it }
            val key = listOf("content_management", "email_server", "dns_server", "web_hosting")[webTechKind]
            val title = listOf(
                if (isEn) "CMS popularity" else "Популярність CMS",
                if (isEn) "Email providers" else "Поштові сервіси",
                if (isEn) "DNS providers" else "DNS-провайдери",
                if (isEn) "Web hosting" else "Рейтинг хостингів"
            )[webTechKind]
            ReferenceTableCard(
                key = key,
                title = title,
                rows = tableRows[key], loading = key in tableLoading, err = tableErr[key],
                onRetry = { tableErr = tableErr - key; ensureTable(key) },
                apiBaseUrl = apiBaseUrl, search = search, onSearch = { search = it }, isEn = isEn, fieldColors = fieldColors
            )
        }
    }
}

@Composable
private fun RankRow(name: String, value: String) {
    val palette = LocalNetScopePalette.current
    Row(Modifier.fillMaxWidth().padding(vertical = 4.dp), horizontalArrangement = Arrangement.SpaceBetween) {
        Text(name, fontSize = 13.sp, modifier = Modifier.weight(1f), maxLines = 1, overflow = TextOverflow.Ellipsis)
        Text(value, color = palette.muted, fontSize = 12.sp, style = TextStyle(fontFeatureSettings = "tnum"))
    }
}

/** Error text with a retry button, instead of a raw exception message. */
@Composable
internal fun ErrorLine(message: String, isEn: Boolean, onRetry: () -> Unit) {
    val palette = LocalNetScopePalette.current
    Row(Modifier.fillMaxWidth(), verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(8.dp)) {
        Text(message, color = palette.warn, fontSize = 13.sp, modifier = Modifier.weight(1f))
        TextButton(onClick = onRetry) { Text(if (isEn) "Retry" else "Спробувати ще", color = palette.onSurface) }
    }
}

private fun cellText(v: String, isEn: Boolean): String {
    if (isEn && v == "Так") return "Yes"
    if (isEn && v == "Ні") return "No"
    val n = v.toLongOrNull()
    return if (n != null && n >= 10_000) String.format(Locale.forLanguageTag(if (isEn) "en" else "uk"), "%,d", n) else v
}

private fun isNumeric(v: String) = v.replace(',', '.').toDoubleOrNull() != null || v.startsWith("<")

@Composable
private fun ReferenceTableCard(
    key: String,
    title: String,
    subtitle: String? = null,
    rows: List<List<String>>?,
    loading: Boolean,
    err: String?,
    onRetry: () -> Unit,
    apiBaseUrl: String,
    search: String,
    onSearch: (String) -> Unit,
    isEn: Boolean,
    fieldColors: TextFieldColors
) {
    val palette = LocalNetScopePalette.current
    val spec = tableSpecs[key]
    var limit by remember(key) { mutableIntStateOf(25) }
    GlassCard(radius = 16.dp, padding = 16.dp) {
        Text(title, fontSize = 16.sp, fontWeight = FontWeight.SemiBold)
        subtitle?.let { Text(it, color = palette.muted, fontSize = 12.sp, style = TextStyle(fontFeatureSettings = "tnum")) }
        FreshnessLine("$apiBaseUrl/analytics/$key.json", spec?.source ?: "NetScope", isEn, rows)
        OutlinedTextField(
            value = search,
            onValueChange = { onSearch(it); limit = 25 },
            singleLine = true,
            modifier = Modifier.fillMaxWidth(),
            placeholder = { Text(if (isEn) "Search" else "Пошук у таблиці", color = palette.muted) },
            shape = RoundedCornerShape(12.dp),
            colors = fieldColors
        )
        err?.let { ErrorLine(it, isEn, onRetry) }
        if (loading && rows == null) {
            Text(if (isEn) "Loading table…" else "Завантажуємо таблицю…", color = palette.muted, fontSize = 13.sp)
        }
        rows?.let { list ->
            val found = list.filter { r -> search.isBlank() || r.any { it.contains(search, true) } }
            val width = list.firstOrNull()?.size ?: 1
            val cols = (if (isEn) spec?.colsEn else spec?.cols)?.take(width)
            // Numeric columns sit right-aligned; the first column takes the remaining width.
            val numeric = (1 until width).map { c -> list.take(20).all { r -> r.getOrNull(c)?.let(::isNumeric) ?: true } }
            Text("${found.size} / ${list.size}", color = palette.muted, fontSize = 12.sp, style = TextStyle(fontFeatureSettings = "tnum"))
            cols?.let { Row(Modifier.fillMaxWidth().padding(top = 4.dp), horizontalArrangement = Arrangement.spacedBy(8.dp)) { TableCells(it, true, numeric, isEn) } }
            for (r in found.take(limit)) {
                HorizontalDivider(color = palette.panelBorder)
                Row(
                    Modifier.fillMaxWidth().padding(vertical = 8.dp),
                    horizontalArrangement = Arrangement.spacedBy(8.dp),
                    verticalAlignment = Alignment.CenterVertically
                ) { TableCells(r, false, numeric, isEn) }
            }
            if (found.size > limit) {
                GlassActionButton(
                    text = if (isEn) "Show more (${found.size - limit})" else "Показати ще (${found.size - limit})",
                    accent = false,
                    modifier = Modifier.fillMaxWidth(),
                    onClick = { limit += 30 }
                )
            }
        }
    }
}

@Composable
private fun RowScope.TableCells(values: List<String>, header: Boolean, numeric: List<Boolean>, isEn: Boolean) {
    val palette = LocalNetScopePalette.current
    values.forEachIndexed { c, v ->
        val isNum = c > 0 && numeric.getOrNull(c - 1) == true
        Text(
            if (header) v else cellText(v, isEn),
            color = if (header) palette.muted else if (c == 0) palette.onSurface else palette.muted,
            fontSize = if (header) 12.sp else 13.sp,
            fontWeight = if (!header && c == 0) FontWeight.Medium else FontWeight.Normal,
            textAlign = if (isNum) TextAlign.End else TextAlign.Start,
            style = TextStyle(fontFeatureSettings = "tnum"),
            maxLines = 1,
            overflow = TextOverflow.Ellipsis,
            modifier = if (c == 0) Modifier.weight(1.4f) else if (isNum) Modifier.width(84.dp) else Modifier.weight(1f)
        )
    }
}
