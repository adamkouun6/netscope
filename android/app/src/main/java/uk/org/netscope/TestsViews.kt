package uk.org.netscope

import android.content.ClipData
import android.content.ClipboardManager
import android.content.Context
import android.content.Intent
import android.widget.Toast
import androidx.compose.foundation.Canvas
import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.*
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.semantics.role
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.semantics
import androidx.compose.material3.*
import androidx.compose.runtime.*
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.geometry.Offset
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.Path
import androidx.compose.ui.graphics.StrokeCap
import androidx.compose.ui.graphics.drawscope.Stroke
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.text.font.FontFamily
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import androidx.core.net.toUri
import androidx.lifecycle.compose.collectAsStateWithLifecycle
import kotlinx.coroutines.Job
import kotlinx.coroutines.async
import kotlinx.coroutines.launch
import org.json.JSONObject
import java.util.Locale
import kotlin.math.abs

private fun copyToClipboard(context: Context, label: String, text: String, toast: String) {
    val cm = context.getSystemService(Context.CLIPBOARD_SERVICE) as? ClipboardManager
    cm?.setPrimaryClip(ClipData.newPlainText(label, text))
    Toast.makeText(context, toast, Toast.LENGTH_SHORT).show()
}

private fun formatClock(seconds: Int): String = "%02d:%02d".format(Locale.US, seconds / 60, seconds % 60)

private fun buildDiagnosticReport(
    mode: Int, // 0=Support, 1=Text, 2=JSON
    includeIp: Boolean,
    isEn: Boolean,
    identity: IpIdentity?,
    v4: String?,
    v6: String?,
    quickLat: StabilityResult?,
    lastSpeed: SpeedMeasurement?,
    radio: RadioSnapshot
): String {
    val nowIso = java.text.SimpleDateFormat("yyyy-MM-dd'T'HH:mm:ss'Z'", Locale.US).apply {
        timeZone = java.util.TimeZone.getTimeZone("UTC")
    }.format(java.util.Date())
    val isp = identity?.isp ?: identity?.organization
    val ip = identity?.ip ?: v4 ?: v6
    if (mode == 2) {
        return JSONObject().apply {
            put("version", 2)
            put("generatedAt", nowIso)
            put("platform", "Android")
            put("transport", radio.transportLabel)
            put("connection", JSONObject().apply {
                put("isp", isp ?: JSONObject.NULL)
                put("asn", identity?.asn ?: JSONObject.NULL)
                put("city", identity?.city ?: JSONObject.NULL)
                put("country", identity?.country ?: JSONObject.NULL)
                put("ip", if (includeIp) (ip ?: JSONObject.NULL) else JSONObject.NULL)
                put("ipv4", if (includeIp) (v4 ?: JSONObject.NULL) else JSONObject.NULL)
                put("ipv6", if (includeIp) (v6 ?: JSONObject.NULL) else JSONObject.NULL)
                put("ptr", if (includeIp) (identity?.ptr ?: JSONObject.NULL) else JSONObject.NULL)
            })
            quickLat?.medianMs?.let {
                put("latency", JSONObject().apply {
                    put("medianMs", it)
                    put("jitterMs", quickLat.jitterMs ?: JSONObject.NULL)
                    put("received", quickLat.received)
                    put("sent", quickLat.sent)
                })
            }
            lastSpeed?.let { s ->
                put("speed", JSONObject().apply {
                    put("node", s.nodeName)
                    put("downloadMbps", s.downloadMbps)
                    put("uploadMbps", s.uploadMbps)
                    put("idleMs", s.idleMs ?: JSONObject.NULL)
                    put("jitterMs", s.jitterMs ?: JSONObject.NULL)
                    put("loadedLatencyMs", s.loadedLatencyMs ?: JSONObject.NULL)
                    put("grade", s.grade ?: JSONObject.NULL)
                })
            }
        }.toString(2)
    }
    val lines = mutableListOf<String>()
    if (mode == 0) {
        lines += if (isEn) "Hello, please check my internet connection." else "Добрий день! Прошу перевірити моє інтернет-з’єднання."
    } else {
        lines += "NetScope Android · $nowIso"
    }
    identity?.asn?.let { lines += "AS$it" }
    isp?.let { lines += (if (isEn) "ISP" else "Провайдер") + " · $it" }
    if (includeIp && !ip.isNullOrBlank()) lines += "IP · $ip"
    if (includeIp && mode == 1) {
        v4?.let { lines += "IPv4 · $it" }
        v6?.let { lines += "IPv6 · $it" }
        identity?.ptr?.let { lines += "PTR · $it" }
    }
    lines += (if (isEn) "Network" else "Мережа") + " · ${radio.transportLabel}"
    if (lastSpeed != null) {
        lines += "${lastSpeed.nodeName} · ↓ ${"%.1f".format(Locale.US, lastSpeed.downloadMbps)} / ↑ ${"%.1f".format(Locale.US, lastSpeed.uploadMbps)} Mbps"
        lastSpeed.idleMs?.let { lines += (if (isEn) "Median ping" else "Медіанний пінг") + " · ${it.toInt()} ms" }
        lastSpeed.jitterMs?.let { lines += (if (isEn) "Jitter" else "Джитер") + " · ${"%.1f".format(Locale.US, it)} ms" }
        lastSpeed.loadedLatencyMs?.let { lines += (if (isEn) "Latency under load" else "Затримка під навантаженням") + " · ${it.toInt()} ms" }
    } else if (quickLat?.medianMs != null) {
        lines += (if (isEn) "Latency to NetScope" else "Затримка до NetScope") + " · ${quickLat.medianMs.toInt()} ms (${quickLat.received}/${quickLat.sent})"
    }
    lines += "NetScope"
    return lines.joinToString("\n")
}

@Composable
fun TestsTabContent(
    vm: NetScopeViewModel,
    onSpeedMeasured: (android.net.Network?, SpeedMeasurement) -> Unit,
    apiBaseUrl: String,
    firewallStatus: Protection,
    isEn: Boolean,
    favorites: Set<String>,
    onToggleFavorite: (String) -> Unit,
    initialLookupTarget: String?,
    onClearInitialLookup: () -> Unit,
    onOpenCompare: () -> Unit = {}
) {
    val palette = LocalNetScopePalette.current
    val context = LocalContext.current
    val scope = rememberCoroutineScope()
    val monitor by vm.monitorState.collectAsStateWithLifecycle()

    var subTab by vm.testsTab // 0=Speed, 1=My IP, 2=Lookup, 3=Stability(Chrono), 4=Tools
    var lookupInput by rememberSaveable { mutableStateOf("") }
    var lookupLoading by remember { mutableStateOf(false) }
    var lookupResult by remember { mutableStateOf<HostLookupInfo?>(null) }
    var lookupError by remember { mutableStateOf<String?>(null) }

    fun runLookup(target: String) {
        val clean = target.trim()
        if (clean.isEmpty()) return
        lookupInput = clean
        lookupLoading = true
        lookupError = null
        scope.launch {
            val res = NetScopeApi.lookupHost(apiBaseUrl, clean)
            res.onSuccess { lookupResult = it }.onFailure { lookupError = it.message ?: "Request failed" }
            lookupLoading = false
        }
    }

    LaunchedEffect(initialLookupTarget) {
        if (!initialLookupTarget.isNullOrBlank()) {
            subTab = 2
            runLookup(initialLookupTarget)
            onClearInitialLookup()
        }
    }

    var nodes by remember { mutableStateOf(NetScopeApi.builtInNodes) }
    var selectedNodeIdx by rememberSaveable { mutableIntStateOf(0) }
    // Website parity: "Auto" by default; everything else lives in the advanced settings.
    var speedPlan by rememberSaveable { mutableStateOf(SpeedPlan.AUTO) }
    var manualBudget by rememberSaveable { mutableStateOf<Int?>(null) }
    var autoServer by rememberSaveable { mutableStateOf(true) }
    var showAdvanced by rememberSaveable { mutableStateOf(false) }
    var confirmBudget by remember { mutableStateOf<Int?>(null) }
    var speedJob by remember { mutableStateOf<Job?>(null) }
    var speedProgress by remember { mutableStateOf<SpeedProgress?>(null) }
    var lastSpeed by remember { mutableStateOf<SpeedMeasurement?>(null) }
    var speedHistory by remember { mutableStateOf(SpeedEngine.loadHistory(context)) }
    var historyLimit by rememberSaveable { mutableIntStateOf(20) }
    var speedError by remember { mutableStateOf<String?>(null) }
    var shareMsg by remember { mutableStateOf<String?>(null) }
    // Ranking accepts one result a day; remember which measurement was sent and confirm before sending.
    var sharedAt by rememberSaveable { mutableStateOf<Long?>(null) }
    var confirmShare by remember { mutableStateOf(false) }
    var shareBusy by remember { mutableStateOf(false) }
    var autoPicking by remember { mutableStateOf(false) }
    var nodeRankings by remember { mutableStateOf<List<NodeRanking>>(emptyList()) }

    LaunchedEffect(apiBaseUrl) {
        nodes = NetScopeApi.fetchSpeedNodes(apiBaseUrl)
    }

    // My IP state (auto-loaded when opening My IP tab)
    var idLoading by remember { mutableStateOf(false) }
    var identity by remember { mutableStateOf<IpIdentity?>(null) }
    var idError by remember { mutableStateOf<String?>(null) }
    var ipHidden by rememberSaveable { mutableStateOf(false) }
    var v4Addr by remember { mutableStateOf<String?>(null) }
    var v6Addr by remember { mutableStateOf<String?>(null) }
    var quickLat by remember { mutableStateOf<StabilityResult?>(null) }
    var quickLatLoading by remember { mutableStateOf(false) }
    var expressJob by remember { mutableStateOf<Job?>(null) }
    var expressResult by remember { mutableStateOf<ExpressResult?>(null) }

    fun loadIdentityAndPing() {
        idLoading = true
        idError = null
        scope.launch {
            val res = NetScopeApi.fetchIdentity(apiBaseUrl)
            res.onSuccess { info ->
                identity = info
                val d4 = async { NetScopeApi.probeFamily(info.v4Probe, 4, apiBaseUrl) }
                val d6 = async { NetScopeApi.probeFamily(info.v6Probe, 6, apiBaseUrl) }
                v4Addr = d4.await() ?: if (info.family == 4) info.ip else null
                v6Addr = d6.await() ?: if (info.family == 6) info.ip else null
            }.onFailure { idError = it.message ?: "Server unavailable" }
            idLoading = false
        }
        quickLatLoading = true
        scope.launch {
            quickLat = runCatching { SpeedEngine.runQuickLatency(apiBaseUrl) }.getOrNull()
            quickLatLoading = false
        }
    }

    LaunchedEffect(subTab) {
        if (subTab == 1 && identity == null && !idLoading) {
            loadIdentityAndPing()
        }
    }

    // Mutual exclusion dialog when starting Speedtest / Express while background Monitor runs
    var pendingConflictAction by remember { mutableStateOf<(() -> Unit)?>(null) }

    // Diagnostic Report dialog state
    var showReportDialog by remember { mutableStateOf(false) }
    var reportMode by remember { mutableIntStateOf(0) }
    var reportIncludeIp by remember { mutableStateOf(false) }

    // Chronograph settings (speed off by default to protect mobile data)
    var chronoMinutes by rememberSaveable { mutableIntStateOf(1) }
    var chronoWithSpeed by rememberSaveable { mutableStateOf(false) }
    var quickStabJob by remember { mutableStateOf<Job?>(null) }
    var quickStabProgress by remember { mutableIntStateOf(0) }

    // Tools sub-tab state
    var toolTarget by rememberSaveable { mutableStateOf("example.org") }
    var toolKind by rememberSaveable { mutableIntStateOf(0) } // 0=DNS Prop, 1=Site/TLS, 2=Email, 3=DNSBL
    var dnsType by rememberSaveable { mutableStateOf("A") }
    var toolLoading by remember { mutableStateOf(false) }
    var toolError by remember { mutableStateOf<String?>(null) }
    var dnsProp by remember { mutableStateOf<DnsPropSummary?>(null) }
    var siteInfo by remember { mutableStateOf<SiteInspectSummary?>(null) }
    var emailInfo by remember { mutableStateOf<EmailAuditSummary?>(null) }
    var dnsblInfo by remember { mutableStateOf<DnsblSummary?>(null) }

    val radio = remember(subTab, speedJob) { RadioDiagnostics.capture(context) }

    val displayLocale = if (isEn) Locale.US else Locale.forLanguageTag("uk")
    val msUnit = if (isEn) "ms" else "мс"
    val speedUnit = if (isEn) "Mbps" else "Мбіт/с"
    val fieldColors = networkFieldColors()

    fun launchSpeedTest(fixedNode: SpeedNode, confirmed: Boolean = false) {
        val low = isLowData(context)
        val mode = SpeedPlans.resolve(speedPlan, low)
        val cap = SpeedPlans.budget(mode, manualBudget)
        if (SpeedPlans.needsConfirmation(cap) && !confirmed) {
            confirmBudget = cap
            return
        }
        speedError = null
        shareMsg = null
        speedProgress = SpeedProgress(if (isEn) "Preparing..." else "Підготовка...", progress = 0.02f)
        speedJob = scope.launch {
            try {
                var node = fixedNode
                if (autoServer) {
                    autoPicking = true
                    speedProgress = SpeedProgress(if (isEn) "Choosing a server..." else "Вибір сервера...", progress = 0.04f)
                    val ranked = try { SpeedEngine.autoSelectNode(nodes.take(4), low || mode == SpeedTestMode.ECO) } finally { autoPicking = false }
                    nodeRankings = ranked
                    ranked.firstOrNull { it.pingMs != null }?.let { best ->
                        node = best.node
                        nodes.indexOfFirst { it.id == best.node.id }.takeIf { it >= 0 }?.let { selectedNodeIdx = it }
                    }
                }
                val network = context.getSystemService(android.net.ConnectivityManager::class.java)?.activeNetwork
                val result = SpeedEngine.runSpeedTest(context, node, mode, cap, isEn) { speedProgress = it }
                onSpeedMeasured(network, result)
                lastSpeed = result
                SpeedEngine.saveHistory(context, result)
                speedHistory = SpeedEngine.loadHistory(context)
            } catch (_: kotlinx.coroutines.CancellationException) {
                speedError = if (isEn) "Measurement stopped." else "Вимірювання зупинено."
            } catch (e: Exception) {
                speedError = (if (isEn) "Speedtest error: " else "Помилка спідтесту: ") + (e.message ?: "offline")
            } finally {
                speedJob = null
                speedProgress = null
            }
        }
    }

    fun launchExpressTest() {
        expressResult = null
        val cloudNode = nodes.firstOrNull { it.id == "cloud" } ?: NetScopeApi.builtInNodes.first()
        expressJob = scope.launch {
            try {
                expressResult = SpeedEngine.probeShortSpeed(cloudNode)
            } finally {
                expressJob = null
            }
        }
    }

    Column(verticalArrangement = Arrangement.spacedBy(12.dp)) {
        GlassCard(radius = 16.dp, padding = 16.dp) {
            Text(
                "${radio.displayTransport(isEn)}" +
                    (radio.wifiLinkMbps?.let { " • $it " + (if (isEn) "Mbps" else "Мбіт/с") } ?: "") +
                    (radio.wifiRssiDbm?.let { " • $it dBm" } ?: "") +
                    (radio.bandLabel(isEn)?.let { " • $it" } ?: ""),
                fontWeight = FontWeight.SemiBold,
                fontSize = 15.sp
            )
            Text(
                (if (isEn) "Works independently of Firewall" else "Працює незалежно від фаєрвола") +
                    if (firewallStatus.active && !firewallStatus.standby)
                        (if (isEn) " • Firewall active" else " • Фаєрвол активний")
                    else "",
                color = palette.muted,
                fontSize = 12.sp
            )
        }

        ScrollableChoices(
            if (isEn) listOf("Speedtest", "My IP", "Lookup", "Monitor", "Tools")
            else listOf("Спідтест", "Мій IP", "Пошук", "Стабільність", "Інструменти"),
            subTab
        ) { subTab = it }

        when (subTab) {
            // ── 0: SPEEDTEST 3.2 ──
            0 -> {
                val currentNode = nodes.getOrElse(selectedNodeIdx) { nodes.first() }
                val dialPhase = when {
                    speedJob == null -> 0
                    speedProgress?.phase?.contains("Завантаження") == true -> 3
                    speedProgress?.phase?.contains("Вивантаження") == true -> 4
                    speedProgress?.phase?.contains("Затримка") == true -> 2
                    else -> 1
                }
                GlassCard(radius = 16.dp, padding = 16.dp) {
                    Row(Modifier.fillMaxWidth(), horizontalArrangement = Arrangement.SpaceBetween, verticalAlignment = Alignment.CenterVertically) {
                        Text(if (isEn) "Internet speed test" else "Тест швидкості інтернету", Modifier.weight(1f), fontSize = 18.sp, fontWeight = FontWeight.Medium)
                        Text(
                            if (isEn) "Report" else "Звіт",
                            color = palette.mint,
                            fontSize = 12.sp,
                            fontWeight = FontWeight.SemiBold,
                            modifier = Modifier.clickable {
                                reportMode = 0
                                reportIncludeIp = false
                                showReportDialog = true
                            }
                        )
                    }
                    val lowData = remember(speedJob, radio) { isLowData(context) }
                    // One line instead of the repeated MiB notes (website parity).
                    Text(
                        SpeedPlans.summary(speedPlan, lowData, manualBudget, isEn),
                        color = palette.muted,
                        fontSize = 12.sp
                    )
                    NetScopeSpeedDial(
                        phase = dialPhase,
                        measured = lastSpeed != null,
                        liveMbps = speedProgress?.currentMbps ?: lastSpeed?.downloadMbps ?: 0.0,
                        idleMs = speedProgress?.idleMs ?: lastSpeed?.idleMs,
                        isEn = isEn
                    )
                    Box(Modifier.fillMaxWidth(), contentAlignment = Alignment.Center) {
                        if (speedJob == null) {
                            SpeedTestButton(
                                text = if (isEn) "Start speed test" else "Почати тест швидкості",
                                description = if (isEn) "Start speed test" else "Почати тест швидкості",
                                accent = true,
                                onClick = {
                                    if (monitor.running) pendingConflictAction = { launchSpeedTest(currentNode) }
                                    else launchSpeedTest(currentNode)
                                }
                            )
                        } else {
                            SpeedTestButton(
                                text = if (isEn) "Stop" else "Стоп",
                                description = if (isEn) "Stop speed test" else "Зупинити тест",
                                accent = false,
                                onClick = { speedJob?.cancel() }
                            )
                        }
                    }
                    val prog = speedProgress
                    if (prog != null && speedJob != null) {
                        LinearProgressIndicator(
                            progress = { prog.progress },
                            modifier = Modifier.fillMaxWidth().height(6.dp).clip(RoundedCornerShape(99.dp)),
                            color = palette.mint,
                            trackColor = palette.pillBg
                        )
                        Text(
                            "${if (!isEn) prog.phase else when (dialPhase) { 2 -> "Ping"; 3 -> "Download"; 4 -> "Upload"; else -> "Preparing" }}: ${"%.1f".format(displayLocale, prog.currentMbps)} $speedUnit • ${bytes(prog.bytesTransferred, isEn)}",
                            color = palette.mintBright,
                            fontFamily = FontFamily.Monospace,
                            fontWeight = FontWeight.SemiBold,
                            fontSize = 13.sp
                        )
                    }
                    Text(
                        (if (isEn) "Server: " else "Сервер: ") +
                            (if (autoServer && speedJob == null && lastSpeed == null) (if (isEn) "automatic" else "автоматично") else currentNode.name),
                        color = palette.muted,
                        fontSize = 12.sp
                    )
                    TextButton(enabled = speedJob == null, onClick = { showAdvanced = !showAdvanced }) {
                        Text((if (isEn) "Advanced settings" else "Розширені налаштування") + if (showAdvanced) " ▴" else " ▾")
                    }
                    if (showAdvanced) {
                        Text(if (isEn) "Test mode" else "Режим тесту", fontWeight = FontWeight.Medium, fontSize = 13.sp)
                        ScrollableChoices(SpeedPlan.entries.map { SpeedPlans.planName(it, isEn) }, speedPlan.ordinal) {
                            if (speedJob == null) { speedPlan = SpeedPlan.entries[it]; manualBudget = null }
                        }
                        Text(
                            if (isEn) "Auto runs ≈10 s per direction and sizes the data to your speed. On mobile data or with Data Saver it switches to the 16 MiB test."
                            else "Авто: ≈10 с на кожен напрямок, обсяг даних залежить від швидкості. На мобільному інтернеті або з економією трафіку вмикається тест на 16 МіБ.",
                            color = palette.muted,
                            fontSize = 12.sp
                        )
                        val activeMode = SpeedPlans.resolve(speedPlan, lowData)
                        val budgets = SpeedPlans.budgets(activeMode)
                        if (budgets.size > 1) {
                            Text(if (isEn) "Data budget" else "Бюджет даних", fontWeight = FontWeight.Medium, fontSize = 13.sp)
                            ScrollableChoices(budgets.map { SpeedPlans.size(it, isEn) }, budgets.indexOf(SpeedPlans.budget(activeMode, manualBudget)).coerceAtLeast(0)) {
                                if (speedJob == null) manualBudget = budgets[it]
                            }
                        }
                        Text(if (isEn) "Server" else "Сервер", fontWeight = FontWeight.Medium, fontSize = 13.sp)
                        val serverLabels = listOf(if (isEn) "Auto" else "Авто") + nodes.take(4).map { it.name.substringAfter(" · ", it.name) }
                        ScrollableChoices(serverLabels, if (autoServer) 0 else selectedNodeIdx + 1) {
                            if (speedJob == null) {
                                autoServer = it == 0
                                if (it > 0) selectedNodeIdx = it - 1
                            }
                        }
                        Text(
                            if (isEn) "Auto pings every server, then gives the two fastest short download and upload probes (up to ${SpeedPlans.SHORTLIST * 6} MiB). Servers see your IP."
                            else "Авто перевіряє затримку до всіх серверів, а двом найшвидшим дає короткі проби завантаження й віддачі (до ${SpeedPlans.SHORTLIST * 6} МіБ). Сервери бачать вашу IP-адресу.",
                            color = palette.muted,
                            fontSize = 12.sp
                        )
                        if (nodeRankings.isNotEmpty()) {
                            Text(
                                nodeRankings.joinToString(" • ") { r ->
                                    r.node.id.uppercase(Locale.ROOT) + " " + (r.pingMs?.let { "${it.toInt()} $msUnit" } ?: "—") +
                                        (r.downMbps?.let { " · ${it.toInt()}/${r.upMbps?.toInt() ?: "—"}" } ?: "")
                                },
                                color = palette.muted,
                                fontFamily = FontFamily.Monospace,
                                fontSize = 11.sp
                            )
                        }
                    }
                    speedError?.let { Text(it, color = palette.warn, fontSize = 13.sp) }
                }

                val latestForReadiness = if (speedJob == null) lastSpeed ?: speedHistory.firstOrNull() else null
                latestForReadiness?.let { m ->
                    val ping = m.idleMs ?: 40.0
                    val jitter = m.jitterMs ?: 8.0
                    val dl = m.downloadMbps
                    val ul = m.uploadMbps
                    val gamingOk = ping <= 45.0 && jitter <= 12.0
                    val video4kOk = dl >= 25.0
                    val voipOk = ping <= 75.0 && jitter <= 20.0 && ul >= 3.0
                    val jitterStability = (1f - (jitter.toFloat() / 35f)).coerceIn(0.08f, 1f)

                    GlassCard(padding = 12.dp) {
                        val measuredAt = android.text.format.DateFormat.format("dd.MM HH:mm", m.timestamp)
                        Text((if (isEn) "Last test" else "Останній тест") + " · $measuredAt",
                            color = palette.secondary, fontSize = 13.sp)
                        val jitterLabel = if (isEn) "Jitter" else "Джитер"
                        val jitterValue = m.jitterMs?.let { "%.1f $msUnit".format(displayLocale, it) } ?: "—"
                        listOf(
                            Triple(if (isEn) "Gaming" else "Ігри", gamingOk && m.idleMs != null && m.jitterMs != null,
                                m.idleMs?.let { "Ping  %.0f $msUnit".format(displayLocale, it) } ?: "Ping  —"),
                            Triple(if (isEn) "4K video" else "4K відео", video4kOk, "%.0f $speedUnit".format(displayLocale, dl)),
                            Triple("VoIP", voipOk && m.idleMs != null && m.jitterMs != null, "$jitterLabel  $jitterValue")
                        ).forEach { (title, ok, metric) ->
                            FlowRow(Modifier.fillMaxWidth(), horizontalArrangement = Arrangement.SpaceBetween) {
                                Text((if (ok) "● " else "◐ ") + title,
                                    color = if (ok) palette.mint else palette.warn, fontSize = 13.sp)
                                Text(metric, color = palette.onSurface, fontSize = 14.sp)
                            }
                        }
                        if (m.jitterMs != null)
                        Column(verticalArrangement = Arrangement.spacedBy(4.dp)) {
                            Row(Modifier.fillMaxWidth(), horizontalArrangement = Arrangement.SpaceBetween) {
                                Text(if (isEn) "Jitter stability" else "Стабільність джитеру", color = palette.secondary, fontSize = 13.sp)
                                Text(
                                    "${(jitterStability * 100).toInt()}%",
                                    color = if (jitterStability >= 0.7f) palette.mintBright else palette.warn,
                                    fontFamily = FontFamily.Monospace,
                                    fontSize = 11.sp,
                                    fontWeight = FontWeight.SemiBold
                                )
                            }
                            Box(Modifier.fillMaxWidth().height(4.dp).clip(RoundedCornerShape(2.dp)).background(palette.onSurface.copy(alpha = 0.10f))) {
                                Box(Modifier.fillMaxHeight().fillMaxWidth(jitterStability).clip(RoundedCornerShape(99.dp)).background(if (jitterStability >= 0.7f) palette.mint else palette.warn))
                            }
                        }
                    }
                }

                lastSpeed?.takeIf { speedJob == null }?.let { m ->
                    val loadedRise = if (m.idleMs != null && m.loadedLatencyMs != null) (m.loadedLatencyMs - m.idleMs) else 0.0
                    val unstable = loadedRise > 60.0 || (m.jitterMs != null && m.jitterMs > 15.0)
                    GlassCard(radius = 16.dp, padding = 16.dp) {
                        Row(Modifier.fillMaxWidth(), horizontalArrangement = Arrangement.SpaceBetween) {
                            Text("${if (isEn) "Result" else "Результат"} • ${m.nodeName}", fontWeight = FontWeight.SemiBold, fontSize = 14.sp)
                            m.grade?.let { Text("$it (${m.score ?: "—"}/100)", color = palette.mintBright, fontFamily = FontFamily.Monospace, fontWeight = FontWeight.SemiBold) }
                        }
                        Row(Modifier.fillMaxWidth(), horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                            GlassKpiTile(if (isEn) "Download" else "Завантаження", "${"%.1f".format(displayLocale, m.downloadMbps)} $speedUnit", palette.mintBright, Modifier.weight(1f))
                            GlassKpiTile(if (isEn) "Upload" else "Віддача", "${"%.1f".format(displayLocale, m.uploadMbps)} $speedUnit", palette.violet, Modifier.weight(1f))
                        }
                        Text(
                            "Ping: ${m.idleMs?.let { "%.1f $msUnit".format(displayLocale, it) } ?: "—"}  •  ${if (isEn) "Jitter" else "Джитер"}: ${m.jitterMs?.let { "%.1f $msUnit".format(displayLocale, it) } ?: "—"}  •  ${bytes(m.bytesTransferred, isEn)}",
                            color = palette.muted,
                            fontFamily = FontFamily.Monospace,
                            fontSize = 12.sp
                        )
                        // Contextual next action (website 3.2)
                        Text(
                            if (unstable) {
                                if (isEn) "Latency rose under load → Check stability" else "Під навантаженням пінг зріс → Перевірити стабільність"
                            } else {
                                if (isEn) "Compare with your city & Ukraine →" else "Порівняти з моїм містом та Україною →"
                            },
                            color = palette.mintBright,
                            fontSize = 12.sp,
                            fontWeight = FontWeight.SemiBold,
                            modifier = Modifier.clickable {
                                if (unstable) subTab = 3 else onOpenCompare()
                            }
                        )
                        HorizontalDivider(color = palette.panelBorder)
                        Text(m.radioVerdict, color = palette.secondary, fontSize = 14.sp)
                        Row(Modifier.fillMaxWidth(), horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                            GlassActionButton(
                                text = if (isEn) "Support Report" else "Звіт підтримки",
                                accent = false,
                                modifier = Modifier.weight(1f),
                                onClick = {
                                    reportMode = 0
                                    reportIncludeIp = false
                                    showReportDialog = true
                                }
                            )
                            val sent = sharedAt == m.timestamp
                            GlassActionButton(
                                text = if (sent) (if (isEn) "In ranking" else "У рейтингу") else (if (isEn) "To ranking" else "У рейтинг"),
                                accent = false,
                                enabled = !sent && !shareBusy,
                                modifier = Modifier.weight(1f),
                                onClick = { confirmShare = true }
                            )
                        }
                        shareMsg?.let { Text(it, color = if (sharedAt == m.timestamp) palette.muted else palette.warn, fontSize = 12.sp) }
                        if (confirmShare) {
                            AlertDialog(
                                onDismissRequest = { confirmShare = false },
                                containerColor = palette.panel,
                                title = { Text(if (isEn) "Add to the NetScope ranking?" else "Додати в рейтинг NetScope?") },
                                text = {
                                    Text(
                                        if (isEn) "Sent: download ${"%.1f".format(Locale.US, m.downloadMbps)} and upload ${"%.1f".format(Locale.US, m.uploadMbps)} Mbps, " +
                                            "network type and server. The server derives your city and ISP from the IP; the IP itself is not stored in the ranking. One result per day."
                                        else "Буде надіслано: завантаження ${"%.1f".format(Locale.US, m.downloadMbps)} і віддачу ${"%.1f".format(Locale.US, m.uploadMbps)} Мбіт/с, " +
                                            "тип мережі та сервер. Місто й провайдера сервер визначить за IP; сам IP у рейтинг не потрапляє. Один вимір на день.",
                                        color = palette.muted
                                    )
                                },
                                confirmButton = {
                                    TextButton(onClick = {
                                        confirmShare = false
                                        shareBusy = true
                                        scope.launch {
                                            NetScopeApi.submitSpeedCommunity(apiBaseUrl, m)
                                                .onSuccess { shareMsg = it; sharedAt = m.timestamp }
                                                .onFailure { shareMsg = it.message ?: (if (isEn) "Could not send" else "Не вдалося надіслати") }
                                            shareBusy = false
                                        }
                                    }) { Text(if (isEn) "Send" else "Надіслати") }
                                },
                                dismissButton = {
                                    TextButton(onClick = { confirmShare = false }) { Text(if (isEn) "Cancel" else "Скасувати") }
                                }
                            )
                        }
                    }
                }

                if (speedHistory.isNotEmpty()) {
                    GlassCard(radius = 16.dp, padding = 16.dp) {
                        Row(Modifier.fillMaxWidth(), horizontalArrangement = Arrangement.SpaceBetween, verticalAlignment = Alignment.CenterVertically) {
                            Text(
                                if (isEn) "History (${minOf(historyLimit, speedHistory.size)} / ${speedHistory.size})"
                                else "Історія (${minOf(historyLimit, speedHistory.size)} із ${speedHistory.size})",
                                fontWeight = FontWeight.SemiBold,
                                fontSize = 15.sp
                            )
                            Row(horizontalArrangement = Arrangement.spacedBy(12.dp)) {
                                Text(
                                    "CSV ↗",
                                    color = palette.mint,
                                    fontSize = 12.sp,
                                    fontWeight = FontWeight.SemiBold,
                                    modifier = Modifier.clickable {
                                        val csv = SpeedEngine.exportCsv(speedHistory)
                                        val send = Intent(Intent.ACTION_SEND).apply {
                                            type = "text/csv"
                                            putExtra(Intent.EXTRA_SUBJECT, "NetScope Speed History")
                                            putExtra(Intent.EXTRA_TEXT, csv)
                                        }
                                        runCatching { context.startActivity(Intent.createChooser(send, "CSV")) }
                                    }
                                )
                                Text(
                                    if (isEn) "Clear" else "Очистити",
                                    color = palette.warn,
                                    fontSize = 12.sp,
                                    fontWeight = FontWeight.SemiBold,
                                    modifier = Modifier.clickable {
                                        SpeedEngine.clearHistory(context)
                                        speedHistory = emptyList()
                                        historyLimit = 20
                                    }
                                )
                            }
                        }
                        for (h in speedHistory.take(historyLimit)) {
                            Row(Modifier.fillMaxWidth(), horizontalArrangement = Arrangement.SpaceBetween) {
                                Text(
                                    "${android.text.format.DateFormat.format("dd.MM HH:mm", h.timestamp)} • ${h.nodeId.uppercase(Locale.ROOT)}",
                                    color = palette.muted,
                                    fontFamily = FontFamily.Monospace,
                                    fontSize = 12.sp
                                )
                                Text(
                                    "↓ ${"%.1f".format(Locale.US, h.downloadMbps)}  ↑ ${"%.1f".format(Locale.US, h.uploadMbps)}",
                                    color = palette.mint,
                                    fontFamily = FontFamily.Monospace,
                                    fontSize = 12.sp
                                )
                            }
                        }
                        if (speedHistory.size > historyLimit) {
                            GlassActionButton(
                                text = if (isEn) "Show more (${speedHistory.size - historyLimit})" else "Показати ще (${speedHistory.size - historyLimit})",
                                accent = false,
                                modifier = Modifier.fillMaxWidth(),
                                onClick = { historyLimit += 30 }
                            )
                        }
                    }
                }
            }

            // ── 1: MY IP (Home `/` parity) ──
            1 -> {
                GlassCard(radius = 16.dp, padding = 16.dp) {
                    val info = identity
                    val statusLabel = when {
                        idLoading -> if (isEn) "Detecting..." else "Визначаємо..."
                        idError != null -> if (isEn) "Unavailable" else "Не вдалося визначити IP"
                        info?.isVpn == true -> if (isEn) "Possible VPN" else "Можливе використання VPN"
                        info?.isProxy == true -> if (isEn) "Proxy signs" else "Ознаки проксі"
                        info?.isTor == true -> if (isEn) "Tor exit node" else "Вихідний вузол Tor"
                        info?.isHosting == true -> if (isEn) "Datacenter network" else "Мережа дата-центру"
                        info != null -> if (isEn) "Public IP address" else "Публічна IP-адреса"
                        else -> "—"
                    }
                    Text("● $statusLabel", color = if (idError != null) palette.warn else palette.mint, fontSize = 12.sp, fontWeight = FontWeight.SemiBold)
                    val shownIp = if (ipHidden && info?.ip != null) "•••.•••.•••.•••" else (info?.ip ?: "—")
                    Text(shownIp, fontSize = 26.sp, fontWeight = FontWeight.SemiBold, fontFamily = FontFamily.Monospace, color = palette.mintBright)

                    Row(Modifier.fillMaxWidth(), horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                        GlassActionButton(
                            text = if (isEn) "Copy IP" else "Копіювати",
                            accent = false,
                            enabled = !info?.ip.isNullOrBlank(),
                            modifier = Modifier.weight(1f),
                            onClick = {
                                info?.ip?.let {
                                    copyToClipboard(context, "IP", it, if (isEn) "IP copied" else "IP скопійовано")
                                }
                            }
                        )
                        GlassActionButton(
                            text = if (ipHidden) (if (isEn) "Show" else "Показати") else (if (isEn) "Hide" else "Приховати"),
                            accent = false,
                            enabled = !info?.ip.isNullOrBlank(),
                            modifier = Modifier.weight(1f),
                            onClick = { ipHidden = !ipHidden }
                        )
                        GlassActionButton(
                            text = if (idLoading) "…" else (if (isEn) "Refresh" else "Оновити"),
                            accent = false,
                            enabled = !idLoading,
                            onClick = { loadIdentityAndPing() }
                        )
                    }

                    idError?.let { Text("${if (isEn) "Error" else "Помилка"}: $it", color = palette.warn, fontSize = 13.sp) }

                    info?.let {
                        val loc = listOfNotNull(it.city, it.region, it.country).joinToString(", ")
                        if (loc.isNotEmpty()) Text("≈ $loc", color = palette.muted, fontSize = 13.sp)
                        val ispText = listOfNotNull(it.isp ?: it.organization, it.asn?.let { a -> "AS$a" }).joinToString(" · ")
                        if (ispText.isNotEmpty()) Text(ispText, fontWeight = FontWeight.Medium, fontSize = 14.sp)
                        HorizontalDivider(color = palette.panelBorder)
                        Row(Modifier.fillMaxWidth(), horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                            GlassKpiTile(
                                if (isEn) "Ping" else "Пінг",
                                if (quickLatLoading) "…" else (quickLat?.medianMs?.let { ms -> "${"%.1f".format(Locale.US, ms)} ms" } ?: "—"),
                                palette.mintBright,
                                Modifier.weight(1f)
                            )
                            GlassKpiTile(
                                if (isEn) "Jitter" else "Джитер",
                                if (quickLatLoading) "…" else (quickLat?.jitterMs?.let { j -> "${"%.1f".format(Locale.US, j)} ms" } ?: "—"),
                                palette.violet,
                                Modifier.weight(1f)
                            )
                        }
                        Text("IPv4: ${if (ipHidden && v4Addr != null) "•••" else (v4Addr ?: "—")}", color = palette.muted, fontFamily = FontFamily.Monospace, fontSize = 12.sp)
                        Text("IPv6: ${if (ipHidden && v6Addr != null) "•••" else (v6Addr ?: (if (isEn) "Not detected" else "Не виявлено"))}", color = palette.muted, fontFamily = FontFamily.Monospace, fontSize = 12.sp)
                        it.ptr?.let { ptr -> Text("PTR: ${if (ipHidden) "•••" else ptr}", color = palette.muted, fontFamily = FontFamily.Monospace, fontSize = 11.sp) }
                    }

                    GlassActionButton(
                        text = if (isEn) "Diagnostic Support Report" else "Діагностичний звіт для підтримки",
                        modifier = Modifier.fillMaxWidth(),
                        onClick = {
                            reportMode = 0
                            reportIncludeIp = false
                            showReportDialog = true
                        }
                    )
                }

                // Express test card (≈1.5 MiB, website home quick check)
                GlassCard(radius = 16.dp, padding = 16.dp) {
                    Row(Modifier.fillMaxWidth(), horizontalArrangement = Arrangement.SpaceBetween, verticalAlignment = Alignment.CenterVertically) {
                        Column(Modifier.weight(1f)) {
                            Text(if (isEn) "Express test" else "Експрес-тест", fontWeight = FontWeight.SemiBold, fontSize = 15.sp)
                            Text(
                                if (expressJob != null) (if (isEn) "Measuring Cloudflare..." else "Вимірюємо Cloudflare...")
                                else expressResult?.let { r ->
                                    "≈ ↓ ${r.downloadMbps?.let { "%.1f".format(Locale.US, it) } ?: "—"} · ↑ ${r.uploadMbps?.let { "%.1f".format(Locale.US, it) } ?: "—"} Mbps"
                                } ?: (if (isEn) "Quick Cloudflare check + overhead" else "Швидка оцінка Cloudflare + службовий трафік"),
                                color = if (expressResult != null) palette.mintBright else palette.muted,
                                fontFamily = FontFamily.Monospace,
                                fontSize = 12.sp
                            )
                        }
                        GlassActionButton(
                            text = if (expressJob != null) (if (isEn) "Stop" else "Стоп") else (if (isEn) "Run" else "Старт"),
                            accent = expressJob == null,
                            onClick = {
                                if (expressJob != null) {
                                    expressJob?.cancel()
                                } else if (monitor.running) {
                                    pendingConflictAction = { launchExpressTest() }
                                } else {
                                    launchExpressTest()
                                }
                            }
                        )
                    }
                }
            }

            // ── 2: LOOKUP ──
            2 -> {
                GlassCard(radius = 16.dp, padding = 16.dp) {
                    Text(if (isEn) "IP or domain lookup" else "Пошук IP або домену", fontSize = 18.sp, fontWeight = FontWeight.SemiBold)
                    OutlinedTextField(
                        value = lookupInput,
                        onValueChange = { lookupInput = it },
                        singleLine = true,
                        modifier = Modifier.fillMaxWidth(),
                        placeholder = { Text("1.1.1.1 / example.org", color = palette.muted) },
                        shape = RoundedCornerShape(12.dp),
                        colors = fieldColors
                    )
                    Row(Modifier.fillMaxWidth(), horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                        GlassActionButton(
                            text = if (lookupLoading) (if (isEn) "Searching..." else "Пошук...") else (if (isEn) "Inspect" else "Перевірити"),
                            enabled = !lookupLoading && lookupInput.isNotBlank(),
                            modifier = Modifier.weight(1f),
                            onClick = { runLookup(lookupInput) }
                        )
                        if (lookupInput.isNotBlank()) {
                            val isFav = lookupInput.trim() in favorites
                            GlassActionButton(
                                text = if (isFav) "★" else "☆",
                                accent = isFav,
                                onClick = { onToggleFavorite(lookupInput.trim()) }
                            )
                        }
                    }
                    lookupError?.let { Text("${if (isEn) "Error" else "Помилка"}: $it", color = palette.warn, fontSize = 13.sp) }
                    lookupResult?.let { r ->
                        HorizontalDivider(color = palette.panelBorder)
                        Text(r.target, fontWeight = FontWeight.SemiBold, color = palette.mintBright, fontFamily = FontFamily.Monospace, fontSize = 17.sp)
                        r.ip?.let { Text("IP: $it", fontFamily = FontFamily.Monospace, fontSize = 13.sp) }
                        val geo = listOfNotNull(r.city, r.country).joinToString(", ")
                        if (geo.isNotEmpty()) Text("${if (isEn) "Geo" else "Географія"}: $geo", color = palette.muted)
                        r.isp?.let { Text("ISP: $it${r.asn?.let { a -> " (AS$a)" } ?: ""}") }
                        r.ptr?.let { Text("PTR: $it", color = palette.muted, fontFamily = FontFamily.Monospace, fontSize = 12.sp) }
                        r.registrar?.let { Text("RDAP: $it", color = palette.muted, fontSize = 12.sp) }
                        if (r.dnsRecords.isNotEmpty()) {
                            Text("DNS:", fontWeight = FontWeight.SemiBold, fontSize = 13.sp)
                            for (rec in r.dnsRecords.take(8)) Text("• $rec", color = palette.muted, fontFamily = FontFamily.Monospace, fontSize = 11.sp)
                        }
                        // Quick jump to Tools for the same target
                        Row(Modifier.fillMaxWidth(), horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                            listOf(0 to "DNS", 1 to "TLS", 2 to "Email", 3 to "DNSBL").forEach { (k, lbl) ->
                                Box(
                                    Modifier
                                        .weight(1f)
                                        .clip(RoundedCornerShape(10.dp))
                                        .background(palette.pillBg)
                                        .clickable {
                                            toolTarget = if (k == 3) (r.ip ?: r.target) else r.target
                                            toolKind = k
                                            subTab = 4
                                        }
                                        .padding(vertical = 8.dp),
                                    contentAlignment = Alignment.Center
                                ) {
                                    Text("$lbl →", color = palette.mint, fontSize = 11.sp, fontWeight = FontWeight.SemiBold)
                                }
                            }
                        }
                    }
                }
            }

            // ── 3: STABILITY (Quick 3s Ping + Chronograph) ──
            3 -> {
                val currentNode = nodes.getOrElse(selectedNodeIdx) { nodes.first() }
                val stab = vm.stability.value
                GlassCard(radius = 16.dp, padding = 16.dp) {
                    Row(Modifier.fillMaxWidth(), horizontalArrangement = Arrangement.SpaceBetween, verticalAlignment = Alignment.CenterVertically) {
                        Column(Modifier.weight(1f)) {
                            Text(if (isEn) "Quick stability check" else "Швидка перевірка стабільності", fontSize = 18.sp, fontWeight = FontWeight.Medium)
                            Text(
                                if (isEn) "15 HTTP probes (~3 s) • minimal traffic • ${currentNode.name}"
                                else "15 проб (~3 с) • мінімум трафіку • ${currentNode.name}",
                                color = palette.muted,
                                fontSize = 12.sp
                            )
                        }
                        GlassActionButton(
                            text = if (quickStabJob != null) "$quickStabProgress/15" else (if (isEn) "Run" else "Старт"),
                            enabled = quickStabJob == null && !monitor.running,
                            onClick = {
                                quickStabProgress = 0
                                quickStabJob = scope.launch {
                                    try {
                                        vm.stability.value = SpeedEngine.runStability(currentNode, probes = 15) { i, _ ->
                                            quickStabProgress = i
                                        }
                                    } finally {
                                        quickStabJob = null
                                    }
                                }
                            }
                        )
                    }
                    stab?.let { r ->
                        Row(Modifier.fillMaxWidth(), horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                            GlassKpiTile(if (isEn) "Median" else "Медіана", r.medianMs?.let { "${"%.1f".format(Locale.US, it)} ms" } ?: "—", palette.mintBright, Modifier.weight(1f))
                            GlassKpiTile(if (isEn) "Jitter" else "Джитер", r.jitterMs?.let { "${"%.1f".format(Locale.US, it)} ms" } ?: "—", palette.violet, Modifier.weight(1f))
                            GlassKpiTile(if (isEn) "Failed" else "Невдалих", "${r.sent - r.received}/${r.sent}", if (r.received < r.sent) palette.warn else palette.mint, Modifier.weight(1f))
                        }
                        Text(
                            "${r.nodeName} • Min ${r.minMs?.let { "%.1f".format(Locale.US, it) } ?: "—"} / Max ${r.maxMs?.let { "%.1f".format(Locale.US, it) } ?: "—"} ms • HTTP " +
                                (if (isEn) "errors" else "помилок") + " ${"%.1f".format(Locale.US, r.lossPercent)}%",
                            color = palette.muted,
                            fontFamily = FontFamily.Monospace,
                            fontSize = 11.sp
                        )
                    }
                }

                val pts = monitor.points
                val validMs = pts.mapNotNull { it.latencyMs }
                val failures = pts.count { it.latencyMs == null }
                val medianMs = SpeedEngine.median(validMs)
                val p95Ms = if (validMs.isNotEmpty()) validMs.sorted()[((validMs.size - 1) * 0.95).toInt()] else null
                val deltas = (1 until pts.size).mapNotNull { i ->
                    val a = pts[i - 1].latencyMs; val b = pts[i].latencyMs
                    if (a != null && b != null) abs(a - b) else null
                }
                val jitterMs = if (deltas.isNotEmpty()) deltas.average() else null

                GlassCard(radius = 16.dp, padding = 16.dp) {
                    Row(Modifier.fillMaxWidth(), horizontalArrangement = Arrangement.SpaceBetween, verticalAlignment = Alignment.CenterVertically) {
                        Text(if (isEn) "Chronograph" else "Хронограф стабільності", fontSize = 18.sp, fontWeight = FontWeight.SemiBold)
                        Text(
                            "${formatClock((monitor.elapsedMs / 1000).toInt())} / ${formatClock((if (monitor.running || monitor.startTimeMs > 0L) monitor.durationMin else chronoMinutes) * 60)}",
                            color = if (monitor.running) palette.mintBright else palette.muted,
                            fontFamily = FontFamily.Monospace,
                            fontWeight = FontWeight.SemiBold,
                            fontSize = 13.sp
                        )
                    }
                    Text(
                        if (isEn) "Probes every 5s. Runs in background across tabs with a live stop bar."
                        else "Перевірка кожні 5 с. Працює у фоні при переході між вкладками з індикатором зупинки.",
                        color = palette.muted,
                        fontSize = 12.sp
                    )
                    // Duration selector 1 / 5 / 15 / 30 / 60 min
                    Row(Modifier.fillMaxWidth(), horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                        listOf(1, 5, 15, 30, 60).forEach { m ->
                            val picked = chronoMinutes == m
                            Box(
                                Modifier
                                    .weight(1f)
                                    .clip(RoundedCornerShape(10.dp))
                                    .background(if (picked) palette.mintDeep else palette.pillBg)
                                    .clickable(enabled = !monitor.running) {
                                        chronoMinutes = m
                                        if (m >= 15) chronoWithSpeed = false
                                    }
                                    .padding(vertical = 8.dp),
                                contentAlignment = Alignment.Center
                            ) {
                                Text(if (isEn) "${m}m" else "$m хв", color = if (picked) palette.mintBright else palette.muted, fontSize = 12.sp, fontWeight = FontWeight.SemiBold)
                            }
                        }
                    }

                    Row(Modifier.fillMaxWidth(), verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.SpaceBetween) {
                        Column(Modifier.weight(1f)) {
                            Text(if (isEn) "Measure speed (1.5 MiB / 5s)" else "Вимірювати швидкість", fontSize = 13.sp, fontWeight = FontWeight.Medium)
                            Text(
                                if (chronoWithSpeed) "≈ ${chronoMinutes * 18} MiB • ${currentNode.name}"
                                else (if (isEn) "Latency only • minimal data" else "Лише затримка • мінімум трафіку"),
                                color = palette.muted,
                                fontSize = 11.sp
                            )
                        }
                        Switch(checked = chronoWithSpeed, enabled = !monitor.running, onCheckedChange = { chronoWithSpeed = it })
                    }

                    if (!monitor.running) {
                        GlassActionButton(
                            text = if (isEn) "Start Monitoring" else "Почати моніторинг",
                            modifier = Modifier.fillMaxWidth(),
                            onClick = { vm.startMonitor(currentNode, chronoMinutes, chronoWithSpeed) }
                        )
                    } else {
                        GlassActionButton(
                            text = if (isEn) "Stop Monitoring" else "Зупинити моніторинг",
                            accent = false,
                            modifier = Modifier.fillMaxWidth(),
                            onClick = { vm.stopMonitor() }
                        )
                    }

                    // Live latency sparkline graph
                    if (pts.isNotEmpty()) {
                        val peak = (validMs.maxOrNull() ?: 100.0).coerceAtLeast(40.0)
                        Canvas(
                            Modifier
                                .fillMaxWidth()
                                .height(110.dp)
                                .clip(RoundedCornerShape(12.dp))
                                .background(palette.pillBg)
                                .padding(8.dp)
                        ) {
                            val w = size.width
                            val h = size.height
                            val step = if (pts.size > 1) w / (pts.size - 1) else w
                            val path = Path()
                            var started = false
                            pts.forEachIndexed { i, p ->
                                val x = i * step
                                val ms = p.latencyMs
                                if (ms != null) {
                                    val y = h - ((ms / peak).toFloat().coerceIn(0f, 1f) * h)
                                    if (!started) { path.moveTo(x, y); started = true } else path.lineTo(x, y)
                                } else {
                                    started = false
                                    drawCircle(color = palette.warn, radius = 4f, center = Offset(x, h - 6f))
                                }
                            }
                            drawPath(path, color = palette.mint, style = Stroke(width = 3f, cap = StrokeCap.Round))
                        }

                        Row(Modifier.fillMaxWidth(), horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                            GlassKpiTile(if (isEn) "Median" else "Медіана", medianMs?.let { "${"%.1f".format(Locale.US, it)} ms" } ?: "—", palette.mintBright, Modifier.weight(1f))
                            GlassKpiTile("P95", p95Ms?.let { "${"%.1f".format(Locale.US, it)} ms" } ?: "—", palette.violet, Modifier.weight(1f))
                        }
                        Row(Modifier.fillMaxWidth(), horizontalArrangement = Arrangement.SpaceBetween, verticalAlignment = Alignment.CenterVertically) {
                            Text(
                                "${if (isEn) "Jitter" else "Джитер"}: ${jitterMs?.let { "%.1f ms".format(Locale.US, it) } ?: "—"} • ${if (isEn) "Fails" else "Збоїв"}: $failures/${pts.size}",
                                color = if (failures > 0) palette.warn else palette.muted,
                                fontFamily = FontFamily.Monospace,
                                fontSize = 12.sp
                            )
                            Text(
                                "CSV ↗",
                                color = palette.mint,
                                fontSize = 12.sp,
                                fontWeight = FontWeight.SemiBold,
                                modifier = Modifier.clickable {
                                    val csv = SpeedEngine.exportChronoCsv(monitor.nodeId, pts)
                                    val send = Intent(Intent.ACTION_SEND).apply {
                                        type = "text/csv"
                                        putExtra(Intent.EXTRA_SUBJECT, "NetScope Monitor CSV")
                                        putExtra(Intent.EXTRA_TEXT, csv)
                                    }
                                    runCatching { context.startActivity(Intent.createChooser(send, "CSV")) }
                                }
                            )
                        }
                    }
                }
            }

            // ── 4: TOOLS ──
            4 -> {
                GlassCard(radius = 16.dp, padding = 16.dp) {
                    Text(if (isEn) "NetScope Web Tools" else "Мережеві інструменти NetScope", fontSize = 18.sp, fontWeight = FontWeight.Medium)
                    Choices(listOf("DNS Prop", "TLS/Site", "Email", "DNSBL"), toolKind) { toolKind = it }
                    if (toolKind == 0) {
                        Row(Modifier.fillMaxWidth(), horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                            listOf("A", "AAAA", "MX", "TXT", "NS", "CNAME").forEach { t ->
                                val picked = dnsType == t
                                Box(
                                    Modifier
                                        .weight(1f)
                                        .clip(RoundedCornerShape(8.dp))
                                        .background(if (picked) palette.mintDeep else palette.pillBg)
                                        .clickable { dnsType = t }
                                        .padding(vertical = 8.dp),
                                    contentAlignment = Alignment.Center
                                ) {
                                    Text(t, fontSize = 11.sp, fontFamily = FontFamily.Monospace, fontWeight = FontWeight.SemiBold, color = if (picked) palette.mintBright else palette.muted)
                                }
                            }
                        }
                    }
                    OutlinedTextField(
                        value = toolTarget,
                        onValueChange = { toolTarget = it },
                        singleLine = true,
                        modifier = Modifier.fillMaxWidth(),
                        placeholder = { Text(if (toolKind == 3) "1.1.1.1" else "example.org", color = palette.muted) },
                        shape = RoundedCornerShape(12.dp),
                        colors = fieldColors
                    )
                    GlassActionButton(
                        text = if (toolLoading) (if (isEn) "Running..." else "Виконується...") else (if (isEn) "Run Check" else "Запустити перевірку"),
                        enabled = !toolLoading && toolTarget.isNotBlank(),
                        onClick = {
                            toolLoading = true
                            toolError = null
                            scope.launch {
                                when (toolKind) {
                                    0 -> NetScopeApi.fetchDnsPropagation(apiBaseUrl, toolTarget, dnsType)
                                        .onSuccess { dnsProp = it }.onFailure { toolError = it.message }
                                    1 -> NetScopeApi.inspectSite(apiBaseUrl, toolTarget)
                                        .onSuccess { siteInfo = it }.onFailure { toolError = it.message }
                                    2 -> NetScopeApi.fetchEmailAudit(apiBaseUrl, toolTarget)
                                        .onSuccess { emailInfo = it }.onFailure { toolError = it.message }
                                    3 -> NetScopeApi.checkDnsbl(apiBaseUrl, toolTarget)
                                        .onSuccess { dnsblInfo = it }.onFailure { toolError = it.message }
                                }
                                toolLoading = false
                            }
                        }
                    )
                    toolError?.let { Text("${if (isEn) "Error" else "Помилка"}: $it", color = palette.warn, fontSize = 12.sp) }

                    when (toolKind) {
                        0 -> dnsProp?.let { d ->
                            HorizontalDivider(color = palette.panelBorder)
                            Text(
                                "${d.domain} (${d.type}) • " + if (d.consistent) (if (isEn) "Consistent" else "Узгоджено") else (if (isEn) "Mixed" else "Різні відповіді"),
                                color = if (d.consistent) palette.mintBright else palette.warn,
                                fontWeight = FontWeight.SemiBold
                            )
                            for (row in d.rows.take(8)) {
                                Text("${row.resolver} (${row.ms}ms): ${row.records.joinToString().ifBlank { row.status }}", color = palette.muted, fontFamily = FontFamily.Monospace, fontSize = 11.sp)
                            }
                        }
                        1 -> siteInfo?.let { s ->
                            HorizontalDivider(color = palette.panelBorder)
                            Text("HTTP ${s.httpStatus ?: "—"} • ${s.totalMs} ms • ${s.resolvedIp ?: "—"}", color = palette.mintBright, fontFamily = FontFamily.Monospace, fontWeight = FontWeight.SemiBold)
                            s.server?.let { Text((if (isEn) "Server" else "Сервер") + ": $it", color = palette.muted, fontSize = 12.sp) }
                            s.tlsVersion?.let {
                                Text(
                                    "TLS: $it • " + if (s.tlsAuthorized) (if (isEn) "Valid" else "Дійсний") else (if (isEn) "Invalid" else "Недійсний"),
                                    color = if (s.tlsAuthorized) palette.mint else palette.warn,
                                    fontSize = 12.sp
                                )
                            }
                            s.tlsIssuer?.let { Text((if (isEn) "Issuer" else "Видавець") + ": $it", color = palette.muted, fontSize = 12.sp) }
                            s.tlsDaysRemaining?.let { Text((if (isEn) "Cert days left" else "Днів до закінчення") + ": $it", color = palette.muted, fontFamily = FontFamily.Monospace, fontSize = 12.sp) }
                        }
                        2 -> emailInfo?.let { e ->
                            HorizontalDivider(color = palette.panelBorder)
                            Text("MX: ${e.mxStatus} (${e.mxHosts.size})", color = palette.mintBright, fontWeight = FontWeight.SemiBold)
                            for (mx in e.mxHosts.take(4)) Text("• $mx", color = palette.muted, fontFamily = FontFamily.Monospace, fontSize = 11.sp)
                            val presentLbl = if (isEn) "present" else "є"
                            val missingLbl = if (isEn) "missing" else "відсутній"
                            Text("SPF: ${if (e.spfPresent) e.spfPolicy ?: presentLbl else missingLbl} • DMARC: ${if (e.dmarcPresent) e.dmarcPolicy ?: presentLbl else missingLbl}", color = palette.mint, fontSize = 12.sp)
                        }
                        3 -> dnsblInfo?.let { b ->
                            HorizontalDivider(color = palette.panelBorder)
                            Text("${b.ip}: ${b.listedCount}/${b.checked} " + (if (isEn) "listed" else "у списках"), color = if (b.listedCount == 0) palette.mintBright else palette.warn, fontFamily = FontFamily.Monospace, fontWeight = FontWeight.SemiBold)
                            for (name in b.listedNames) Text("• $name", color = palette.warn, fontSize = 12.sp)
                        }
                    }

                    HorizontalDivider(color = palette.panelBorder)
                    Row(Modifier.fillMaxWidth(), verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.SpaceBetween) {
                        Column(Modifier.weight(1f)) {
                            Text(if (isEn) "WebRTC & DNS Privacy Check" else "Перевірка WebRTC і DNS", fontWeight = FontWeight.SemiBold, fontSize = 13.sp)
                            Text(if (isEn) "Opens /tools/privacy in browser" else "Відкриває /tools/privacy у браузері", color = palette.muted, fontSize = 11.sp)
                        }
                        GlassActionButton(if (isEn) "Open ↗" else "Відкрити ↗", accent = false, onClick = {
                            val privacyUrl = "${apiBaseUrl.trimEnd('/')}${if (isEn) "/en" else ""}/tools/privacy"
                            runCatching { context.startActivity(Intent(Intent.ACTION_VIEW, privacyUrl.toUri())) }
                        })
                    }
                }
            }
        }
    }

    // Mutual exclusion dialog when starting Speedtest / Express while background Monitor is active
    pendingConflictAction?.let { proceed ->
        AlertDialog(
            onDismissRequest = { pendingConflictAction = null },
            containerColor = palette.panel,
            title = { Text(if (isEn) "Background monitor active" else "Триває фоновий моніторинг") },
            text = {
                Text(
                    if (isEn) "Active monitoring will skew the speed measurement. Stop monitoring and start the test?"
                    else "Активний моніторинг спотворить результат виміру. Зупинити моніторинг і почати тест?"
                )
            },
            confirmButton = {
                GlassActionButton(if (isEn) "Stop & Start" else "Зупинити й почати", onClick = {
                    vm.stopMonitor()
                    pendingConflictAction = null
                    proceed()
                })
            },
            dismissButton = { TextButton(onClick = { pendingConflictAction = null }) { Text(if (isEn) "Cancel" else "Скасувати") } }
        )
    }

    // Budgets above 1 GiB need an explicit confirmation, as on the website.
    confirmBudget?.let { cap ->
        AlertDialog(
            onDismissRequest = { confirmBudget = null },
            containerColor = palette.panel,
            title = { Text(if (isEn) "Large data budget" else "Великий обсяг даних") },
            text = {
                Text(if (isEn) "The test may use up to ${SpeedPlans.size(cap, true)}. Continue?"
                    else "Тест може використати до ${SpeedPlans.size(cap, false)}. Продовжити?")
            },
            confirmButton = {
                GlassActionButton(if (isEn) "Continue" else "Продовжити", onClick = {
                    confirmBudget = null
                    launchSpeedTest(nodes.getOrElse(selectedNodeIdx) { nodes.first() }, confirmed = true)
                })
            },
            dismissButton = { TextButton(onClick = { confirmBudget = null }) { Text(if (isEn) "Cancel" else "Скасувати") } }
        )
    }

    // Diagnostic Report dialog (Support / Text / JSON, IP excluded by default)
    if (showReportDialog) {
        val preview = remember(reportMode, reportIncludeIp, identity, v4Addr, v6Addr, quickLat, lastSpeed) {
            buildDiagnosticReport(reportMode, reportIncludeIp, isEn, identity, v4Addr, v6Addr, quickLat, lastSpeed, radio)
        }
        AlertDialog(
            onDismissRequest = { showReportDialog = false },
            containerColor = palette.panel,
            title = { Text(if (isEn) "Diagnostic Report" else "Діагностичний звіт") },
            text = {
                Column(verticalArrangement = Arrangement.spacedBy(8.dp)) {
                    Text(
                        if (isEn) "Review before sharing. IP address is excluded by default."
                        else "Перевірте перед копіюванням. IP-адресу вимкнено за замовчуванням.",
                        color = palette.muted,
                        fontSize = 12.sp
                    )
                    Choices(if (isEn) listOf("Support", "Text", "JSON") else listOf("Підтримка", "Текст", "JSON"), reportMode) { reportMode = it }
                    Row(verticalAlignment = Alignment.CenterVertically) {
                        Checkbox(checked = reportIncludeIp, onCheckedChange = { reportIncludeIp = it })
                        Text(if (isEn) "Include IP address" else "Включити IP-адресу", fontSize = 13.sp)
                    }
                    Box(
                        Modifier
                            .fillMaxWidth()
                            .heightIn(max = 180.dp)
                            .clip(RoundedCornerShape(10.dp))
                            .background(palette.pillBg)
                            .padding(12.dp)
                    ) {
                        Text(preview, fontFamily = FontFamily.Monospace, fontSize = 11.sp, maxLines = 12, overflow = TextOverflow.Ellipsis)
                    }
                }
            },
            confirmButton = {
                GlassActionButton(if (isEn) "Copy" else "Копіювати", onClick = {
                    copyToClipboard(context, "NetScope Report", preview, if (isEn) "Report copied" else "Звіт скопійовано")
                    showReportDialog = false
                })
            },
            dismissButton = {
                TextButton(onClick = { showReportDialog = false }) { Text(if (isEn) "Close" else "Закрити") }
            }
        )
    }
}

/** Mobile data or Data Saver: the automatic plan uses the 16 MiB test (website parity). */
internal fun isLowData(context: android.content.Context): Boolean = runCatching {
    val cm = context.getSystemService(android.net.ConnectivityManager::class.java)
    cm.isActiveNetworkMetered ||
        cm.restrictBackgroundStatus == android.net.ConnectivityManager.RESTRICT_BACKGROUND_STATUS_ENABLED
}.getOrDefault(false)

/** Keep the start and stop actions in the same position. */
@Composable
internal fun SpeedTestButton(text: String, description: String, accent: Boolean, onClick: () -> Unit) {
    val palette = LocalNetScopePalette.current
    val haptic = LocalSensory.current
    val shape = RoundedCornerShape(10.dp)
    Box(
        Modifier
            .padding(vertical = 4.dp)
            .fillMaxWidth().heightIn(min = 48.dp)
            .clip(shape)
            .background(if (accent) palette.mint else palette.pillBg)
            .border(1.dp, if (accent) Color.Transparent else palette.panelBorder, shape)
            .semantics { contentDescription = description; role = Role.Button }
            .clickable {
                haptic?.fire(SensoryEvent.CLOCK_TICK)
                onClick()
            },
        contentAlignment = Alignment.Center
    ) {
        Text(
            text,
            color = if (accent) palette.onAccent else palette.onSurface,
            fontWeight = FontWeight.Medium,
            fontSize = 15.sp
        )
    }
}
