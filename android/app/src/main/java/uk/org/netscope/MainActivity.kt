package uk.org.netscope

import android.content.BroadcastReceiver
import android.content.Context
import android.content.Intent
import android.content.IntentFilter
import android.content.pm.ApplicationInfo
import android.net.VpnService
import android.os.Build
import android.os.Bundle
import android.provider.Settings
import androidx.activity.ComponentActivity
import androidx.activity.SystemBarStyle
import androidx.activity.compose.BackHandler
import androidx.activity.compose.setContent
import androidx.activity.enableEdgeToEdge
import androidx.activity.result.contract.ActivityResultContracts.*
import androidx.compose.animation.AnimatedContent
import androidx.compose.animation.AnimatedVisibility
import androidx.compose.animation.core.Spring
import androidx.compose.animation.core.animateDpAsState
import androidx.compose.animation.core.spring
import androidx.compose.animation.fadeIn
import androidx.compose.animation.fadeOut
import androidx.compose.animation.slideInVertically
import androidx.compose.animation.slideOutVertically
import androidx.compose.animation.togetherWith
import androidx.compose.foundation.*
import androidx.compose.foundation.gestures.detectHorizontalDragGestures
import androidx.compose.foundation.layout.*
import androidx.compose.foundation.lazy.*
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.automirrored.filled.List
import androidx.compose.material.icons.filled.*
import androidx.compose.material.icons.outlined.Notifications
import androidx.compose.material3.*
import androidx.compose.material3.pulltorefresh.PullToRefreshBox
import androidx.compose.runtime.*
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.ui.*
import androidx.compose.ui.draw.clip
import androidx.compose.ui.draw.drawBehind
import androidx.compose.ui.geometry.CornerRadius
import androidx.compose.ui.geometry.Offset
import androidx.compose.ui.geometry.Size
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.ImageBitmap
import androidx.compose.ui.input.pointer.pointerInput
import androidx.compose.ui.semantics.*
import androidx.compose.ui.text.TextStyle
import androidx.compose.ui.text.font.FontFamily
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.*
import androidx.lifecycle.ViewModelProvider
import androidx.lifecycle.compose.collectAsStateWithLifecycle
import kotlinx.coroutines.flow.first
import kotlinx.coroutines.delay
import kotlinx.coroutines.launch
import kotlin.math.roundToInt

class MainActivity : ComponentActivity() {
    private lateinit var vm: NetScopeViewModel
    private lateinit var sensoryEngine: SensoryEngine
    private var showAlerts by mutableStateOf(false)

    override fun onNewIntent(intent: Intent) {
        super.onNewIntent(intent)
        if (intent.action == SHOW_ALERTS && BehaviorStore.enabled.value) showAlerts = true
    }

    override fun onSaveInstanceState(outState: Bundle) {
        outState.putBoolean("alertsOpen", showAlerts)
        super.onSaveInstanceState(outState)
    }

    private val packageChanges = object : BroadcastReceiver() {
        override fun onReceive(context: Context, intent: Intent) {
            if (!intent.getBooleanExtra(Intent.EXTRA_REPLACING, false)) vm.refresh()
        }
    }
    private val vpn = registerForActivityResult(StartActivityForResult()) {
        if (it.resultCode == RESULT_OK) completeVpn() else {
            vm.pendingIsolation = false
            vm.pendingPreset = null
        }
    }
    private val notification = registerForActivityResult(RequestPermission()) { requestVpn() }

    private fun completeVpn() {
        if (vm.pendingIsolation) {
            vm.pendingIsolation = false
            if (vm.snapshot.value.apps.isEmpty()) return
            vm.setLockdown(true, ::startBlock)
        }
        vm.pendingPreset?.let { preset ->
            vm.pendingPreset = null
            if (vm.snapshot.value.apps.isNotEmpty()) vm.applyPreset(preset, ::startBlock)
        }
        startBlock()
    }

    private fun requestVpn() {
        val consent = VpnService.prepare(this)
        if (consent == null) completeVpn() else vpn.launch(consent)
    }

    private fun startBlock() {
        startForegroundService(Intent(this, Firewall::class.java).setAction(Firewall.REFRESH))
    }

    private fun snoozeBlock(minutes: Int) {
        startForegroundService(
            Intent(this, Firewall::class.java)
                .setAction(Firewall.SNOOZE)
                .putExtra(Firewall.EXTRA_MINUTES, minutes)
        )
    }

    private fun resumeBlock() {
        startForegroundService(Intent(this, Firewall::class.java).setAction(Firewall.RESUME))
    }

    override fun onResume() {
        super.onResume()
        vm.refreshIfStale()
    }

    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        NetScopeApi.cacheDir = cacheDir
        showAlerts = savedInstanceState?.getBoolean("alertsOpen") ?: (intent.action == SHOW_ALERTS)
        enableEdgeToEdge(
            statusBarStyle = SystemBarStyle.dark(android.graphics.Color.TRANSPARENT),
            navigationBarStyle = SystemBarStyle.dark(android.graphics.Color.TRANSPARENT)
        )
        vm = ViewModelProvider(this)[NetScopeViewModel::class.java]
        sensoryEngine = SensoryEngine(applicationContext)
        registerReceiver(packageChanges, IntentFilter().apply {
            addAction(Intent.ACTION_PACKAGE_ADDED)
            addAction(Intent.ACTION_PACKAGE_REMOVED)
            addDataScheme("package")
        })
        setContent {
            val settings by vm.prefs.settings.collectAsStateWithLifecycle()
            SideEffect { sensoryEngine.settings = settings }
            val sysDark = isSystemInDarkTheme()
            val dark = when (settings.theme) {
                ThemeMode.DARK -> true
                ThemeMode.LIGHT -> false
                ThemeMode.SYSTEM -> sysDark
            }
            LaunchedEffect(dark) {
                val style = if (dark) SystemBarStyle.dark(android.graphics.Color.TRANSPARENT)
                else SystemBarStyle.light(android.graphics.Color.TRANSPARENT, android.graphics.Color.TRANSPARENT)
                enableEdgeToEdge(statusBarStyle = style, navigationBarStyle = style)
            }
            val sysReducedMotion = remember {
                runCatching {
                    Settings.Global.getFloat(contentResolver, Settings.Global.ANIMATOR_DURATION_SCALE, 1f) == 0f
                }.getOrDefault(false)
            }
            CompositionLocalProvider(
                LocalSensory provides sensoryEngine,
                LocalReducedMotion provides (settings.reduceMotion || sysReducedMotion)
            ) {
                NetScopeTheme(settings.theme) {
                    Surface(
                        color = MaterialTheme.colorScheme.background,
                        contentColor = MaterialTheme.colorScheme.onBackground
                    ) {
                        val ready by produceState(false) {
                            kotlinx.coroutines.withContext(kotlinx.coroutines.Dispatchers.IO) {
                                BehaviorStore.init(applicationContext)
                            }
                            value = true
                        }
                        if (ready) Dashboard(settings)
                    }
                }
            }
        }
    }

    override fun onDestroy() {
        unregisterReceiver(packageChanges)
        sensoryEngine.release()
        super.onDestroy()
    }

    @OptIn(ExperimentalMaterial3Api::class, ExperimentalFoundationApi::class)
    @Composable
    private fun Dashboard(settings: UserSettings) {
        val palette = LocalNetScopePalette.current
        val sensory = LocalSensory.current
        val scope = rememberCoroutineScope()

        val data by vm.snapshot.collectAsStateWithLifecycle()
        val analyzing by BehaviorStore.enabled.collectAsStateWithLifecycle()
        LaunchedEffect(analyzing) { if (!analyzing) showAlerts = false }
        val period by vm.period.collectAsStateWithLifecycle()
        val transport by vm.transport.collectAsStateWithLifecycle()
        val loading by vm.loading.collectAsStateWithLifecycle()
        val saved by vm.savedRules.collectAsStateWithLifecycle()
        val historySummary by vm.historySummary.collectAsStateWithLifecycle()
        val diskFlows by vm.diskFlows.collectAsStateWithLifecycle()

        val status by Firewall.state.collectAsStateWithLifecycle()
        val monitor by vm.monitorState.collectAsStateWithLifecycle()
        val domainRules by DomainRules.state.collectAsStateWithLifecycle()
        val behaviorAlerts by BehaviorStore.alerts.collectAsStateWithLifecycle()
        val unreadAlerts = remember(behaviorAlerts) { behaviorAlerts.count { !it.reviewed } }

        val active = status.active
        val isolated = settings.lockdownActive && active && !status.standby && status.blocked.isNotEmpty() &&
            data.apps.filter { !it.isSystem && it.pkg !in vm.exceptions }.all { it.pkg in status.blocked } &&
            status.blocked == saved.filterValues { it.blocks(status.link) }.keys
        var askIsolation by rememberSaveable { mutableStateOf(false) }
        var askPreset by rememberSaveable { mutableStateOf<String?>(null) }
        fun isolation(enable: Boolean) {
            if (!enable) vm.setLockdown(false, ::startBlock)
            else if (!loading && data.apps.any { !it.isSystem && it.pkg !in vm.exceptions }) askIsolation = true
        }
        var confirm by remember { mutableStateOf(false) }
        var tab by rememberSaveable { mutableIntStateOf(0) } // 0=Overview, 1=Apps, 2=Journal, 3=Tests, 4=More, 5=Live
        var journalSubTab by rememberSaveable { mutableIntStateOf(0) } // 0=Flows, 1=Spikes/Analysis
        val typing = WindowInsets.ime.getBottom(androidx.compose.ui.platform.LocalDensity.current) > 0
        var sheetPkg by rememberSaveable { mutableStateOf<String?>(null) }
        var fullDetailPkg by rememberSaveable { mutableStateOf<String?>(null) }
        val liveEvents = if (tab == 0 || tab == 2 || sheetPkg != null || fullDetailPkg != null)
            Firewall.history.collectAsStateWithLifecycle(initialValue = emptyList()).value else emptyList()
        val events = remember(liveEvents, diskFlows, settings.diskHistoryEnabled) {
            if (!settings.diskHistoryEnabled || diskFlows.isEmpty()) liveEvents else
                (liveEvents + diskFlows).distinctBy { it.flowId }.sortedByDescending { it.time }.take(100)
        }
        var decision by rememberSaveable { mutableIntStateOf(0) }
        var search by rememberSaveable { mutableStateOf("") }
        var journalApp by rememberSaveable { mutableStateOf<String?>(null) }
        var direction by rememberSaveable { mutableStateOf<String?>(null) }
        var byCountry by rememberSaveable { mutableStateOf(false) }
        var appCat by rememberSaveable { mutableIntStateOf(0) } // 0=All, 1=Rules, 2=Social, 3=Media, 4=Games, 5=Other
        var query by rememberSaveable { mutableStateOf("") }
        var disclosure by remember { mutableStateOf(false) }
        var pendingLookupConfirm by remember { mutableStateOf<String?>(null) }
        var activeLookupTarget by rememberSaveable { mutableStateOf<String?>(null) }

        // Global Command Bar
        var commandBarOpen by remember { mutableStateOf(false) }

        // Batch Multi-Select state (Apps)
        var batchMode by vm.batchMode
        var batchSelected by vm.batchSelected

        // Undo Snackbar state (Swipe-to-Block)
        var undoMessage by vm.undoMessage
        val undoCallback = vm.undoState.value

        // Journal Freeze + Group + Geiger state
        var journalFrozen by vm.journalFrozen
        var frozenSnapshot by vm.frozenSnapshot
        var groupDuplicates by rememberSaveable { mutableStateOf(true) }
        var geigerEnabled by rememberSaveable { mutableStateOf(false) }
        var lastDroppedSeen by remember { mutableLongStateOf(status.dropped) }

        // Geiger click when new BLOCK packets arrive while enabled
        LaunchedEffect(status.dropped, geigerEnabled) {
            if (geigerEnabled && status.dropped > lastDroppedSeen) {
                sensory?.fire(SensoryEvent.GEIGER)
            }
            lastDroppedSeen = status.dropped
        }

        // Pull-to-Refresh + Shimmer state
        var manualRefreshing by remember { mutableStateOf(false) }

        val groups = remember(data.apps) { data.apps.groupingBy { it.uid }.eachCount() }
        val packageIndex = remember(data.apps) { data.apps.associateBy { it.pkg } }

        BackHandler(tab != 0 && fullDetailPkg == null && !commandBarOpen) {
            when {
                tab == 4 && vm.moreTab.intValue >= 0 -> vm.moreTab.intValue = -1
                batchMode -> { batchMode = false; batchSelected = emptySet() }
                tab == 2 && journalSubTab != 0 -> journalSubTab = 0
                tab == 2 && journalApp != null -> journalApp = null
                tab == 2 && direction != null -> direction = null
                else -> { direction = null; tab = 0 }
            }
        }

        val folderCounts = remember(data.apps, saved) {
            AppFolder.entries.associateWith { folder ->
                data.apps.count { AppClassifier.matchesFolder(it, folder, saved) }
            }
        }
        val visibleFolders = remember(folderCounts) {
            AppFolder.entries.filter { it == AppFolder.ALL || it == AppFolder.RULES || (folderCounts[it] ?: 0) > 0 }
        }
        val activeFolder = visibleFolders.getOrElse(appCat) { AppFolder.ALL }

        var sort by rememberSaveable { mutableIntStateOf(0) }
        val matches = remember(data, query, activeFolder, saved, transport, sort) {
            data.apps.filter { app -> AppClassifier.matchesFolder(app, activeFolder, saved) }
                .filter { it.name.contains(query, true) || it.pkg.contains(query, true) }
                .sortedWith(when (sort) {
                    1 -> compareBy { it.name.lowercase() }
                    2 -> compareByDescending { (saved[it.pkg]?.mask ?: 0) and 3 != 0 }
                    3 -> compareByDescending { (saved[it.pkg]?.mask ?: 0) and 4 != 0 }
                    else -> compareByDescending { transport.usage(data.totals?.get(it.uid) ?: Traffic()).total }
                })
        }

        val largeText = androidx.compose.ui.platform.LocalDensity.current.fontScale >= 1.2f
        val isEn = settings.language == AppLanguage.EN
        SideEffect { NetScopeApi.english = isEn }
        val strings = remember(settings.language, resources.configuration) {
            val config = android.content.res.Configuration(resources.configuration)
            config.setLocale(java.util.Locale.forLanguageTag(settings.language.tag))
            createConfigurationContext(config).resources
        }
        val networkLabel = if (!isEn) status.link.label else when (status.link) {
            Link.WIFI -> "Wi-Fi"
            Link.CELL -> "Mobile"
            Link.OTHER -> "Other"
        }
        var pending by remember { mutableStateOf<Pair<String, () -> Unit>?>(null) }
        fun confirmChange(title: String, change: () -> Unit) { pending = title to change }
        fun changeRules(apps: List<Program>, add: Int, clear: Int) {
            val before = vm.savedRules.value
            vm.applyBatchMask(apps, add, clear, ::startBlock)
            val after = vm.savedRules.value
            if (before == after) return
            val installs = data.installs
            vm.undoState.value = RuleUndo(before, after, installs)
            undoMessage = if (isEn) "Rules saved" else "Правила збережено"
        }
        fun clearHistory() {
            confirmChange(if (isEn) "Delete all connection history and hourly totals? Rules will stay." else "Видалити всю історію з’єднань і погодинні підсумки? Правила залишаться.") {
                journalFrozen = false
                frozenSnapshot = emptyList()
                sheetPkg = null; vm.flowSelection.value = null
                vm.clearAllHistory()
            }
        }
        pending?.let { (title, action) ->
            ConfirmChange(title, isEn, { pending = null }) { pending = null; action() }
        }
        var dockCompact by remember { mutableStateOf(false) }
        LaunchedEffect(tab) {
            dockCompact = false
            if (tab != 1) {
                batchMode = false
                batchSelected = emptySet()
            }
        }

        val renderEvent: @Composable (Connection, Int) -> Unit = { event, count ->
            val domKey = event.domain?.let { DomainRuleSet.domainKey(event.pkg, it) }
            val globalDomKey = event.domain?.let { DomainRuleSet.domainKey("*", it) }
            val domBlocked = (domKey != null && domKey in domainRules.blockedDomains) ||
                (globalDomKey != null && globalDomKey in domainRules.blockedDomains)
            val ccKey = event.country?.let { DomainRuleSet.countryKey(event.pkg, it) }
            val globalCcKey = event.country?.let { DomainRuleSet.countryKey("*", it) }
            val ccBlocked = (ccKey != null && ccKey in domainRules.blockedCountries) ||
                (globalCcKey != null && globalCcKey in domainRules.blockedCountries)
            EventRow(
                event = event,
                app = packageIndex[event.pkg],
                isEn = isEn,
                repeatCount = count,
                isDomainBlocked = domBlocked,
                globalDomain = globalDomKey != null && globalDomKey in domainRules.blockedDomains,
                globalCountry = globalCcKey != null && globalCcKey in domainRules.blockedCountries,
                isCountryBlocked = ccBlocked,
                onClick = {
                    sensory?.fire(SensoryEvent.CLOCK_TICK)
                    vm.flowSelection.value = event
                    sheetPkg = event.pkg
                },
                onLookup = { target -> pendingLookupConfirm = target },
                onToggleBlockDomain = { dom ->
                    sensory?.fire(if (domBlocked) SensoryEvent.UNDO else SensoryEvent.REJECT)
                    if (domBlocked) {
                        if (globalDomKey != null && globalDomKey in domainRules.blockedDomains) journalSubTab = 2
                        else if (domKey != null && domKey in domainRules.blockedDomains) DomainRules.unblockDomain(this@MainActivity, domKey)
                        else journalSubTab = 2
                    } else {
                        DomainRules.blockDomain(this@MainActivity, dom, event.pkg)
                    }
                },
                onToggleBlockCountry = { cc ->
                    sensory?.fire(if (ccBlocked) SensoryEvent.UNDO else SensoryEvent.REJECT)
                    if (ccBlocked) {
                        if (globalCcKey != null && globalCcKey in domainRules.blockedCountries) journalSubTab = 2
                        else if (ccKey != null && ccKey in domainRules.blockedCountries) DomainRules.unblockCountry(this@MainActivity, ccKey)
                        else journalSubTab = 2
                    } else {
                        DomainRules.blockCountry(this@MainActivity, cc, event.pkg)
                    }
                }
            )
        }
        val inspector: @Composable () -> Unit = {
            sheetPkg?.takeUnless { showAlerts }?.let { packageIndex[it] }?.let { app ->
                val appMask = saved[app.pkg]?.takeIf { it.uid == app.uid }?.mask ?: 0
                val appEvents = remember(events, app.pkg) { events.filter { it.pkg == app.pkg } }
                val recentDomains = remember(appEvents) { appEvents.mapNotNull { it.domain }.distinct().take(5) }
                val appTraffic = data.totals?.get(app.uid)
                Column(
                    Modifier
                        .fillMaxWidth().verticalScroll(rememberScrollState())
                        .padding(horizontal = 20.dp)
                        .padding(bottom = 28.dp),
                    verticalArrangement = Arrangement.spacedBy(12.dp)
                ) {
                    Row(Modifier.fillMaxWidth(), horizontalArrangement = Arrangement.SpaceBetween, verticalAlignment = Alignment.CenterVertically) {
                        Column(Modifier.weight(1f)) {
                            Text(app.name, fontSize = 18.sp, fontWeight = FontWeight.SemiBold)
                            Text(app.pkg, color = palette.muted, fontFamily = FontFamily.Monospace, fontSize = 11.sp, maxLines = 1, overflow = TextOverflow.Ellipsis)
                        }
                        appTraffic?.let {
                            Text(
                                bytes(transport.usage(it).total, isEn),
                                color = palette.mintBright,
                                fontFamily = FontFamily.Monospace,
                                fontWeight = FontWeight.SemiBold,
                                style = TextStyle(fontFeatureSettings = "tnum")
                            )
                        }
                    }

                    FlowRow(Modifier.fillMaxWidth(), horizontalArrangement = Arrangement.spacedBy(8.dp), maxItemsInEachRow = if (largeText) 1 else 3) {
                        RuleMicroButton(
                            label = "Wi-Fi",
                            active = (appMask and 1) == 0,
                            onClick = {
                                sensory?.fire(SensoryEvent.CLOCK_TICK)
                                vm.toggleRule(app, 1, ::startBlock)
                            },
                            modifier = Modifier.weight(1f)
                        )
                        RuleMicroButton(
                            label = if (isEn) "Mobile" else "Мобільна",
                            active = (appMask and 2) == 0,
                            onClick = {
                                sensory?.fire(SensoryEvent.CLOCK_TICK)
                                vm.toggleRule(app, 2, ::startBlock)
                            },
                            modifier = Modifier.weight(1f)
                        )
                        if (NativeStack.available) {
                            RuleMicroButton(
                                label = if (isEn) "Monitor" else "Моніторинг",
                                active = (appMask and 4) != 0,
                                dangerWhenOff = false,
                                onClick = {
                                    sensory?.fire(SensoryEvent.CLOCK_TICK)
                                    vm.toggleRule(app, 4, ::startBlock)
                                },
                                modifier = Modifier.weight(1f)
                            )
                        }
                    }
                    RuleMicroButton(
                        label = if (isEn) "Block when screen off" else "Блокувати при вимкненому екрані",
                        active = (appMask and 8) != 0,
                        dangerWhenOff = false,
                        onClick = {
                            sensory?.fire(SensoryEvent.CLOCK_TICK)
                            vm.toggleRule(app, 8, ::startBlock)
                        },
                        modifier = Modifier.fillMaxWidth()
                    )

                    if (recentDomains.isNotEmpty()) {
                        Text(
                            if (isEn) "Recent domains" else "Останні домени",
                            color = palette.muted,
                            fontFamily = FontFamily.Monospace,
                            fontSize = 11.sp
                        )
                        recentDomains.forEach { d ->
                            Row(
                                Modifier
                                    .fillMaxWidth()
                                    .heightIn(min = 48.dp)
                                    .clickable(role = Role.Button) {
                                        sheetPkg = null
                                        pendingLookupConfirm = d
                                    }
                                    .padding(vertical = 8.dp),
                                verticalAlignment = Alignment.CenterVertically,
                                horizontalArrangement = Arrangement.SpaceBetween
                            ) {
                                Text(d, color = palette.onSurface, fontFamily = FontFamily.Monospace, fontSize = 12.sp, maxLines = 1, overflow = TextOverflow.Ellipsis, modifier = Modifier.weight(1f))
                                Text("↗", color = palette.mint, fontSize = 12.sp, fontWeight = FontWeight.SemiBold)
                            }
                        }
                    }

                    Row(Modifier.fillMaxWidth(), horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                        GlassActionButton(
                            text = if (isEn) "Journal (${appEvents.size})" else "Журнал (${appEvents.size})",
                            accent = false,
                            modifier = Modifier.weight(1f),
                            onClick = {
                                decision = 0; journalApp = app.pkg; direction = null; search = ""
                                sheetPkg = null; journalSubTab = 0; tab = 2
                            }
                        )
                        GlassActionButton(
                            text = if (isEn) "Full Details →" else "Усі деталі →",
                            accent = true,
                            modifier = Modifier.weight(1f),
                            onClick = {
                                sheetPkg = null
                                fullDetailPkg = app.pkg
                            }
                        )
                    }
                }
                }
        }
        BoxWithConstraints(
            Modifier.fillMaxSize().background(palette.background).safeDrawingPadding()
        ) {
            val layout = WindowLayout(maxWidth.value.toInt(), maxHeight.value.toInt(), androidx.compose.ui.platform.LocalDensity.current.fontScale)
            val dual = layout.split && (tab == 1 || (tab == 2 && journalSubTab == 0))
            val sideWidth = (layout.content * 0.42f).toInt().coerceIn(340, 510)
            val stackApps = layout.stackApps(if (dual) layout.content - sideWidth else layout.content)
            val detail = sheetPkg?.let { packageIndex[it] }
            val moreSide = layout.split && tab == 4
            BackHandler(dual && sheetPkg != null && fullDetailPkg == null && !commandBarOpen) { sheetPkg = null }
            LaunchedEffect(tab, journalSubTab, batchMode) {
                if (batchMode || (tab == 2 && journalSubTab != 0)) sheetPkg = null
                if (tab != 2) vm.flowSelection.value = null
            }
            CompositionLocalProvider(LocalLayout provides layout) {
            Row(Modifier.fillMaxSize()) {
                if (layout.rail) BottomNavigation(tab, strings, largeText) { sheetPkg = null; tab = it; dockCompact = false }
                if (moreSide) MoreMenu(vm, isEn)
                Column(Modifier.weight(1f).fillMaxHeight()) {
                // Global active background Monitor bar (visible when navigating away from Tests -> Monitor)
                AnimatedVisibility(
                    visible = monitor.running && !(tab == 3 && vm.testsTab.intValue == 3),
                    enter = fadeIn(androidx.compose.animation.core.tween(if (LocalReducedMotion.current) 0 else 140, easing = SignalEase)),
                    exit = fadeOut(androidx.compose.animation.core.tween(if (LocalReducedMotion.current) 0 else 100, easing = SignalEase))
                ) {
                    Row(
                        Modifier
                            .fillMaxWidth()
                            .padding(horizontal = 16.dp, vertical = 4.dp)
                            .clip(RoundedCornerShape(12.dp))
                            .background(palette.mintDeep)
                            .border(1.dp, palette.mint.copy(alpha = 0.24f), RoundedCornerShape(12.dp))
                            .padding(horizontal = 12.dp, vertical = 8.dp),
                        verticalAlignment = Alignment.CenterVertically,
                        horizontalArrangement = Arrangement.spacedBy(8.dp)
                    ) {
                        Box(Modifier.size(8.dp).clip(CircleShape).background(palette.mint))
                        val sec = (monitor.elapsedMs / 1000).toInt()
                        Text(
                            (if (isEn) "Monitor" else "Моніторинг") +
                                " · %02d:%02d / %02d:00".format(java.util.Locale.US, sec / 60, sec % 60, monitor.durationMin) +
                                if (monitor.withSpeed) " · ≈${monitor.estimatedMiB}M" else "",
                            fontSize = 12.sp,
                            fontWeight = FontWeight.Medium,
                            style = TextStyle(fontFeatureSettings = "tnum"),
                            modifier = Modifier.weight(1f),
                            maxLines = 1,
                            overflow = TextOverflow.Ellipsis
                        )
                        Box(
                            Modifier
                                .heightIn(min = 48.dp)
                                .clip(RoundedCornerShape(8.dp))
                                .clickable(role = Role.Button) { tab = 3; vm.testsTab.intValue = 3 }
                                .padding(horizontal = 8.dp),
                            contentAlignment = Alignment.Center
                        ) {
                            Text(
                                if (isEn) "Open" else "Відкрити",
                                color = palette.mintBright,
                                fontSize = 12.sp,
                                fontWeight = FontWeight.SemiBold
                            )
                        }
                        Box(
                            Modifier
                                .heightIn(min = 48.dp)
                                .clip(RoundedCornerShape(8.dp))
                                .clickable(role = Role.Button) { vm.stopMonitor() }
                                .padding(horizontal = 8.dp),
                            contentAlignment = Alignment.Center
                        ) {
                            Text(
                                if (isEn) "Stop" else "Стоп",
                                color = palette.warn,
                                fontSize = 12.sp,
                                fontWeight = FontWeight.SemiBold
                            )
                        }
                    }
                }

                CollapsingHeader(visible = { !dockCompact && !typing }) {
                    Row(
                        Modifier
                            .fillMaxWidth()
                            .padding(start = 16.dp, end = 8.dp, top = 4.dp, bottom = 4.dp),
                        verticalAlignment = Alignment.CenterVertically,
                        horizontalArrangement = Arrangement.spacedBy(12.dp)
                    ) {
                        val paused = status.snoozeUntilMs > android.os.SystemClock.elapsedRealtime()
                        val protecting = active && !paused && !status.standby && status.error == null && !isolated
                        val shieldTint = when {
                            status.error != null -> MaterialTheme.colorScheme.error
                            isolated || paused -> palette.warn
                            protecting -> palette.mint
                            else -> palette.muted
                        }
                        ShieldVectorIcon(shieldTint, protecting, Modifier.size(24.dp))
                        Column(Modifier.weight(1f)) {
                            Text("NetScope", fontSize = 20.sp, lineHeight = 24.sp, fontWeight = FontWeight.Medium)
                            val stateLabel = when {
                                status.error != null -> if (isEn) "Error" else "Помилка"
                                paused -> if (isEn) "Paused" else "На паузі"
                                isolated -> if (isEn) "Isolated" else "Ізоляція"
                                !active -> if (isEn) "Off" else "Вимкнено"
                                status.standby -> if (isEn) "Standby" else "Очікування правил"
                                else -> if (isEn) "Active" else "Активний"
                            }
                            if ((tab != 0 && tab != 5) || status.error != null || isolated || paused || status.standby) {
                                Text((if (isEn) "Firewall · " else "Фаєрвол · ") + stateLabel, fontSize = 12.sp, color = shieldTint)
                            }
                        }
                        if (loading) CircularProgressIndicator(Modifier.size(16.dp), color = palette.mint, strokeWidth = 2.dp)

                        if (analyzing) IconButton(onClick = { showAlerts = true }) {
                            BadgedBox(badge = { if (unreadAlerts > 0) Badge { Text(unreadAlerts.toString()) } }) {
                                Icon(Icons.Outlined.Notifications, if (isEn) "Alerts" else "Сповіщення", tint = palette.muted)
                            }
                        }
                        IconButton(onClick = { commandBarOpen = true }) {
                            Icon(Icons.Default.MoreVert, if (isEn) "Quick actions" else "Швидкі дії", tint = palette.muted)
                        }
                    }
                }

                val live = remember { ViewModelProvider(this@MainActivity)[uk.org.netscope.live.LiveMonitorEngine::class.java] }
                if (tab != 5 && live.stoppedFirewall && !active) {
                    TextButton(onClick = { confirm = true }) {
                        Text(if (isEn) "Firewall off after Live · Enable" else "Після Live фаєрвол вимкнено · Увімкнути", color = palette.warn)
                    }
                }
                if (manualRefreshing && !settings.reduceMotion) {
                    Box(Modifier.padding(horizontal = 16.dp, vertical = 2.dp)) { ShimmerRefreshStrip() }
                }

                key(tab, if (tab == 4) vm.moreTab.intValue else if (tab == 2) journalSubTab else -1) {
                    val listState = rememberLazyListState()
                    LaunchedEffect(listState, settings.reduceMotion) {
                        var prevIdx = 0
                        var prevOff = 0
                        snapshotFlow { listState.firstVisibleItemIndex to listState.firstVisibleItemScrollOffset }
                            .collect { (idx, off) ->
                                if (settings.reduceMotion || idx == 0 && off < 24) {
                                    dockCompact = false
                                } else if (idx > prevIdx || (idx == prevIdx && off > prevOff + 18)) {
                                    dockCompact = true
                                } else if (idx < prevIdx || (idx == prevIdx && off < prevOff - 18)) {
                                    dockCompact = false
                                }
                                prevIdx = idx
                                prevOff = off
                            }
                    }

                    if (tab == 5) {
                        uk.org.netscope.live.LiveTab(live, strings, settings.apiBaseUrl, status.active,
                            monitor.running, listState, Modifier.weight(1f).fillMaxWidth(),
                            disable = { startService(Intent(this@MainActivity, Firewall::class.java).setAction(Firewall.STOP)) },
                            restore = { confirm = true })
                    } else PullToRefreshBox(
                        isRefreshing = manualRefreshing,
                        onRefresh = {
                            sensory?.fire(SensoryEvent.GESTURE_THRESHOLD)
                            manualRefreshing = true
                            vm.refresh()
                            scope.launch { vm.loading.first { !it }; manualRefreshing = false }
                        },
                        modifier = Modifier.weight(1f).fillMaxWidth()
                    ) {
                        LazyColumn(
                            state = listState,
                            modifier = Modifier
                                .align(Alignment.TopCenter)
                                .widthIn(max = if (tab == 0 && layout.dashboard) 1240.dp else if (tab == 4) 680.dp else 820.dp)
                                .fillMaxSize(),
                            contentPadding = PaddingValues(start = 16.dp, end = 16.dp, top = 4.dp, bottom = 20.dp),
                            verticalArrangement = Arrangement.spacedBy(12.dp)
                        ) {
                            when (tab) {
                                0 -> {
                                    // Firewall status, presets and traffic summary
                                    item {
                                        AdaptivePair(layout.dashboard, first = {
                                        HoldToPowerShieldCard(
                                            active = active,
                                            standby = status.standby,
                                            snoozeUntilMs = status.snoozeUntilMs,
                                            lockdownActive = isolated,
                                            pickApps = saved.isEmpty() && !settings.protectWholeDevice,
                                            eyebrow = when {
                                                isolated -> if (isEn) "Local VPN" else "Локальний VPN"
                                                status.snoozeUntilMs > android.os.SystemClock.elapsedRealtime() -> if (isEn) "Traffic allowed" else "Трафік дозволено"
                                                active && status.standby -> networkLabel
                                                active -> "VPN • $networkLabel"
                                                else -> if (isEn) "Local VPN" else "Локальний VPN"
                                            },
                                            title = when {
                                                isolated -> if (isEn) "Network isolation" else "Ізоляція мережі"
                                                status.snoozeUntilMs > android.os.SystemClock.elapsedRealtime() -> if (isEn) "Protection paused" else "Захист призупинено"
                                                active && status.standby -> strings.getString(R.string.firewall_standby)
                                                active -> strings.getString(R.string.firewall_active)
                                                else -> strings.getString(R.string.firewall_off)
                                            },
                                            subtitle = status.error ?: when {
                                                active && status.standby -> if (isEn) "No active blocks on ${networkLabel} — direct traffic." else "На ${networkLabel} активних заборон немає — мережа вільна."
                                                active && status.wholeDevice -> if (isEn) "Whole device • Blocked: ${status.blocked.size}" else "Весь пристрій • Заблоковано: ${status.blocked.size}"
                                                active -> if (isEn) "Blocked: ${status.blocked.size} • Monitored: ${status.monitored.size}" else "Заблоковано: ${status.blocked.size} • Моніторинг: ${status.monitored.size}"
                                                saved.isEmpty() && settings.protectWholeDevice -> if (isEn) "Whole-device protection" else "Захист усього пристрою"
                                                saved.isEmpty() -> ""
                                                else -> if (isEn) "Saved rules: ${saved.size}" else "Збережено правил: ${saved.size}"
                                            },
                                            isEn = isEn,
                                            onStartOrPick = {
                                                if (vm.savedRules.value.isNotEmpty() || settings.protectWholeDevice) confirm = true
                                                else { appCat = 0; query = ""; tab = 1 }
                                            },
                                            onStop = {
                                                startService(Intent(this@MainActivity, Firewall::class.java).setAction(Firewall.STOP))
                                            },
                                            onSnooze = { mins -> snoozeBlock(mins) },
                                            onResumeFromSnooze = { resumeBlock() }
                                        )
                                        if (analyzing && unreadAlerts > 0) AlertSummary(isEn) { showAlerts = true }
                                        if (!settings.lockdownActive) {
                                            Text(if (isEn) "Protection profiles" else "Профілі захисту",
                                                Modifier.padding(top = 4.dp).semantics { heading() }, fontSize = 16.sp, fontWeight = FontWeight.Medium)
                                            QuickPresetsRow(
                                                activePreset = settings.activePreset,
                                                isEn = isEn,
                                                onSelectPreset = { preset ->
                                                    if (!loading && data.apps.isNotEmpty()) {
                                                        if (preset == "normal" && !vm.hasProfileBackup()) return@QuickPresetsRow
                                                        askPreset = preset
                                                    }
                                                }
                                        )
                                        }
                                        if (layout.rail) {
                                            OutlinedButton(onClick = { isolation(!settings.lockdownActive) }, modifier = Modifier.fillMaxWidth()) {
                                                Icon(Icons.Default.Lock, null, tint = palette.warn)
                                                Spacer(Modifier.width(8.dp))
                                                Text(if (settings.lockdownActive) (if (isEn) "End isolation" else "Зняти ізоляцію")
                                                    else if (isEn) "Network isolation" else "Ізоляція мережі")
                                            }
                                        } else {
                                        SlideToLockdownBar(
                                            lockdownActive = settings.lockdownActive,
                                            isEn = isEn,
                                            onToggleLockdown = { enable ->
                                                isolation(enable)
                                            }
                                        )
                                        }
                                        }, second = {
                                        if (data.totals != null) {
                                            CompactFilterBar(
                                                period = period,
                                                transport = transport,
                                                isEn = isEn,
                                                onPeriod = { vm.setPeriod(it); sheetPkg = null },
                                                onTransport = { vm.setTransport(it) }
                                            )
                                        }
                                        TrafficSummary(
                                            sum = data.sum,
                                            transport = transport,
                                            blockedCount = status.dropped,
                                            rulesCount = saved.size,
                                            totalApps = data.apps.size,
                                            isEn = isEn,
                                            onRulesClick = { appCat = 1; query = ""; tab = 1 },
                                            onBlockedClick = {
                                                decision = 2; journalApp = null; direction = null; search = ""
                                                journalSubTab = 0; tab = 2
                                            },
                                            onGrantUsageClick = if (data.sum == null && !loading) ({ disclosure = true }) else null
                                        )
                                        })
                                        }

                                    item {
                                        var expanded by rememberSaveable { mutableStateOf(active) }
                                        val samples by vm.liveSpeeds.collectAsStateWithLifecycle()
                                        Column(verticalArrangement = Arrangement.spacedBy(4.dp)) {
                                            Row(Modifier.fillMaxWidth().clip(RoundedCornerShape(12.dp))
                                                .semantics { stateDescription = if (expanded) {
                                                    if (isEn) "Expanded" else "Розгорнуто"
                                                } else if (isEn) "Collapsed" else "Згорнуто" }
                                                .clickable(role = Role.Button) { expanded = !expanded }
                                                .heightIn(min = 48.dp).padding(vertical = 8.dp),
                                                verticalAlignment = Alignment.CenterVertically) {
                                                Column(Modifier.weight(1f), verticalArrangement = Arrangement.spacedBy(8.dp)) {
                                                    Text(if (isEn) "Device speed" else "Швидкість пристрою",
                                                        fontSize = 16.sp, fontWeight = FontWeight.Medium)
                                                    if (!expanded) samples.lastOrNull()?.let {
                                                        TransferReadings(it.rxBps, it.txBps, isEn, perSecond = true)
                                                    }
                                                }
                                                Icon(if (expanded) Icons.Default.KeyboardArrowUp else Icons.Default.KeyboardArrowDown,
                                                    null, tint = palette.secondary, modifier = Modifier.size(20.dp))
                                            }
                                            if (expanded) LiveOscilloscopeCard(samples = samples, isEn = isEn)
                                        }
                                    }

                                    // Traffic and destinations
                                    val showTraffic = (active && !status.standby) || events.isNotEmpty() ||
                                        (historySummary?.totalFlows ?: 0L) > 0 || Firewall.volumes(System.currentTimeMillis()).values.any { slots -> slots.any { it > 0 } }
                                    if (data.totals != null || showTraffic) item {
                                        AdaptivePair(layout.dashboard && data.totals != null && showTraffic, first = {
                                            if (data.totals != null) RankedApps(data, transport, isEn) { sheetPkg = it.pkg }
                                        }, second = {
                                            if (showTraffic) DestinationCard(events, transport, period, historySummary, firewallActive = active && !status.standby, isEn = isEn) { key, geo ->
                                        direction = key
                                        byCountry = geo
                                        decision = 1
                                        journalApp = null
                                        search = ""
                                        journalSubTab = 0
                                        tab = 2
                                    }
                                        })
                                    }

                                    // 10. Recent Events Preview
                                    if (events.isNotEmpty()) {
                                        item {
                                            GlassCard(radius = 16.dp, padding = 16.dp) {
                                                Row(Modifier.fillMaxWidth(), horizontalArrangement = Arrangement.SpaceBetween, verticalAlignment = Alignment.CenterVertically) {
                                                    Text(if (isEn) "Recent events" else "Останні події", Modifier.semantics { heading() }, color = palette.onSurface, fontSize = 16.sp, fontWeight = FontWeight.Medium)
                                                    Box(
                                                        Modifier
                                                            .heightIn(min = 48.dp)
                                                            .clip(RoundedCornerShape(8.dp))
                                                            .clickable(role = Role.Button) {
                                                                journalApp = null; direction = null; decision = 0; search = ""; journalSubTab = 0; tab = 2
                                                            }
                                                            .padding(horizontal = 8.dp),
                                                        contentAlignment = Alignment.Center
                                                    ) {
                                                        Text(
                                                            if (isEn) "All →" else "Усі →",
                                                            color = palette.mint,
                                                            fontSize = 12.sp,
                                                            fontWeight = FontWeight.SemiBold
                                                        )
                                                    }
                                                }
                                                for (ev in events.take(3)) {
                                                    Row(
                                                        Modifier.fillMaxWidth().heightIn(min = 48.dp).clickable { sheetPkg = ev.pkg }.padding(vertical = 8.dp),
                                                        verticalAlignment = Alignment.CenterVertically,
                                                        horizontalArrangement = Arrangement.spacedBy(8.dp)
                                                    ) {
                                                        Text(
                                                            packageIndex[ev.pkg]?.name ?: ev.pkg,
                                                            fontWeight = FontWeight.SemiBold,
                                                            fontSize = 13.sp,
                                                            maxLines = 1,
                                                            overflow = TextOverflow.Ellipsis,
                                                            modifier = Modifier.weight(0.45f)
                                                        )
                                                        Text(
                                                            ev.domain ?: ev.address,
                                                            color = palette.muted,
                                                            fontFamily = FontFamily.Monospace,
                                                            fontSize = 11.sp,
                                                            maxLines = 1,
                                                            overflow = TextOverflow.Ellipsis,
                                                            modifier = Modifier.weight(0.55f)
                                                        )
                                                        Box(
                                                            Modifier
                                                                .clip(RoundedCornerShape(6.dp))
                                                                .background(if (ev.allowed) palette.mintDeep else palette.warnBg)
                                                                .padding(horizontal = 8.dp, vertical = 2.dp)
                                                        ) {
                                                            Text(
                                                                if (ev.allowed) "OK" else "DROP",
                                                                color = if (ev.allowed) palette.mintBright else palette.warn,
                                                                fontSize = 11.sp,
                                                                fontFamily = FontFamily.Monospace,
                                                                fontWeight = FontWeight.SemiBold
                                                            )
                                                        }
                                                    }
                                                }
                                            }
                                        }
                                    }
                                }

                                1 -> {
                                    // APPS TAB: Firewall-off banner + Full-width Smart Categories + Search + Multi-Select + Swipe-to-Block
                                    if (saved.isNotEmpty() && (!active || status.standby)) {
                                        item {
                                            Row(
                                                Modifier
                                                    .fillMaxWidth()
                                                    .clip(RoundedCornerShape(12.dp))
                                                    .background(palette.warnBg)
                                                    .border(1.dp, palette.warn.copy(alpha = 0.45f), RoundedCornerShape(12.dp))
                                                    .padding(horizontal = 12.dp, vertical = 12.dp),
                                                verticalAlignment = Alignment.CenterVertically,
                                                horizontalArrangement = Arrangement.spacedBy(12.dp)
                                            ) {
                                                Column(Modifier.weight(1f)) {
                                                    Text(
                                                        if (status.standby) (if (isEn) "Rules inactive" else "Правила не діють") else if (isEn) "Firewall is off" else "Фаєрвол вимкнено",
                                                        color = palette.warn,
                                                        fontWeight = FontWeight.SemiBold,
                                                        fontSize = 13.sp
                                                    )
                                                    Text(
                                                        if (isEn) "Saved rules (${saved.size}) are not active yet."
                                                        else "Збережені правила (${saved.size}) ще не діють.",
                                                        color = palette.muted,
                                                        fontSize = 12.sp
                                                    )
                                                }
                                                if (!active) GlassActionButton(
                                                    text = if (isEn) "Enable" else "Увімкнути",
                                                    onClick = { confirm = true }
                                                ) else if (status.snoozeUntilMs > 0) GlassActionButton(
                                                    text = if (isEn) "Resume" else "Відновити", onClick = ::resumeBlock
                                                )
                                            }
                                        }
                                    }

                                    item {
                                        val catLabels = visibleFolders.map { folder ->
                                            "${folder.title(isEn)} (${folderCounts[folder] ?: 0})"
                                        }
                                        val safeCatIdx = visibleFolders.indexOf(activeFolder).coerceAtLeast(0)
                                        ScrollableChoices(catLabels, safeCatIdx) {
                                            sensory?.fire(SensoryEvent.CLOCK_TICK)
                                            appCat = it
                                        }
                                        AppSorting(sort, isEn) { sort = it }
                                        Spacer(Modifier.height(8.dp))
                                        Row(
                                            Modifier.fillMaxWidth(),
                                            verticalAlignment = Alignment.CenterVertically,
                                            horizontalArrangement = Arrangement.spacedBy(8.dp)
                                        ) {
                                            OutlinedTextField(
                                                query, { query = it }, singleLine = true, modifier = Modifier.weight(1f),
                                                placeholder = { Text(if (isEn) "App name or package" else "Назва або пакет", color = palette.muted, fontSize = 13.sp) },
                                                trailingIcon = if (query.isNotEmpty()) {
                                                    { IconButton(onClick = { query = "" }) { Icon(Icons.Default.Close, if (isEn) "Clear" else "Очистити", tint = palette.muted) } }
                                                } else null,
                                                shape = RoundedCornerShape(12.dp),
                                                colors = networkFieldColors()
                                            )
                                            // Multi-select batch toggle
                                            Box(
                                                Modifier
                                                    .clip(RoundedCornerShape(12.dp))
                                                    .heightIn(min = 56.dp)
                                                    .background(if (batchMode) palette.mintDeep else Color.Transparent)
                                                    .border(1.dp, if (batchMode) palette.mint else palette.onSurface.copy(alpha = 0.16f), RoundedCornerShape(12.dp))
                                                    .clickable {
                                                        sensory?.fire(SensoryEvent.CLOCK_TICK)
                                                        batchMode = !batchMode
                                                        if (!batchMode) batchSelected = emptySet()
                                                    }
                                                    .padding(horizontal = 12.dp, vertical = 16.dp),
                                                contentAlignment = Alignment.Center
                                            ) {
                                                Text(
                                                    if (batchMode) "✓ ${batchSelected.size}" else if (isEn) "Select" else "Вибрати",
                                                    color = if (batchMode) palette.mintBright else palette.secondary,
                                                    fontSize = 13.sp,
                                                    fontWeight = FontWeight.Medium
                                                )
                                            }
                                        }
                                        Row {
                                            if (batchMode) {
                                                val allSelected = matches.isNotEmpty() && matches.all { it.pkg in batchSelected }
                                                Box(
                                                    Modifier
                                                        .clip(RoundedCornerShape(10.dp))
                                                        .background(if (allSelected) palette.mintDeep else Color.Transparent)
                                                        .border(1.dp, palette.mint.copy(alpha = 0.55f), RoundedCornerShape(10.dp))
                                                        .clickable {
                                                            sensory?.fire(SensoryEvent.CLOCK_TICK)
                                                            batchSelected = if (allSelected) emptySet() else matches.map { it.pkg }.toSet()
                                                        }
                                                        .padding(horizontal = 12.dp, vertical = 8.dp)
                                                ) {
                                                    Text(
                                                        if (allSelected) (if (isEn) "Deselect all" else "Зняти все") else (if (isEn) "Select all (${matches.size})" else "Вибрати всі (${matches.size})"),
                                                        color = palette.mintBright,
                                                        fontFamily = FontFamily.Monospace,
                                                        fontSize = 12.sp,
                                                        fontWeight = FontWeight.SemiBold
                                                    )
                                                }
                                            }
                                        }
                                        if (!batchMode && !stackApps) Row(
                                            Modifier.fillMaxWidth().padding(top = 8.dp, end = 4.dp),
                                            verticalAlignment = Alignment.CenterVertically
                                        ) {
                                            Text(if (isEn) "Swipe to block" else "Змахніть, щоб заблокувати", Modifier.weight(1f), color = palette.secondary, fontSize = 12.sp)
                                            val labels = if (isEn) listOf("Wi-Fi", "Cell", "Monitor") else listOf("Wi-Fi", "Моб.", "Моніт.")
                                            Row(horizontalArrangement = Arrangement.spacedBy(4.dp)) {
                                                labels.take(if (NativeStack.available) 3 else 2).forEach {
                                                    Text(it, Modifier.width(48.dp), maxLines = 1, overflow = TextOverflow.Ellipsis, color = palette.muted, fontSize = 11.sp,
                                                        textAlign = androidx.compose.ui.text.style.TextAlign.Center)
                                                }
                                            }
                                        }
                                    }

                                    items(matches, key = { it.pkg }) { app ->
                                        val icon by produceState<ImageBitmap?>(initialValue = null, app.pkg) {
                                            value = vm.loadIcon(app.pkg)
                                        }
                                        val sharedCount = groups[app.uid] ?: 1
                                        val mask = saved[app.pkg]?.takeIf { it.uid == app.uid }?.mask ?: 0
                                        val isPicked = app.pkg in batchSelected

                                        val threshold = with(androidx.compose.ui.platform.LocalDensity.current) { 80.dp.toPx() }
                                        var dragOffset by remember(app.pkg) { mutableFloatStateOf(0f) }
                                        var crossed by remember(app.pkg) { mutableStateOf(false) }

                                        Column(Modifier.fillMaxWidth()) {
                                            Box(Modifier.fillMaxWidth().clip(RoundedCornerShape(10.dp))) {
                                                // Red swipe-to-block reveal layer
                                                if (dragOffset < -6f) {
                                                    Box(
                                                        Modifier
                                                            .matchParentSize()
                                                            .background(palette.warn.copy(alpha = (if (crossed) 0.28f else 0.14f)))
                                                            .padding(end = 16.dp),
                                                        contentAlignment = Alignment.CenterEnd
                                                    ) {
                                                        Text(
                                                            if (isEn) "Block all" else "Заблокувати",
                                                            color = palette.warn,
                                                            fontFamily = FontFamily.Monospace,
                                                            fontSize = 11.sp,
                                                            fontWeight = FontWeight.SemiBold
                                                        )
                                                    }
                                                }
                                                val appRow = Modifier
                                                        .fillMaxWidth()
                                                        .offset { IntOffset(dragOffset.roundToInt(), 0) }
                                                        .background(if (isPicked) palette.mintDeep else Color.Transparent)
                                                        .semantics {
                                                            if (!batchMode) {
                                                                customActions = listOf(
                                                                    CustomAccessibilityAction(if (isEn) "Block both networks" else "Заблокувати обидві мережі") {
                                                                        confirmChange((if (isEn) "Block both networks for " else "Заблокувати обидві мережі для ") + app.name + "?") {
                                                                            changeRules(listOf(app), 3, 0)
                                                                        }
                                                                        true
                                                                    },
                                                                    CustomAccessibilityAction(if (isEn) "Select multiple apps" else "Вибрати кілька програм") {
                                                                        batchMode = true
                                                                        batchSelected = setOf(app.pkg)
                                                                        true
                                                                    }
                                                                )
                                                            }
                                                        }
                                                        .pointerInput(app.pkg, batchMode, mask) {
                                                            if (!batchMode) {
                                                                detectHorizontalDragGestures(
                                                                    onDragEnd = {
                                                                        if (crossed) {
                                                                            confirmChange((if (isEn) "Block both networks for " else "Заблокувати обидві мережі для ") + app.name + "?") {
                                                                                changeRules(listOf(app), 3, 0)
                                                                            }
                                                                        }
                                                                        dragOffset = 0f
                                                                        crossed = false
                                                                    },
                                                                    onDragCancel = { dragOffset = 0f; crossed = false },
                                                                    onHorizontalDrag = { change, amt ->
                                                                        val next = (dragOffset + amt).coerceIn(-threshold * 1.4f, 0f)
                                                                        if (next < -4f) change.consume()
                                                                        dragOffset = next
                                                                        val nowCrossed = dragOffset <= -threshold
                                                                        if (nowCrossed && !crossed) {
                                                                            sensory?.fire(SensoryEvent.GESTURE_THRESHOLD)
                                                                        }
                                                                        crossed = nowCrossed
                                                                    }
                                                                )
                                                            }
                                                        }
                                                        .combinedClickable(
                                                            onClick = {
                                                                if (batchMode) {
                                                                    val next = if (isPicked) batchSelected - app.pkg else batchSelected + app.pkg
                                                                    batchSelected = next
                                                                    sensory?.fire(SensoryEvent.SCALE_TICK, pitchStep = next.size)
                                                                } else {
                                                                    sensory?.fire(SensoryEvent.CLOCK_TICK)
                                                                    sheetPkg = app.pkg
                                                                }
                                                            },
                                                            onLongClick = {
                                                                if (!batchMode) {
                                                                    batchMode = true
                                                                    batchSelected = setOf(app.pkg)
                                                                    sensory?.fire(SensoryEvent.SCALE_TICK, pitchStep = 1)
                                                                }
                                                            }
                                                        )
                                                        .padding(horizontal = 4.dp, vertical = 8.dp)
                                                val appInfo: @Composable RowScope.() -> Unit = {
                                                    if (batchMode) {
                                                        Box(
                                                            Modifier
                                                                .padding(end = 8.dp)
                                                                .size(18.dp)
                                                                .clip(CircleShape)
                                                                .background(if (isPicked) palette.mint else Color.Transparent)
                                                                .border(1.2.dp, if (isPicked) palette.mint else palette.muted, CircleShape),
                                                            contentAlignment = Alignment.Center
                                                        ) {
                                                            if (isPicked) Icon(Icons.Default.Check, null, tint = Color.Black, modifier = Modifier.size(12.dp))
                                                        }
                                                    }
                                                    if (icon != null) Image(icon!!, null, Modifier.size(28.dp).clip(RoundedCornerShape(8.dp)))
                                                    else Box(Modifier.size(28.dp).clip(RoundedCornerShape(8.dp)).background(palette.pillBg))
                                                    Column(Modifier.weight(1f).padding(horizontal = 12.dp)) {
                                                        Text(app.name, maxLines = if (stackApps) 3 else 2, overflow = TextOverflow.Ellipsis, fontWeight = FontWeight.Medium, fontSize = 14.sp)
                                                        BehaviorBadge(app.pkg, data.installs[app.pkg], isEn)
                                                        val sub = buildString {
                                                            append(data.totals?.let { bytes(transport.usage(it[app.uid] ?: Traffic()).total, isEn) } ?: AppClassifier.classify(app).title(isEn))
                                                            if (mask and 8 != 0) append(if (isEn) " • Screen-off" else " • Екран вимк.")
                                                            if (sharedCount > 1) append(" • UID×$sharedCount")
                                                            if (app.isSystem) append(if (isEn) " • Sys" else " • Сис.")
                                                        }
                                                        Text(sub, color = palette.muted, fontSize = 12.sp, maxLines = 1, overflow = TextOverflow.Ellipsis)
                                                    }
                                                }
                                                val buttons: @Composable () -> Unit = { if (!batchMode) {
                                                    Row(horizontalArrangement = Arrangement.spacedBy(4.dp)) {
                                                        RuleMicroButton(
                                                            label = "Wi-Fi", symbol = 1,
                                                            active = (mask and 1) == 0,
                                                            onClick = {
                                                                sensory?.fire(if ((mask and 1) == 0) SensoryEvent.REJECT else SensoryEvent.CLOCK_TICK)
                                                                vm.toggleRule(app, 1, ::startBlock)
                                                            },
                                                            modifier = Modifier.semantics { contentDescription = "${app.name} Wi-Fi" }
                                                        )
                                                        RuleMicroButton(
                                                            label = if (isEn) "Cell" else "Моб.", symbol = 2,
                                                            active = (mask and 2) == 0,
                                                            onClick = {
                                                                sensory?.fire(if ((mask and 2) == 0) SensoryEvent.REJECT else SensoryEvent.CLOCK_TICK)
                                                                vm.toggleRule(app, 2, ::startBlock)
                                                            },
                                                            modifier = Modifier.semantics { contentDescription = app.name + if (isEn) " Mobile data" else " Мобільна мережа" }
                                                        )
                                                        if (NativeStack.available) {
                                                            RuleMicroButton(
                                                                label = if (isEn) "Monitor" else "Моніторинг", symbol = 3,
                                                                active = (mask and 4) != 0,
                                                                dangerWhenOff = false,
                                                                onClick = {
                                                                    sensory?.fire(SensoryEvent.CLOCK_TICK)
                                                                    vm.toggleRule(app, 4, ::startBlock)
                                                                },
                                                                modifier = Modifier.semantics { contentDescription = app.name + if (isEn) " Monitoring" else " Моніторинг" }
                                                            )
                                                        }
                                                    }
                                                } }
                                                if (stackApps) {
                                                    Column(appRow, verticalArrangement = Arrangement.spacedBy(8.dp)) {
                                                        Row(Modifier.fillMaxWidth(), verticalAlignment = Alignment.CenterVertically, content = appInfo)
                                                        if (!batchMode) buttons()
                                                    }
                                                } else {
                                                    Row(appRow, verticalAlignment = Alignment.CenterVertically) {
                                                        appInfo()
                                                        buttons()
                                                    }
                                                }
                                            }
                                            HorizontalDivider(color = palette.panelBorder, thickness = 1.dp)
                                        }
                                    }
                                    if (!loading && matches.isEmpty()) item { Text(if (isEn) "No apps found" else "Не знайдено програм", color = palette.muted) }
                                }

                                2 -> {
                                    // JOURNAL + ADAPTIVE SPIKES TAB (Unified Tab 2)
                                    item {
                                        val spikesTitle = if (unreadAlerts > 0) {
                                            if (isEn) "Spikes ($unreadAlerts)" else "Сплески ($unreadAlerts)"
                                        } else {
                                            if (isEn) "Spikes" else "Сплески"
                                                                                    }
                                        Choices(
                                            if (isEn) listOf("Flows", spikesTitle, "Rules")
                                            else listOf("Потоки", spikesTitle, "Правила"),
                                            journalSubTab
                                        ) {
                                            sensory?.fire(SensoryEvent.CLOCK_TICK)
                                            journalSubTab = it
                                        }
                                    }

                                    if (journalSubTab == 2) {
                                        item { NetworkRulesView(isEn, data) }
                                    } else if (journalSubTab == 1) {
                                        item {
                                            AnalyticsTab(data, isEn, scrollable = false) { showAlerts = true }
                                        }
                                    } else {
                                        val sourceEvents = if (journalFrozen) frozenSnapshot else events
                                        val bufferedCount = if (journalFrozen) events.count { e -> frozenSnapshot.none { it.flowId == e.flowId } } else 0
                                        val filteredEvents = sourceEvents.filter {
                                            (decision == 0 || (decision == 1) == it.allowed) &&
                                                (journalApp == null || it.pkg == journalApp) &&
                                                (direction == null || (transport.accepts(it.link) &&
                                                    direction == (if (byCountry) it.country else it.domain))) &&
                                                (it.address.contains(search) || it.pkg.contains(search, true) ||
                                                    it.domain?.contains(search, true) == true ||
                                                    it.country?.let { code -> code.equals(search, true) || countryName(code, isEn).contains(search, true) } == true ||
                                                    packageIndex[it.pkg]?.name?.contains(search, true) == true)
                                        }
                                        val groupedEvents = if (!groupDuplicates) filteredEvents.map { it to 1 }
                                        else filteredEvents
                                            .groupBy { "${it.pkg}|${it.domain ?: it.address}|${it.allowed}" }
                                            .values
                                            .map { list -> list.first() to list.size }

                                        item {
                                            val totalEv = sourceEvents.size.coerceAtLeast(1)
                                            val tcpPct = sourceEvents.count { it.protocol == 6 } * 100 / totalEv
                                            val udpPct = sourceEvents.count { it.protocol == 17 } * 100 / totalEv
                                            GlassCard(radius = 16.dp, padding = 12.dp) {
                                                FlowRow(Modifier.fillMaxWidth(), horizontalArrangement = Arrangement.SpaceBetween, itemVerticalAlignment = Alignment.CenterVertically) {
                                                    FlowRow(horizontalArrangement = Arrangement.spacedBy(12.dp)) {
                                                        Text(if (sourceEvents.isEmpty()) "TCP —" else "TCP $tcpPct%", color = palette.onSurface, fontFamily = FontFamily.Monospace, fontSize = 12.sp, fontWeight = FontWeight.SemiBold)
                                                        Text(if (sourceEvents.isEmpty()) "UDP —" else "UDP $udpPct%", color = palette.secondary, fontFamily = FontFamily.Monospace, fontSize = 12.sp, fontWeight = FontWeight.SemiBold)
                                                    }
                                                    Text(
                                                        if (settings.diskHistoryEnabled) (if (isEn) "History · " else "Історія · ") + settings.detailRetentionDays + (if (isEn) " days" else " дн.")
                                                        else if (isEn) "Current session" else "Поточна сесія",
                                                        color = palette.muted,
                                                        fontFamily = FontFamily.Monospace,
                                                        fontSize = 11.sp
                                                    )
                                                }
                                                FlowRow(Modifier.fillMaxWidth(),
                                                    horizontalArrangement = Arrangement.spacedBy(8.dp),
                                                    verticalArrangement = Arrangement.spacedBy(8.dp)) {
                                                    val pauseLabel = if (journalFrozen) {
                                                        (if (isEn) "Resume" else "Відновити") + if (bufferedCount > 0) " +$bufferedCount" else ""
                                                    } else if (isEn) "Pause" else "Пауза"
                                                    JournalControl(pauseLabel, journalFrozen) {
                                                        sensory?.fire(SensoryEvent.CLOCK_TICK)
                                                        if (!journalFrozen) frozenSnapshot = events
                                                        journalFrozen = !journalFrozen
                                                    }
                                                    JournalControl(if (isEn) "Group" else "Групувати", groupDuplicates) {
                                                        sensory?.fire(SensoryEvent.CLOCK_TICK)
                                                        groupDuplicates = !groupDuplicates
                                                    }
                                                    JournalControl(if (isEn) "Block signal" else "Сигнал блоку", geigerEnabled) {
                                                        geigerEnabled = !geigerEnabled
                                                        sensory?.fire(if (geigerEnabled) SensoryEvent.GEIGER else SensoryEvent.CLOCK_TICK)
                                                    }
                                                }
                                            }

                                            }
                                            val filters: @Composable () -> Unit = {
                                                Column(Modifier.fillMaxWidth().background(palette.background)) {
                                                    Choices(if (isEn) listOf("All", "Allowed", "Blocked") else listOf("Усі", "Дозвіл", "Заборона"), decision) {
                                                        sensory?.fire(SensoryEvent.CLOCK_TICK)
                                                        decision = it
                                                    }
                                                    direction?.let { value ->
                                                        TextButton(onClick = { direction = null }) {
                                                            Text("×  ${if (byCountry) countryName(value, isEn) else value} • ${transport.title(isEn)}")
                                                        }
                                                    }
                                                    journalApp?.let { pkg ->
                                                        TextButton(onClick = { journalApp = null }) { Text("×  ${packageIndex[pkg]?.name ?: pkg}") }
                                                    }
                                                    Spacer(Modifier.height(8.dp))
                                                    OutlinedTextField(
                                                        search, { search = it }, singleLine = true, modifier = Modifier.fillMaxWidth(),
                                                        placeholder = { Text(if (isEn) "App, IP, domain or country" else "Програма, IP, домен або країна", color = palette.muted, fontSize = 13.sp) },
                                                        trailingIcon = if (search.isNotEmpty()) {
                                                            { IconButton(onClick = { search = "" }) { Icon(Icons.Default.Close, if (isEn) "Clear" else "Очистити", tint = palette.muted) } }
                                                        } else null,
                                                        shape = RoundedCornerShape(12.dp),
                                                        colors = networkFieldColors()
                                                    )
                                                }
                                            }
                                            if (layout.height >= 520 && layout.font <= 1.5f) {
                                                stickyHeader { filters() }
                                            } else item { filters() }
                                            item {
                                            Row(Modifier.fillMaxWidth(), horizontalArrangement = Arrangement.SpaceBetween, verticalAlignment = Alignment.CenterVertically) {
                                                if (domainRules.totalCount > 0) {
                                                    Text(
                                                        if (isEn) "Domain/Country blocks: ${domainRules.totalCount}" else "Блоки доменів/країн: ${domainRules.totalCount}",
                                                        color = palette.mint,
                                                        fontFamily = FontFamily.Monospace,
                                                        fontSize = 12.sp,
                                                        modifier = Modifier.clickable { journalSubTab = 2 }
                                                    )
                                                } else Spacer(Modifier.width(1.dp))
                                                if (events.isNotEmpty() || (historySummary?.totalFlows ?: 0) > 0) {
                                                    Box {
                                                        var open by remember { mutableStateOf(false) }
                                                        IconButton(onClick = { open = true }) { Icon(Icons.Default.MoreVert, if (isEn) "History" else "Історія") }
                                                        DropdownMenu(expanded = open, onDismissRequest = { open = false }) {
                                                            DropdownMenuItem(text = { Text(if (isEn) "Clear all history" else "Очистити всю історію", color = palette.warn) },
                                                                onClick = { open = false; clearHistory() })
                                                        }
                                                    }
                                                }
                                            }
                                            if (groupedEvents.isEmpty()) {
                                                if (sourceEvents.isEmpty() && !journalFrozen && (saved.isEmpty() || status.standby))
                                                    Text(if (isEn) "Choose which apps to monitor to see their connections" else "Увімкніть моніторинг для програм, щоб бачити їхні з’єднання", color = palette.secondary)
                                                when {
                                                    search.isNotEmpty() || decision != 0 || journalApp != null || direction != null ->
                                                        TextButton(onClick = { decision = 0; search = ""; journalApp = null; direction = null }) {
                                                            Text(if (isEn) "No matches · Reset filters" else "Нічого не знайдено · Скинути фільтри")
                                                        }
                                                    journalFrozen -> TextButton(onClick = { journalFrozen = false }) { Text(if (isEn) "Resume updates" else "Відновити оновлення") }
                                                    status.snoozeUntilMs > android.os.SystemClock.elapsedRealtime() ->
                                                        Button(onClick = ::resumeBlock) { Text(if (isEn) "Resume" else "Відновити захист") }
                                                    (saved.isEmpty() && !settings.protectWholeDevice) || status.standby ->
                                                        GlassActionButton(if (isEn) "Choose apps" else "Вибрати програми", { appCat = 0; query = ""; tab = 1 }, Modifier.fillMaxWidth().padding(top = 12.dp))
                                                    !active -> Button(onClick = { confirm = true }) { Text(if (isEn) "Enable firewall" else "Увімкнути фаєрвол") }
                                                    else -> Text(if (isEn) "Waiting for connections" else "Очікуємо на перші з’єднання", color = palette.muted)
                                                }
                                            }
                                        }

                                        items(groupedEvents) { (event, count) ->
                                            renderEvent(event, count)
                                        }
                                    }
                                }

                                3 -> {
                                    item {
                                        TestsTabContent(
                                            vm = vm,
                                            onSpeedMeasured = live::rememberSpeed,
                                            apiBaseUrl = settings.apiBaseUrl,
                                            firewallStatus = status,
                                            isEn = isEn,
                                            favorites = settings.favorites,
                                            onToggleFavorite = { target ->
                                                vm.prefs.update {
                                                    val next = if (target in it.favorites) it.favorites - target else it.favorites + target
                                                    it.copy(favorites = next)
                                                }
                                            },
                                            initialLookupTarget = activeLookupTarget,
                                            onClearInitialLookup = { activeLookupTarget = null },
                                            onOpenCompare = {
                                                tab = 4
                                                vm.moreTab.intValue = 2
                                                vm.analyticsTopic.intValue = 2
                                            }
                                        )
                                    }
                                }

                                4 -> {
                                    item {
                                        MoreTabContent(
                                            vm = vm,
                                            settings = settings,
                                            onUpdateSettings = { transform ->
                                                val before = vm.prefs.settings.value
                                                vm.prefs.update(transform)
                                                val after = vm.prefs.settings.value
                                                if (after.showSystemApps != before.showSystemApps) vm.refresh()
                                                else if (after.diskHistoryEnabled != before.diskHistoryEnabled) vm.refreshHistorySummary()
                                            },
                                            onClearHistory = ::clearHistory,
                                            onLookupFavorite = { fav ->
                                                activeLookupTarget = fav
                                                tab = 3
                                            }
                                        )
                                    }
                                }
                            }
                        }
                    }
                }

            if (tab == 1 && batchMode && batchSelected.isNotEmpty()) {
                val chosen = data.apps.filter { it.pkg in batchSelected }
                Box(Modifier.align(Alignment.CenterHorizontally).padding(vertical = 4.dp)) {
                    BatchMenu(chosen.size, isEn) { label, add, clear ->
                        confirmChange(label + " (" + chosen.size + ")?") {
                            changeRules(chosen, add, clear)
                            batchMode = false
                            batchSelected = emptySet()
                        }
                    }
                }
            }
            // 4-second Undo Snackbar for Swipe-to-Block
            key(undoCallback) { UndoSnackbarBanner(
                message = undoMessage,
                undoLabel = if (isEn) "Undo" else "Скасувати",
                onUndo = {
                    undoCallback?.let { vm.undoChanges(it.before, it.after, it.installs, ::startBlock) }
                    undoMessage = null
                    vm.undoState.value = null
                },
                onDismiss = { undoMessage = null; vm.undoState.value = null },
                modifier = Modifier
                    .align(Alignment.CenterHorizontally).widthIn(max = 640.dp)
            ) }

            // Always keep clear labels visible (no disorienting icon-only shrink on scroll).
            if (!typing && !layout.rail) Box(
                Modifier
                    .align(Alignment.CenterHorizontally),
                contentAlignment = Alignment.Center
            ) {
                BottomNavigation(tab, strings, largeText) { sheetPkg = null; tab = it; dockCompact = false }
            }
    }
                if (dual) {
                    VerticalDivider(color = palette.panelBorder)
                    Column(Modifier.width(sideWidth.dp).fillMaxHeight().padding(vertical = 12.dp)) {
                        if (detail == null) {
                            Text(if (tab == 1) (if (isEn) "Select an app" else "Виберіть програму")
                                else if (isEn) "Select a connection" else "Виберіть з’єднання",
                                Modifier.padding(20.dp), color = palette.muted)
                        } else key(detail.pkg) {
                            Row(Modifier.fillMaxWidth().padding(horizontal = 16.dp), verticalAlignment = Alignment.CenterVertically) {
                                Text(if (isEn) "Details" else "Деталі", Modifier.weight(1f), fontWeight = FontWeight.SemiBold)
                                IconButton(onClick = { sheetPkg = null }) { Icon(Icons.Default.Close, if (isEn) "Close" else "Закрити") }
                            }
                            val flow = vm.flowSelection.value?.takeIf { tab == 2 && it.pkg == detail.pkg }
                            if (flow != null) Box(Modifier.fillMaxHeight(0.42f).verticalScroll(rememberScrollState()).padding(horizontal = 16.dp)) {
                                renderEvent(flow, 1)
                            }
                            inspector()
                        }
                    }
                }
            }
            if (!dual && detail != null && !showAlerts) {
                ModalBottomSheet(onDismissRequest = { sheetPkg = null }, containerColor = palette.navGlass) { inspector() }
            }
            }
            // Quick actions
            QuickCommandOverlay(
                visible = commandBarOpen,
                apps = data.apps,
                isEn = isEn,
                firewallActive = active,
                lockdownActive = settings.lockdownActive,
                isSilent = settings.sensoryMode == SensoryMode.SILENT,
                onDismiss = { commandBarOpen = false },
                onStartFirewall = {
                    if (vm.savedRules.value.isNotEmpty() || settings.protectWholeDevice) confirm = true
                    else { appCat = 0; query = ""; tab = 1 }
                },
                onSnooze15 = { if (active) snoozeBlock(15) },
                onRefresh = { vm.refresh() },
                onReset = if (saved.isEmpty()) null else ({
                    confirmChange(if (isEn) "Reset all app rules and profile backups? Domain and country rules stay." else "Скинути всі правила програм і копії профілів? Правила доменів і країн залишаться.") {
                        vm.undoState.value = null
                        undoMessage = null
                        vm.resetAppRules(::startBlock)
                    }
                }),
                onOpenJournal = { journalSubTab = 0; tab = 2 },
                onOpenSpeedtest = { tab = 3; vm.testsTab.intValue = 0 },
                onToggleLockdown = {
                    val enable = !settings.lockdownActive
                    isolation(enable)
                },
                onToggleSilent = {
                    val next = if (settings.sensoryMode == SensoryMode.SILENT) SensoryMode.VIBE_ONLY else SensoryMode.SILENT
                    vm.prefs.update { it.copy(sensoryMode = next) }
                },
                onPickApp = { app -> vm.flowSelection.value = null; sheetPkg = app.pkg }
            )
        }


        if (showAlerts && analyzing) {
            AlertCenter(isEn, data, close = { showAlerts = false }) { pkg ->
                showAlerts = false
                sheetPkg = null
                fullDetailPkg = pkg
            }
        }
        fullDetailPkg?.takeUnless { showAlerts }?.let { packageIndex[it] }?.let { app ->
            AppDetails(
                app = app,
                snapshot = data,
                period = period,
                status = status,
                mask = saved[app.pkg]?.mask ?: 0,
                appEvents = events.filter { it.pkg == app.pkg },
                isEn = isEn,
                toggle = { vm.toggleRule(app, it, ::startBlock) },
                close = { fullDetailPkg = null },
                journal = {
                    decision = 0
                    journalApp = app.pkg
                    direction = null
                    search = ""
                    fullDetailPkg = null
                    journalSubTab = 0
                    tab = 2
                }
            )
        }

        val dialogBg = palette.panel
        pendingLookupConfirm?.let { target ->
            AlertDialog(
                onDismissRequest = { pendingLookupConfirm = null },
                containerColor = dialogBg,
                title = { Text(if (isEn) "Inspect address in NetScope?" else "Перевірити адресу в NetScope?") },
                text = {
                    Text(
                        if (isEn) "Only the address \"$target\" will be sent to ${settings.apiBaseUrl} for ASN, ISP, DNS & RDAP lookup. App names and the rest of the journal are never sent."
                        else "На сервер ${settings.apiBaseUrl} буде надіслано лише адресу «$target» для отримання ASN, провайдера, DNS та RDAP. Назви програм і решта журналу не передаються."
                    )
                },
                confirmButton = {
                    GlassActionButton(if (isEn) "Inspect" else "Перевірити", onClick = {
                        activeLookupTarget = target
                        pendingLookupConfirm = null
                        tab = 3
                    })
                },
                dismissButton = { TextButton(onClick = { pendingLookupConfirm = null }) { Text(if (isEn) "Cancel" else "Скасувати") } }
            )
        }

        askPreset?.let { preset ->
            val targets = remember(preset, data, settings.whitelistExceptions) { vm.presetTargets(preset) }
            val exemptNames = remember(data, settings.whitelistExceptions) {
                data.apps.filter { !it.isSystem && it.pkg in vm.exceptions }.joinToString { it.name }.ifEmpty { "—" }
            }
            val (pTitle, pDesc) = when (preset) {
                "normal" -> (if (isEn) "Restore Normal mode?" else "Повернути «Звичайний» режим?") to
                    (if (isEn) "Restores your saved rules from before applying a preset." else "Відновить правила, які були збережені до увімкнення пресету.")
                "wifi_only" -> (if (isEn) "Apply Wi-Fi Only preset?" else "Увімкнути «Тільки Wi-Fi»?") to
                    (if (isEn) "Blocks mobile data for ${targets.size} user apps while keeping Wi-Fi allowed. System apps stay unchanged."
                    else "Заблокує мобільний інтернет для ${targets.size} користувацьких програм, залишивши Wi-Fi відкритим. Системні програми без змін.")
                "no_wifi" -> (if (isEn) "Block Wi-Fi for all apps?" else "Заблокувати Wi-Fi для всіх програм?") to
                    (if (isEn) "Blocks Wi-Fi for ${targets.size} user apps while keeping mobile data allowed. System apps stay unchanged."
                    else "Заблокує Wi-Fi для ${targets.size} користувацьких програм, залишивши мобільну мережу відкритою. Системні програми без змін.")
                "strict" -> (if (isEn) "Apply Strict preset?" else "Увімкнути «Суворий» режим?") to
                    (if (isEn) "Blocks Wi-Fi and mobile for ${targets.size} user apps. Exceptions ($exemptNames) stay monitored. Edit exceptions in More → Settings."
                    else "Заблокує Wi-Fi і мобільну мережу для ${targets.size} програм. Винятки ($exemptNames) залишаться під моніторингом. Редагувати винятки можна у «Ще → Налаштування».")
                else -> (if (isEn) "Monitor all user apps?" else "Увімкнути моніторинг для всіх програм?") to
                    (if (isEn) "Enables connection monitoring for all ${targets.size} user apps without blocking internet."
                    else "Увімкне моніторинг з’єднань для всіх ${targets.size} користувацьких програм без блокування інтернету.")
            }
            AlertDialog(
                onDismissRequest = { askPreset = null },
                containerColor = dialogBg,
                title = { Text(pTitle) },
                text = {
                    Text(
                        pDesc + if (!active && preset != "normal") {
                            if (isEn) "\n\nFirewall will be started so the rules take effect immediately."
                            else "\n\nФаєрвол буде запущено, щоб правила почали діяти одразу."
                        } else ""
                    )
                },
                confirmButton = {
                    GlassActionButton(if (isEn) "Apply" else "Застосувати", onClick = {
                        askPreset = null
                        if (preset == "normal" || active) {
                            vm.applyPreset(preset, ::startBlock)
                        } else {
                            vm.pendingPreset = preset
                            if (Build.VERSION.SDK_INT >= 33) notification.launch(android.Manifest.permission.POST_NOTIFICATIONS)
                            else requestVpn()
                        }
                    })
                },
                dismissButton = { TextButton(onClick = { askPreset = null }) { Text(if (isEn) "Cancel" else "Скасувати") } }
            )
        }

        if (askIsolation) {
            val apps = data.apps.filterNot { it.isSystem }
            val exempt = apps.filter { it.pkg in vm.exceptions }
            val names = exempt.joinToString { it.name }.ifEmpty { "—" }
            val count = apps.size - exempt.size
            AlertDialog(onDismissRequest = { askIsolation = false },
                title = { Text(if (isEn) "Network isolation" else "Ізоляція мережі") },
                text = { Text(if (isEn) "Block $count listed user apps on Wi-Fi and mobile. Exceptions: $names. System apps are unchanged. Starting may disconnect another VPN."
                    else "Блокувати $count користувацьких програм зі списку у Wi-Fi та мобільній мережі. Винятки: $names. Системні програми без змін. Запуск може вимкнути інший VPN.") },
                confirmButton = { TextButton(enabled = !loading && count > 0, onClick = {
                    askIsolation = false
                    if (active) {
                        vm.setLockdown(true, ::startBlock)
                        if (status.snoozeUntilMs > 0) resumeBlock()
                    } else {
                        vm.pendingIsolation = true
                        requestVpn()
                    }
                }) { Text(if (isEn) "Apply" else "Застосувати") } },
                dismissButton = { TextButton(onClick = { askIsolation = false }) { Text(if (isEn) "Cancel" else "Скасувати") } })
        }

        if (confirm) {
            AlertDialog(
                onDismissRequest = { confirm = false },
                containerColor = dialogBg,
                title = { Text(if (isEn) "Enable Firewall?" else "Увімкнути фаєрвол?") },
                text = {
                    Text(
                        (if (settings.protectWholeDevice) (if (isEn) "Whole-device mode (experimental): all apps except NetScope go through the firewall. " else "Режим «весь пристрій» (експеримент): усі програми, крім NetScope, ідуть через фаєрвол. ") else "") +
                        if (isEn) "Apps with rules: ${saved.size}. Local VPN enforces rules on the active network, forwards allowed TCP/UDP for monitored apps, and resolves domains (TLS SNI, QUIC, cache) and IP countries. Starting may disconnect another VPN."
                        else "Програм із правилами: ${saved.size}. Локальний VPN застосовує правила основної мережі. Для програм із моніторингом пересилає дозволені TCP/UDP та визначає домени (TLS SNI, QUIC, кеш) і країну IP. Запуск може вимкнути інший VPN."
                    )
                },
                confirmButton = {
                    GlassActionButton(strings.getString(R.string.action_enable), onClick = {
                        confirm = false
                        if (Build.VERSION.SDK_INT >= 33) notification.launch(android.Manifest.permission.POST_NOTIFICATIONS)
                        else requestVpn()
                    })
                },
                dismissButton = { TextButton(onClick = { confirm = false }) { Text(strings.getString(R.string.action_back)) } }
            )
        }

        if (disclosure) {
            AlertDialog(
                onDismissRequest = { disclosure = false },
                containerColor = dialogBg,
                title = { Text(if (isEn) "Android Usage Stats" else "Статистика Android") },
                text = {
                    Text(
                        if (isEn) "Usage access allows reading Android per-app data counters on-device only. Select NetScope in Settings to grant access. Firewall works without it too."
                        else "Дозвіл на доступ до даних про використання дає змогу читати лічильники трафіку програм. Показуємо їх лише на пристрої. У налаштуваннях виберіть NetScope і надайте доступ. Фаєрвол працює і без нього."
                    )
                },
                confirmButton = {
                    GlassActionButton(if (isEn) "Settings" else "Налаштування", onClick = {
                        disclosure = false
                        startActivity(Intent(Settings.ACTION_USAGE_ACCESS_SETTINGS))
                    })
                },
                dismissButton = { TextButton(onClick = { disclosure = false }) { Text(strings.getString(R.string.action_back)) } }
            )
        }
    }
}

// Read scroll state here so a direction change invalidates only the header.
@androidx.compose.runtime.Composable
private fun CollapsingHeader(
    visible: () -> Boolean,
    content: @androidx.compose.runtime.Composable () -> Unit
) {
    AnimatedVisibility(
        visible = visible(),
        enter = fadeIn(androidx.compose.animation.core.tween(if (LocalReducedMotion.current) 0 else 140, easing = SignalEase)),
        exit = fadeOut(androidx.compose.animation.core.tween(if (LocalReducedMotion.current) 0 else 100, easing = SignalEase))
    ) { content() }
}
