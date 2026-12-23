package uk.org.netscope

import androidx.core.content.edit

import android.app.Application
import android.content.Context
import android.net.TrafficStats
import android.util.LruCache
import androidx.compose.ui.graphics.ImageBitmap
import androidx.compose.ui.graphics.asImageBitmap
import androidx.core.graphics.drawable.toBitmap
import androidx.lifecycle.AndroidViewModel
import androidx.lifecycle.viewModelScope
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.Job
import kotlinx.coroutines.delay
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.*
import androidx.compose.runtime.mutableStateOf
import kotlinx.coroutines.isActive
import kotlinx.coroutines.launch
import kotlinx.coroutines.withContext

data class LiveSpeedSample(val rxBps: Long, val txBps: Long, val tsMs: Long = System.currentTimeMillis())

data class MonitorSessionState(
    val running: Boolean = false,
    val nodeId: String = "cloud",
    val nodeName: String = "Інтернет · Cloudflare",
    val durationMin: Int = 1,
    val withSpeed: Boolean = true,
    val startTimeMs: Long = 0L,
    val elapsedMs: Long = 0L,
    val points: List<ChronoPoint> = emptyList()
) {
    val estimatedMiB: Int get() = if (withSpeed) durationMin * 18 else 0
}

class NetScopeViewModel(application: Application) : AndroidViewModel(application) {
    private val appContext = application.applicationContext
    val prefs = AppPrefs.get(appContext)
    val historyStore = HistoryStore.get(appContext)
    init {
        DomainRules.init(appContext)
        Blocklists.init(appContext)
    }

    private val _snapshot = MutableStateFlow(Snapshot())
    val snapshot: StateFlow<Snapshot> = _snapshot

    private val _period = MutableStateFlow(Period.TODAY)
    val period: StateFlow<Period> = _period

    private val _transport = MutableStateFlow(Transport.BOTH)
    val transport: StateFlow<Transport> = _transport

    private val _loading = MutableStateFlow(false)
    val loading: StateFlow<Boolean> = _loading

    private val _savedRules = MutableStateFlow<Map<String, Rule>>(emptyMap())
    val savedRules: StateFlow<Map<String, Rule>> = _savedRules

    private val _historySummary = MutableStateFlow<HistorySummary?>(null)
    val historySummary: StateFlow<HistorySummary?> = _historySummary

    private val _diskFlows = MutableStateFlow<List<Connection>>(emptyList())
    val diskFlows: StateFlow<List<Connection>> = _diskFlows

    val stability = mutableStateOf<StabilityResult?>(null)
    val testsTab = androidx.compose.runtime.mutableIntStateOf(0)
    val flowSelection = mutableStateOf<Connection?>(null)
    val undoMessage = mutableStateOf<String?>(null)
    val undoState = mutableStateOf<RuleUndo?>(null)
    val batchMode = mutableStateOf(false)
    val batchSelected = mutableStateOf(emptySet<String>())
    val journalFrozen = mutableStateOf(false)
    val frozenSnapshot = mutableStateOf<List<Connection>>(emptyList())
    val moreTab = androidx.compose.runtime.mutableIntStateOf(-1)
    val analyticsTopic = androidx.compose.runtime.mutableIntStateOf(0)
    private val _monitorState = MutableStateFlow(MonitorSessionState())
    val monitorState: StateFlow<MonitorSessionState> = _monitorState
    private var monitorJob: Job? = null
    private var monitorTicker: Job? = null
    var pendingIsolation = false
    var pendingPreset: String? = null
    val exceptions: Set<String> get() = prefs.settings.value.whitelistExceptions
    private var historyRead: Job? = null
    val clearing = mutableStateOf(false)
    private val iconCache = LruCache<String, ImageBitmap>(160)
    private var refreshJob: Job? = null
    private var lastRefreshElapsed: Long = 0L
    private val ruleWriter = java.util.concurrent.Executors.newSingleThreadExecutor { r ->
        Thread(r, "netscope-rules-io").apply { isDaemon = true }
    }

    override fun onCleared() {
        ruleWriter.shutdown()
    }

    val liveSpeeds = flow {
            var samples = List(24) { LiveSpeedSample(0, 0) }
            var lastRx = TrafficStats.getTotalRxBytes().coerceAtLeast(0L)
            var lastTx = TrafficStats.getTotalTxBytes().coerceAtLeast(0L)
            var lastTs = android.os.SystemClock.elapsedRealtime()
            while (true) {
                delay(1000L)
                val nowRx = TrafficStats.getTotalRxBytes().coerceAtLeast(0L)
                val nowTx = TrafficStats.getTotalTxBytes().coerceAtLeast(0L)
                val nowTs = android.os.SystemClock.elapsedRealtime()
                val dtMs = (nowTs - lastTs).coerceAtLeast(250L)
                val dRx = ((nowRx - lastRx).coerceAtLeast(0L) * 1000L) / dtMs
                val dTx = ((nowTx - lastTx).coerceAtLeast(0L) * 1000L) / dtMs
                lastRx = nowRx
                lastTx = nowTx
                lastTs = nowTs
                samples = samples.drop(1) + LiveSpeedSample(dRx, dTx)
                emit(samples)
            }
    }.flowOn(Dispatchers.IO).stateIn(viewModelScope, SharingStarted.WhileSubscribed(), List(24) { LiveSpeedSample(0, 0) })

    fun setPeriod(next: Period) {
        if (_period.value != next) {
            _period.value = next
            _snapshot.value = Snapshot(_snapshot.value.apps)
            refresh()
        }
    }

    fun setTransport(next: Transport) {
        if (_transport.value != next) {
            _transport.value = next
            refreshHistorySummary()
        }
    }

    private var rulesJob: Job? = null
    private fun reloadRules() {
        rulesJob?.cancel()
        rulesJob = viewModelScope.launch {
            _savedRules.value = withContext(Dispatchers.IO) {
                try { ruleWriter.submit {}.get() } catch (_: Exception) { }
                appContext.rules()
            }
        }
    }

    fun refreshIfStale(minAgeMs: Long = 10_000L) {
        val now = android.os.SystemClock.elapsedRealtime()
        if (_snapshot.value.apps.isEmpty() || now - lastRefreshElapsed >= minAgeMs) {
            refresh()
        }
    }

    fun refresh() {
        lastRefreshElapsed = android.os.SystemClock.elapsedRealtime()
        reloadRules()
        val includeSystem = prefs.settings.value.showSystemApps
        val currentPeriod = _period.value
        refreshJob?.cancel()
        refreshJob = viewModelScope.launch {
            _loading.value = true
            val snap = withContext(Dispatchers.IO) { appContext.snapshot(currentPeriod, includeSystem) }
            _snapshot.value = snap
            refreshHistorySummary()
            _loading.value = false
        }
    }

    fun refreshHistorySummary() {
        historyRead?.cancel()
        if (clearing.value || !historyStore.isDiskEnabled()) {
            _historySummary.value = null
            _diskFlows.value = emptyList()
            return
        }
        val currentPeriod = _period.value
        val currentTransport = _transport.value
        historyRead = viewModelScope.launch {
            val (sum, flows) = try {
                withContext(Dispatchers.IO) {
                    historyStore.flushBeforeRead()
                    historyStore.engine.summarize(currentPeriod, currentTransport) to historyStore.engine.recentFlows(100)
                }
            } catch (e: android.database.SQLException) {
                _historySummary.value = null
                _diskFlows.value = emptyList()
                val en = prefs.settings.value.language == AppLanguage.EN
                android.widget.Toast.makeText(appContext, if (en) "History unavailable" else "Історія недоступна", android.widget.Toast.LENGTH_LONG).show()
                return@launch
            }
            _historySummary.value = sum
            _diskFlows.value = flows
        }
    }

    private fun markCustom() {
        if (prefs.settings.value.lockdownActive) {
            // Manual changes end isolation. Keep the pre-isolation rules recoverable.
            val source = appContext.getSharedPreferences("isolation_backup", Context.MODE_PRIVATE)
            if (!hasProfileBackup() && source.getBoolean("has_backup", false)) {
                appContext.getSharedPreferences("rules_backup", Context.MODE_PRIVATE).edit {
                    clear()
                    putBoolean("has_backup", true)
                    for ((key, value) in source.all) if (value is String) putString(key, value)
                }
            }
            source.edit { clear() }
        }
        if (prefs.settings.value.activePreset != "custom" || prefs.settings.value.lockdownActive) {
            prefs.update { it.copy(activePreset = "custom", lockdownActive = false) }
        }
    }

    fun toggleRule(app: Program, bit: Int, restartFirewall: () -> Unit) {
        val current = _savedRules.value
        val old = current[app.pkg]?.takeIf { it.uid == app.uid }?.mask ?: 0
        saveBatch(mapOf(app.pkg to Rule(app.uid, (old xor bit).coerceIn(0, 15))))
        markCustom()
        if (Firewall.state.value.active) restartFirewall()
    }

    fun setRuleMask(app: Program, mask: Int, restartFirewall: () -> Unit) {
        saveBatch(mapOf(app.pkg to Rule(app.uid, mask.coerceIn(0, 15))))
        markCustom()
        if (Firewall.state.value.active) restartFirewall()
    }

    private fun saveBatch(changes: Map<String, Rule>) {
        rulesJob?.cancel()
        val installs = _snapshot.value.installs
        _savedRules.value = (_savedRules.value + changes).filterValues { it.mask != 0 }
        ruleWriter.execute {
            appContext.saveRules(changes, installs)
            FirewallWidgetProvider.updateAll(appContext)
        }
    }

    fun applyBatchMask(apps: List<Program>, addBits: Int, clearBits: Int = 0, restartFirewall: () -> Unit) {
        val current = _savedRules.value
        val changes = mutableMapOf<String, Rule>()
        for (app in apps) {
            val old = current[app.pkg]?.takeIf { it.uid == app.uid }?.mask ?: 0
            val next = ((old or addBits) and clearBits.inv()).coerceIn(0, 15)
            if (next != old) changes[app.pkg] = Rule(app.uid, next)
        }
        if (changes.isEmpty()) return
        saveBatch(changes)
        markCustom()
        if (Firewall.state.value.active) restartFirewall()
    }

    fun hasProfileBackup() = appContext.getSharedPreferences("rules_backup", Context.MODE_PRIVATE)
        .getBoolean("has_backup", false)

    private fun backupRulesIfNeeded(name: String = "rules_backup") {
        val backup = appContext.getSharedPreferences(name, Context.MODE_PRIVATE)
        if (backup.getBoolean("has_backup", false)) return
        val current = appContext.getSharedPreferences("rules", Context.MODE_PRIVATE).all
        backup.edit {
            clear()
            putBoolean("has_backup", true)
            putString("profile", prefs.settings.value.activePreset)
            for ((k, v) in current) if (v is String) putString("r:$k", v)
        }
    }

    private fun restoreRulesBackup(name: String = "rules_backup"): String? {
        val backup = appContext.getSharedPreferences(name, Context.MODE_PRIVATE)
        if (!backup.getBoolean("has_backup", false)) return null
        val previous = backup.getString("profile", "normal") ?: "normal"
        appContext.getSharedPreferences("rules", Context.MODE_PRIVATE).edit {
            clear()
            for ((k, v) in backup.all) {
                if (k.startsWith("r:") && v is String) putString(k.removePrefix("r:"), v)
            }
        }
        backup.edit { clear() }
        reloadRules()
        FirewallWidgetProvider.updateAll(appContext)
        return previous
    }

    fun resetAppRules(restart: () -> Unit) {
        rulesJob?.cancel()
        for (name in listOf("rules", "rules_backup", "isolation_backup")) {
            appContext.getSharedPreferences(name, Context.MODE_PRIVATE).edit { clear() }
        }
        _savedRules.value = emptyMap()
        prefs.update { it.copy(activePreset = "normal", lockdownActive = false) }
        FirewallWidgetProvider.updateAll(appContext)
        if (Firewall.state.value.active) restart()
    }

    fun undoChanges(before: Map<String, Rule>, after: Map<String, Rule>, installs: Map<String, Long>, restart: () -> Unit) {
        if (prefs.settings.value.lockdownActive) return
        val changes = undoDelta(before, after, _savedRules.value).filterKeys {
            installs[it] != null && installs[it] == _snapshot.value.installs[it]
        }
        if (changes.isEmpty()) return
        saveBatch(changes)
        prefs.update { it.copy(activePreset = "custom", lockdownActive = false) }
        if (Firewall.state.value.active) restart()
    }


    fun presetTargets(preset: String): List<Program> {
        val snap = _snapshot.value
        val userApps = snap.apps.filter { !it.isSystem }
        return when (preset) {
            "wifi_only", "no_wifi", "monitor" -> userApps
            "strict" -> userApps.filter { it.pkg !in exceptions }
            else -> emptyList()
        }
    }

    fun applyPreset(preset: String, restartFirewall: () -> Unit) {
        if (prefs.settings.value.lockdownActive) return
        val apps = _snapshot.value.apps
        val current = _savedRules.value
        when (preset) {
            "normal" -> {
                restoreRulesBackup()
            }
            "wifi_only" -> {
                backupRulesIfNeeded()
                saveBatch(apps.filter { !it.isSystem }.associate { app ->
                    val old = current[app.pkg]?.takeIf { it.uid == app.uid }?.mask ?: 0
                    app.pkg to Rule(app.uid, (old or 2) and 1.inv())
                })
            }
            "no_wifi" -> {
                backupRulesIfNeeded()
                saveBatch(apps.filter { !it.isSystem }.associate { app ->
                    val old = current[app.pkg]?.takeIf { it.uid == app.uid }?.mask ?: 0
                    app.pkg to Rule(app.uid, (old or 1) and 2.inv())
                })
            }
            "strict" -> {
                backupRulesIfNeeded()
                val whitelist = exceptions
                saveBatch(apps.filter { !it.isSystem }.associate { app ->
                    val mask = if (app.pkg in whitelist) 4 else 3
                    app.pkg to Rule(app.uid, mask)
                })
            }
            "monitor" -> {
                backupRulesIfNeeded()
                val targets = presetTargets("monitor")
                saveBatch(targets.associate { app ->
                    val old = current[app.pkg]?.takeIf { it.uid == app.uid }?.mask ?: 0
                    app.pkg to Rule(app.uid, old or 4)
                })
            }
        }
        prefs.update { it.copy(activePreset = preset, lockdownActive = false) }
        if (Firewall.state.value.active) restartFirewall()
    }

    fun setLockdown(enabled: Boolean, restartFirewall: () -> Unit) {
        if (enabled) {
            if (prefs.settings.value.lockdownActive) return
            appContext.getSharedPreferences("isolation_backup", Context.MODE_PRIVATE).edit { clear() }
            backupRulesIfNeeded("isolation_backup")
            val whitelist = exceptions
            saveBatch(_snapshot.value.apps.filter { !it.isSystem }.associate { app ->
                val mask = if (app.pkg in whitelist) 0 else 3
                app.pkg to Rule(app.uid, mask)
            })
            prefs.update { it.copy(lockdownActive = true) }
        } else {
            if (!prefs.settings.value.lockdownActive) return
            // Older installations shared a single backup with normal profiles.
            val previous = restoreRulesBackup("isolation_backup") ?: restoreRulesBackup() ?: "normal"
            prefs.update { it.copy(lockdownActive = false, activePreset = previous) }
        }
        if (Firewall.state.value.active) restartFirewall()
    }

    fun setBatchMonitoring(apps: List<Program>, enable: Boolean, restartFirewall: () -> Unit) =
        applyBatchMask(apps, if (enable) 4 else 0, if (enable) 0 else 4, restartFirewall)

    fun clearAllHistory() {
        if (clearing.value) return
        clearing.value = true
        historyRead?.cancel()
        Firewall.clearHistory()
        viewModelScope.launch {
            try {
                historyStore.clearAll()
            } catch (e: Exception) {
                val en = prefs.settings.value.language == AppLanguage.EN
                android.widget.Toast.makeText(appContext, if (en) "Could not clear history" else "Не вдалося очистити історію", android.widget.Toast.LENGTH_LONG).show()
            } finally {
                clearing.value = false
                refreshHistorySummary()
            }
        }
        _historySummary.value = null
        _diskFlows.value = emptyList()
    }

    fun startMonitor(node: SpeedNode, durationMin: Int, withSpeed: Boolean) {
        stopMonitor()
        val started = System.currentTimeMillis()
        val limitMs = durationMin * 60_000L
        _monitorState.value = MonitorSessionState(
            running = true,
            nodeId = node.id,
            nodeName = node.name,
            durationMin = durationMin,
            withSpeed = withSpeed,
            startTimeMs = started,
            elapsedMs = 0L,
            points = emptyList()
        )
        monitorTicker = viewModelScope.launch {
            while (isActive) {
                delay(1000L)
                val elapsed = (System.currentTimeMillis() - started).coerceAtMost(limitMs)
                _monitorState.value = _monitorState.value.copy(elapsedMs = elapsed)
                if (elapsed >= limitMs) {
                    stopMonitor()
                    break
                }
            }
        }
        monitorJob = viewModelScope.launch(Dispatchers.IO) {
            while (isActive) {
                val sampleStart = System.currentTimeMillis()
                if (sampleStart - started >= limitMs) break
                val ms = SpeedEngine.probeLatencyOnce(node.echoUrl)
                var down: Double? = null
                var up: Double? = null
                if (withSpeed && isActive && System.currentTimeMillis() - started < limitMs - 1000L) {
                    val sp = runCatching { SpeedEngine.probeShortSpeed(node) }.getOrNull()
                    down = sp?.downloadMbps
                    up = sp?.uploadMbps
                }
                val pt = ChronoPoint(sampleStart, ms, down, up)
                _monitorState.value = _monitorState.value.copy(
                    points = (_monitorState.value.points + pt).takeLast(720)
                )
                val spent = System.currentTimeMillis() - sampleStart
                val waitMs = (5_000L - spent).coerceAtLeast(300L)
                delay(waitMs)
            }
            if (_monitorState.value.running) {
                _monitorState.value = _monitorState.value.copy(running = false, elapsedMs = limitMs)
            }
        }
    }

    fun stopMonitor() {
        monitorJob?.cancel()
        monitorTicker?.cancel()
        monitorJob = null
        monitorTicker = null
        val cur = _monitorState.value
        if (cur.running) {
            val elapsed = if (cur.startTimeMs > 0L) {
                (System.currentTimeMillis() - cur.startTimeMs).coerceAtMost(cur.durationMin * 60_000L)
            } else cur.elapsedMs
            _monitorState.value = cur.copy(running = false, elapsedMs = elapsed)
        }
    }

    suspend fun loadIcon(pkg: String): ImageBitmap? {
        iconCache.get(pkg)?.let { return it }
        return withContext(Dispatchers.IO) {
            runCatching {
                appContext.packageManager.getApplicationIcon(pkg).toBitmap(96, 96).asImageBitmap()
            }.getOrNull()?.also { iconCache.put(pkg, it) }
        }
    }
}
