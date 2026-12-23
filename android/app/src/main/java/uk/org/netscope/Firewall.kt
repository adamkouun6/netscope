package uk.org.netscope

import androidx.core.content.edit

import android.app.*
import android.content.BroadcastReceiver
import android.content.Context
import android.content.Intent
import android.content.IntentFilter
import android.content.pm.PackageManager
import android.net.*
import android.os.ParcelFileDescriptor
import android.os.Process
import kotlinx.coroutines.*
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.collectLatest
import kotlinx.coroutines.flow.collect
import kotlinx.coroutines.flow.flow
import kotlinx.coroutines.flow.flowOn
import android.os.SystemClock
import java.nio.ByteBuffer
import java.io.FileInputStream
import java.io.FileOutputStream
import java.util.concurrent.atomic.AtomicLong

data class Protection(
    val active: Boolean = false,
    val blocked: Set<String> = emptySet(),
    val link: Link = Link.OTHER,
    val dropped: Long = 0,
    val error: String? = null,
    val monitored: Set<String> = emptySet(),
    val standby: Boolean = false,
    val snoozeUntilMs: Long = 0L,
    val wholeDevice: Boolean = false
)

@Suppress("DEPRECATION")
fun Context.rules(): Map<String, Rule> = validatedRules().mapValues { it.value.rule }

private data class InstalledRule(val rule: Rule, val installed: Long)
private data class Plan(val link: Link, val current: Map<String, InstalledRule>,
    val groups: Map<Int, Set<String>>, val screenOff: Boolean = false,
    // Experimental: every app except NetScope and [bypass] goes through the VPN.
    val wholeDevice: Boolean = false, val bypass: Set<String> = emptySet(),
    val lockdown: Boolean = false)

@Suppress("DEPRECATION")
private fun Context.validatedRules(): Map<String, InstalledRule> {
    val prefs = getSharedPreferences("rules", Context.MODE_PRIVATE)
    val result = mutableMapOf<String, InstalledRule>()
    for ((pkg, raw) in prefs.all) {
        val fields = (raw as? String)?.split(':')
        val info = try { packageManager.getPackageInfo(pkg, 0) }
            catch (_: PackageManager.NameNotFoundException) { null }
        val uid = info?.applicationInfo?.uid
        val mask = fields?.getOrNull(2)?.toIntOrNull()
        if (uid == null || fields == null || fields.size != 3 || fields[0] != uid.toString() ||
            fields[1] != info.firstInstallTime.toString() || mask == null || mask !in 1..15) {
            continue
        } else result[pkg] = InstalledRule(Rule(uid, mask), info.firstInstallTime)
    }
    return result
}

fun Context.saveRule(pkg: String, rule: Rule) = saveRules(mapOf(pkg to rule))

fun Context.saveRules(changes: Map<String, Rule>, installs: Map<String, Long> = emptyMap()) {
    getSharedPreferences("rules", Context.MODE_PRIVATE).edit {
        for ((pkg, rule) in changes) {
            if (rule.mask == 0) remove(pkg)
            else {
                val installed = installs[pkg] ?: try { packageManager.getPackageInfo(pkg, 0).firstInstallTime }
                    catch (_: PackageManager.NameNotFoundException) { continue }
                putString(pkg, "${rule.uid}:$installed:${rule.mask}")
            }
        }
    }
}

class Firewall : VpnService() {
    companion object {
        val state = MutableStateFlow(Protection())
        internal val log = ConnectionLog()
        private val epochs = AtomicLong()
        private val countryLoader = CoroutineScope(Dispatchers.IO + SupervisorJob())
        private val countryStarted = java.util.concurrent.atomic.AtomicBoolean()
        private fun loadCountries(app: Context) {
            if (!countryStarted.compareAndSet(false, true)) return
            countryLoader.launch {
                try {
                    log.attachCountries(CountryIndex.openMapped(app))
                } catch (e: Exception) {
                    countryStarted.set(false)
                    android.util.Log.w("NetScope", "Country data unavailable", e)
                }
            }
        }

        private fun releaseCountries() {
            log.countries = null
            countryStarted.set(false)
        }

        val history = flow {
            emit(log.snapshot())
            log.dirty.collect { changed ->
                if (changed != 0L) {
                    delay(500)
                    emit(log.snapshot())
                }
            }
        }.flowOn(Dispatchers.Default)
        fun volumes(now: Long) = log.volumes(now)
        fun clearHistory() {
            log.clear()
            BehaviorStore.reset()
        }
        /** Re-applies the plan if the firewall is running (settings that change the VPN app set). */
        fun reconfigure(context: Context) {
            if (!state.value.active) return
            runCatching { context.startForegroundService(Intent(context, Firewall::class.java).setAction(REFRESH)) }
        }
        const val STOP = "uk.org.netscope.STOP"
        const val REFRESH = "uk.org.netscope.REFRESH"
        const val SNOOZE = "uk.org.netscope.SNOOZE"
        const val RESUME = "uk.org.netscope.RESUME"
        const val EXTRA_MINUTES = "minutes"
    }

    private val cm by lazy { getSystemService(ConnectivityManager::class.java) }
    private val scope = CoroutineScope(SupervisorJob() + Dispatchers.Main.immediate)
    private var tunnel: ParcelFileDescriptor? = null
    private var watcher = false
    private var lastNetwork: Triple<Network?, Boolean?, Boolean?>? = null
    private var engine = 0L
    private var revision = 0L
    private var configuring: Job? = null
    private var currentPlan: Plan? = null
    private var foreground = false
    private var noticeText: String? = null
    private val droppedSignal = kotlinx.coroutines.channels.Channel<Unit>(kotlinx.coroutines.channels.Channel.CONFLATED)
    private var reader: Job? = null
    private var snoozeJob: Job? = null
    private var snoozeUntilMs: Long = 0L
    private var screenOffEnforced = false
    private var screenOffJob: Job? = null
    private val count = AtomicLong()
    private val dnsCache = DnsCache()
    private val screen = object : BroadcastReceiver() {
        override fun onReceive(context: Context, intent: Intent) {
            val interactive = getSystemService(android.os.PowerManager::class.java).isInteractive
            log.interactive = interactive
            if (interactive) {
                screenOffJob?.cancel()
                screenOffJob = null
                if (screenOffEnforced) {
                    screenOffEnforced = false
                    if (watcher && snoozeUntilMs == 0L) configure()
                }
                if (BehaviorStore.deadline.value in 1..SystemClock.elapsedRealtime()) {
                    scope.launch(Dispatchers.Default) { BehaviorStore.tick() }
                }
                if (snoozeUntilMs != 0L && SystemClock.elapsedRealtime() >= snoozeUntilMs) configure()
            } else {
                screenOffJob?.cancel()
                val delaySec = AppPrefs.get(applicationContext).settings.value.screenOffDelaySec
                screenOffJob = scope.launch {
                    if (delaySec > 0) delay(delaySec * 1000L)
                    if (!log.interactive) {
                        screenOffEnforced = true
                        if (watcher && snoozeUntilMs == 0L) configure()
                    }
                }
            }
        }
    }
    private var historyStore: HistoryStore? = null

    private val removed = object : BroadcastReceiver() {
        override fun onReceive(context: Context, intent: Intent) {
            val replacing = intent.getBooleanExtra(Intent.EXTRA_REPLACING, false)
            if (intent.action == Intent.ACTION_PACKAGE_ADDED && !replacing) {
                intent.data?.schemeSpecificPart?.let { pkg -> showNewAppRuleNotification(pkg) }
            }
            if (watcher && (intent.action == Intent.ACTION_PACKAGE_ADDED || !replacing)) configure()
        }
    }

    private val callback = object : ConnectivityManager.NetworkCallback() {
        override fun onCapabilitiesChanged(network: Network, caps: NetworkCapabilities) = changed()
        override fun onLost(network: Network) = changed()
        private fun changed() {
            scope.launch {
                if (!watcher) return@launch
                val network = cm.activeNetwork
                val caps = cm.getNetworkCapabilities(network)
                val key = Triple(network, caps?.hasTransport(NetworkCapabilities.TRANSPORT_WIFI),
                    caps?.hasTransport(NetworkCapabilities.TRANSPORT_CELLULAR))
                if (key != lastNetwork) {
                    lastNetwork = key
                    configure()
                }
            }
        }
    }

    override fun onCreate() {
        super.onCreate()
        DomainRules.init(applicationContext)
        Blocklists.init(applicationContext)
        historyStore = HistoryStore.get(applicationContext)
        registerReceiver(screen, IntentFilter(Intent.ACTION_SCREEN_ON).apply { addAction(Intent.ACTION_SCREEN_OFF) })
        log.interactive = getSystemService(android.os.PowerManager::class.java).isInteractive
        screenOffEnforced = !log.interactive
        log.disk = historyStore
        log.behavior = true
        scope.launch(Dispatchers.Default) {
            BehaviorStore.deadline.collectLatest { end ->
                if (end != 0L) {
                    while (true) {
                        val wait = end - SystemClock.elapsedRealtime()
                        if (wait <= 0) break
                        delay(wait)
                    }
                    BehaviorStore.tick()
                }
            }
        }
        scope.launch {
            for (signal in droppedSignal) {
                delay(500)
                if (state.value.active) {
                    state.value = state.value.copy(dropped = count.get())
                    FirewallWidgetProvider.updateAll(this@Firewall)
                }
            }
        }
        registerReceiver(removed, IntentFilter(Intent.ACTION_PACKAGE_REMOVED).apply {
            addAction(Intent.ACTION_PACKAGE_ADDED)
            addDataScheme("package")
        })
    }

    override fun onStartCommand(intent: Intent?, flags: Int, id: Int): Int {
        if (intent == null || intent.action == STOP) {
            finish()
            return START_NOT_STICKY
        }
        // Always satisfy startForegroundService() contract immediately before configure() or any early return.
        if (!foreground) startForegroundNotification(state.value.link, state.value.blocked.size, state.value.monitored.size, standby = true)
        when (intent.action) {
            SNOOZE -> {
                val mins = intent.getIntExtra(EXTRA_MINUTES, 15).coerceIn(1, 120)
                startSnooze(mins)
            }
            RESUME -> {
                snoozeJob?.cancel()
                snoozeJob = null
                snoozeUntilMs = 0L
                configure()
            }
            else -> configure()
        }
        return START_NOT_STICKY
    }

    private fun startSnooze(minutes: Int) {
        snoozeJob?.cancel()
        configuring?.cancel()
        revision++
        val until = SystemClock.elapsedRealtime() + minutes * 60_000L
        snoozeUntilMs = until
        closeTunnel()
        val link = state.value.link
        startForegroundNotification(link, 0, 0, standby = true, snoozeMinutes = minutes)
        state.value = Protection(active = true, link = link, dropped = count.get(), standby = true, snoozeUntilMs = until)
        FirewallWidgetProvider.updateAll(this)
        ensureWatcher()
        snoozeJob = scope.launch {
            delay(minutes * 60_000L)
            snoozeUntilMs = 0L
            configure()
        }
    }

    private fun startForegroundNotification(link: Link, blockedCount: Int, monitoredCount: Int, standby: Boolean, snoozeMinutes: Int = 0) {
        val en = AppPrefs.get(this).settings.value.language == AppLanguage.EN
        val manager = getSystemService(NotificationManager::class.java)
        manager.createNotificationChannel(
            NotificationChannel("firewall", if (en) "Firewall" else "Фаєрвол", NotificationManager.IMPORTANCE_LOW)
        )
        val stop = PendingIntent.getService(
            this, 1, Intent(this, Firewall::class.java).setAction(STOP),
            PendingIntent.FLAG_IMMUTABLE
        )
        val snoozeOrResume = if (snoozeMinutes > 0) {
            PendingIntent.getService(
                this, 2, Intent(this, Firewall::class.java).setAction(RESUME),
                PendingIntent.FLAG_IMMUTABLE or PendingIntent.FLAG_UPDATE_CURRENT
            )
        } else {
            PendingIntent.getService(
                this, 3, Intent(this, Firewall::class.java).setAction(SNOOZE).putExtra(EXTRA_MINUTES, 5),
                PendingIntent.FLAG_IMMUTABLE or PendingIntent.FLAG_UPDATE_CURRENT
            )
        }
        val open = PendingIntent.getActivity(
            this, 0, Intent(this, MainActivity::class.java),
            PendingIntent.FLAG_IMMUTABLE
        )
        val linkName = link.displayName(en)
        val text = if (en) when {
            snoozeMinutes > 0 -> "Paused for $snoozeMinutes min"
            standby -> "$linkName • Standby (direct traffic)"
            else -> "$linkName • Blocked: $blockedCount • Monitored: $monitoredCount"
        } else when {
            snoozeMinutes > 0 -> "Пауза захисту на $snoozeMinutes хв (мережа вільна)"
            standby -> "$linkName • Очікування правил (мережа вільна)"
            else -> "$linkName • Заблоковано: $blockedCount • Моніторинг: $monitoredCount"
        }
        if (foreground && noticeText == text) return
        noticeText = text
        foreground = true
        val secondLabel = if (snoozeMinutes > 0) {
            if (en) "Resume" else "Відновити"
        } else {
            if (en) "Pause 5m" else "Пауза 5 хв"
        }
        startForeground(
            1,
            Notification.Builder(this, "firewall")
                .setSmallIcon(R.drawable.shield)
                .setContentTitle(if (en) "NetScope • Firewall" else "NetScope • Фаєрвол")
                .setContentText(text)
                .setContentIntent(open)
                .setOngoing(true)
                .addAction(Notification.Action.Builder(null, secondLabel, snoozeOrResume).build())
                .addAction(Notification.Action.Builder(null, if (en) "Stop" else "Зупинити", stop).build())
                .build()
        )
    }

    private fun ensureWatcher() {
        if (!watcher) {
            cm.registerDefaultNetworkCallback(callback)
            watcher = true
        }
    }

    private fun configure() {
        val now = SystemClock.elapsedRealtime()
        if (snoozeUntilMs > now) {
            startForegroundNotification(state.value.link, 0, 0, true, ((snoozeUntilMs - now) / 60000 + 1).toInt())
            return
        }
        snoozeUntilMs = 0L
        snoozeJob?.cancel()
        val ticket = ++revision
        configuring?.cancel()
        configuring = scope.launch {
            try {
                val plan = withContext(Dispatchers.IO) {
                    BehaviorStore.init(applicationContext)
                    val caps = cm.getNetworkCapabilities(cm.activeNetwork)
                    val link = when {
                        caps?.hasTransport(NetworkCapabilities.TRANSPORT_WIFI) == true -> Link.WIFI
                        caps?.hasTransport(NetworkCapabilities.TRANSPORT_CELLULAR) == true -> Link.CELL
                        else -> Link.OTHER
                    }
                    val rules = validatedRules()
                    val groups = rules.values.map { it.rule.uid }.distinct().associateWith {
                        ensureActive()
                        packageManager.getPackagesForUid(it)?.toSet().orEmpty()
                    }
                    val settings = AppPrefs.get(applicationContext).settings.value
                    val whole = settings.protectWholeDevice
                    // "Apps without filtering": lists never apply to them; in whole-device mode they also skip the VPN.
                    val bypass = Blocklists.choice.value.bypassApps.filterTo(mutableSetOf()) { pkg ->
                        runCatching { packageManager.getPackageInfo(pkg, 0) }.isSuccess
                    }
                    Plan(link, rules, groups, screenOff = screenOffEnforced, wholeDevice = whole, bypass = bypass, lockdown = settings.lockdownActive)
                }
                if (ticket != revision || !isActive || (currentPlan == plan && tunnel != null)) return@launch
                applyPlan(plan, ticket)
            } catch (e: CancellationException) {
                throw e
            } catch (e: Exception) {
                if (ticket == revision) failConfigure(e)
            }
        }
    }

    private suspend fun applyPlan(plan: Plan, ticket: Long) {
        try {
            val link = plan.link
            val current = plan.current.mapValues { it.value.rule }
            if (current.isEmpty() && !plan.wholeDevice) return finish()

            val targets = current.filterValues { it.blocks(link, plan.screenOff) }
            val monitored = current.filterValues { it.monitors(link, plan.screenOff) }
            val routed = targets + monitored

            // Standby mode: rules exist for another network (e.g. Cellular), none active on current link.
            // Never route NetScope itself into a blackhole TUN; keep service & NetworkCallback alive.
            if (routed.isEmpty() && !plan.wholeDevice) {
                if (state.value.active && state.value.standby && state.value.snoozeUntilMs == 0L && state.value.link == link && tunnel == null) return
                closeTunnel()
                startForegroundNotification(link, 0, 0, standby = true)
                state.value = Protection(active = true, link = link, dropped = count.get(), standby = true)
                FirewallWidgetProvider.updateAll(this)
                ensureWatcher()
                return
            }

            // Expand shared-UID groups safely (only user/app UIDs >= 10000 and never NetScope itself).
            val allowedPackages = LinkedHashSet<String>()
            val uidToPrimaryPkg = mutableMapOf<Int, String>()
            val pkgInstallTimes = mutableMapOf<String, Long>()
            val profiles = mutableMapOf<String, ProfileKey>()
            for ((pkg, rule) in routed) {
                val installed = plan.current.getValue(pkg).installed
                val uid = rule.uid
                require(uid >= 10000 && uid != Process.myUid())
                uidToPrimaryPkg[uid] = pkg
                pkgInstallTimes[pkg] = installed
                val group = plan.groups.getValue(uid)
                if (pkg in monitored && group.singleOrNull() == pkg && installed > 0) {
                    profiles[pkg] = ProfileKey(pkg, installed, link)
                }
                if (group.isNotEmpty()) {
                    for (member in group) {
                        if (member != packageName) allowedPackages.add(member)
                    }
                } else {
                    allowedPackages.add(pkg)
                }
            }

            val open = PendingIntent.getActivity(
                this, 0, Intent(this, MainActivity::class.java),
                PendingIntent.FLAG_IMMUTABLE
            )
            val builder = Builder().setSession("NetScope").setConfigureIntent(open)
                .addAddress("10.88.0.1", 32).addAddress("fd88::1", 128)
                .addRoute("0.0.0.0", 0).addRoute("::", 0).setMtu(TUN_MTU).setBlocking(true)
                // Own resolver inside the tunnel: NetScope answers DNS itself (NXDOMAIN for blocked names),
                // so domain rules and blocklists do not depend on Android's DNS or Private DNS behaviour.
                .addDnsServer(DnsPacket.VIRTUAL_DNS_V4_TEXT).addDnsServer(DnsPacket.VIRTUAL_DNS_V6_TEXT)
            withContext(Dispatchers.IO) {
                if (plan.wholeDevice) {
                    // Everything except NetScope (its own sockets must bypass the tunnel) and the user's
                    // bypass list. Blocked apps are never bypassed.
                    builder.addDisallowedApplication(packageName)
                    // LAN and multicast stay outside the tunnel (casting, printers, mDNS/SSDP discovery)
                    // unless Network Isolation (lockdown) is active, in which case even LAN is isolated.
                    if (android.os.Build.VERSION.SDK_INT >= 33 && !plan.lockdown) {
                        for ((addr, len) in listOf("192.168.0.0" to 16, "172.16.0.0" to 12, "169.254.0.0" to 16,
                                "224.0.0.0" to 4, "255.255.255.255" to 32, "fe80::" to 10, "ff00::" to 8)) {
                            runCatching { builder.excludeRoute(IpPrefix(java.net.InetAddress.getByName(addr), len)) }
                        }
                    }
                    val blockedGroup = targets.keys.flatMap { plan.groups[plan.current.getValue(it).rule.uid].orEmpty() + it }.toSet()
                    for (pkg in plan.bypass - blockedGroup - packageName) {
                        ensureActive()
                        runCatching { builder.addDisallowedApplication(pkg) }
                    }
                } else for (pkg in allowedPackages) {
                    ensureActive()
                    builder.addAllowedApplication(pkg)
                }
            }
            if (ticket != revision) return
            startForegroundNotification(link, targets.size, monitored.size, standby = false)
            val fd = builder.establish() ?: error("VPN unavailable")

            closeTunnel()
            tunnel = fd
            currentPlan = plan
            if (monitored.isNotEmpty() || plan.wholeDevice) {
                check(NativeStack.available)
                engine = NativeStack.begin(TUN_MTU)
                check(engine != 0L)
            }
            val handle = engine
            val epoch = epochs.incrementAndGet()
            BehaviorStore.session(epoch, profiles)
            historyStore?.markSessionStart(System.currentTimeMillis())
            state.value = Protection(
                active = true,
                blocked = targets.keys,
                link = link,
                dropped = count.get(),
                monitored = monitored.keys,
                standby = false,
                wholeDevice = plan.wholeDevice
            )
            FirewallWidgetProvider.updateAll(this)
            ensureWatcher()

            loadCountries(applicationContext)
            reader = scope.launch {
                try {
                    withContext(Dispatchers.IO) {
                        val blockedEndpoints = java.util.Collections.synchronizedMap(
                            object : LinkedHashMap<Endpoint, Boolean>(256, 0.75f, true) {
                                override fun removeEldestEntry(eldest: MutableMap.MutableEntry<Endpoint, Boolean>?): Boolean = size > 2048
                            }
                        )
                        val tun = TunWriter(fd.fileDescriptor)
                        val forwarder = DnsForwarder(cm, tun, dnsCache, this)
                        val whole = plan.wholeDevice
                        val bypass = plan.bypass
                        val uidNames = java.util.concurrent.ConcurrentHashMap<Int, String>()
                        val metadata = FlowMetadata(log, dnsCache, bypassApps = bypass) { blockedEp ->
                            blockedEndpoints[blockedEp] = true
                        }
                        launch(Dispatchers.Default) { metadata.consume() }
                        if (handle != 0L) launch {
                            try {
                                writeResponses(tun, handle, epoch)
                            } finally {
                                // Release a sibling blocked in read when the native stack stops.
                                try { fd.close() } catch (_: java.io.IOException) { /* already closed */ }
                            }
                        }

                        val buffer = ByteArray(TUN_MTU + 1)
                        val view = ByteBuffer.wrap(buffer)
                        val parser = EndpointReader()
                        val input = FileInputStream(fd.fileDescriptor)
                        val soleOwner = if (whole) null else routed.keys.singleOrNull()
                        val owners = OwnerCache()
                        var privateDnsUntil = 0L
                        var privateDnsOn = false
                        // DNS over TLS while the user has set a Private DNS server by name in Android.
                        val isPrivateDns: (Endpoint) -> Boolean = { ep ->
                            if (ep.protocol != 6 || ep.remote.port != 853) false else {
                                val at = SystemClock.elapsedRealtime()
                                if (at >= privateDnsUntil) {
                                    privateDnsOn = runCatching {
                                        cm.getLinkProperties(cm.activeNetwork)?.privateDnsServerName != null
                                    }.getOrDefault(false)
                                    privateDnsUntil = at + 5_000
                                }
                                privateDnsOn
                            }
                        }
                        val lookup: (Endpoint) -> String? = { ep ->
                            runCatching {
                                val uid = cm.getConnectionOwnerUid(ep.protocol, ep.local, ep.remote)
                                uidToPrimaryPkg[uid] ?: if (whole && uid >= 0) uidNames.getOrPut(uid) {
                                    packageManager.getPackagesForUid(uid)?.sorted()?.firstOrNull() ?: "uid:$uid"
                                } else null
                            }.getOrNull()
                        }
                        try {
                            while (isActive) {
                                val n = input.read(buffer)
                                if (n <= 0 || !isActive) break
                                if (n > TUN_MTU) {
                                    PacketStats.oversized.incrementAndGet()
                                    continue
                                }
                                val ep = parser.read(view, n) ?: continue
                                val now = System.currentTimeMillis()
                                val syn = isNewTcp(buffer, n, ep)
                                val owner = soleOwner ?: owners.resolve(ep, syn, SystemClock.elapsedRealtime(), lookup)
                                val pkg = owner ?: "Невідомо"
                                val blockedApp = pkg in targets
                                var allowed = handle != 0L && ownerPasses(owner, targets.keys, monitored.keys, whole,
                                    privateDns = owner == null && isPrivateDns(ep))
                                var preDomain: String? = null
                                var preSource: String? = null

                                // ---- DNS: our virtual resolver and plain DNS of routed apps ----
                                val toResolver = DnsPacket.isVirtualDns(buffer, n)
                                if (toResolver && ep.protocol == 6) {
                                    // TCP/53 and DoT/853 to the virtual resolver: refuse at once so Android
                                    // falls back to plain DNS instead of waiting for a timeout.
                                    DnsPacket.tcpReset(buffer, n)?.let { tun.write(it) }
                                    continue
                                }
                                val query = if (ep.protocol == 17 && ep.remote.port == 53) DnsPacket.parseQuery(buffer, n) else null
                                if (toResolver && (query == null || blockedApp)) {
                                    count.incrementAndGet()
                                    continue
                                }
                                if (query != null && !blockedApp && (allowed || toResolver)) {
                                    val rules = DomainRules.current()
                                    val ruleHit = !rules.isEmpty && rules.matches(pkg, query.name, null)
                                    val listHit = if (ruleHit || pkg in bypass) null else Blocklists.matcher.match(query.name)
                                    if (ruleHit || listHit != null) {
                                        tun.write(DnsPacket.nxdomain(buffer, query))
                                        log.sent(ep, pkg, link, epoch, false, n, now, syn,
                                            domain = query.name, domainSource = blockLabel(listHit),
                                            installTime = pkgInstallTimes[pkg] ?: 0L)
                                        count.incrementAndGet()
                                        droppedSignal.trySend(Unit)
                                        continue
                                    }
                                    if (toResolver) {
                                        forwarder.forward(buffer.copyOf(n), query)
                                        log.sent(ep, pkg, link, epoch, true, n, now, syn,
                                            domain = query.name, domainSource = "DNS",
                                            installTime = pkgInstallTimes[pkg] ?: 0L)
                                        continue
                                    }
                                }
                                if (allowed && (ep in blockedEndpoints || !DomainRules.current().isEmpty || (pkg !in bypass && !Blocklists.matcher.isEmpty))) {
                                    if (ep in blockedEndpoints) {
                                        allowed = false
                                    } else {
                                        val domainRules = DomainRules.current()
                                        val isDnsQuery = ep.protocol == 17 && ep.remote.port == 53
                                        val qDomain = if (isDnsQuery) dnsCache.extractQueryDomain(buffer, n) else null
                                        val knownDomain = qDomain ?: dnsCache.lookup(ep.remote.address, now)
                                        val knownCountry = if (domainRules.blockedCountries.isNotEmpty()) {
                                            log.countries?.country(ep.remote.address)
                                        } else null
                                        val ruleMatch = !domainRules.isEmpty && domainRules.matches(pkg, knownDomain, knownCountry)
                                        val listHit = if (!ruleMatch && knownDomain != null && pkg !in bypass) Blocklists.matcher.match(knownDomain) else null
                                        if (ruleMatch || listHit != null) {
                                            allowed = false
                                            if (qDomain != null) {
                                                preDomain = qDomain
                                                preSource = if (listHit != null) blockLabel(listHit) else "DNS"
                                            } else if (knownDomain != null) {
                                                preDomain = knownDomain
                                                preSource = if (listHit != null) blockLabel(listHit) else "CACHE"
                                            }
                                        }
                                    }
                                }
                                val entry = log.sent(ep, pkg, link, epoch, allowed, n, now, syn,
                                    domain = preDomain, domainSource = preSource,
                                    installTime = pkgInstallTimes[pkg] ?: 0L)
                                if (allowed) NativeStack.push(handle, buffer, n)
                                else {
                                    count.incrementAndGet()
                                    droppedSignal.trySend(Unit)
                                }
                                metadata.offer(ep, entry, buffer, n, now)
                                if (ep.protocol == 6) {
                                    val flags = if (buffer[0].toInt() and 0xf0 == 0x60) 53 else (buffer[0].toInt() and 15) * 4 + 13
                                    if (n > flags && buffer[flags].toInt() and 0x05 != 0) {
                                        if (soleOwner == null) owners.close(ep)
                                        blockedEndpoints.remove(ep)
                                    }
                                }
                            }
                        } finally {
                            metadata.close()
                            if (handle != 0L) NativeStack.end(handle)
                        }
                        error("Tunnel closed")
                    }
                } catch (e: CancellationException) {
                    throw e
                } catch (_: Exception) {
                    /* Closing the tunnel interrupts the read. */
                }
                if (tunnel === fd) {
                    val en = AppPrefs.get(applicationContext).settings.value.language == AppLanguage.EN
                    finish(if (en) "VPN connection interrupted" else "З’єднання VPN перервано")
                }
            }
        } catch (e: CancellationException) {
            throw e
        } catch (e: Exception) {
            if (ticket == revision) failConfigure(e)
        }
    }

    private fun failConfigure(e: Exception) {
        android.util.Log.e("NetScopeFirewall", "configure failed", e)
        val en = AppPrefs.get(applicationContext).settings.value.language == AppLanguage.EN
        finish(if (en) "Rules could not be applied. Check VPN permission and app settings."
            else "Правила не застосовано. Перевірте дозвіл VPN та налаштування програм.")
    }

    private fun blockLabel(category: String?): String = when {
        category == null -> "RULE"
        category.startsWith("ads") -> "ADS"
        category == "threats" -> "THREAT"
        else -> "VENDOR"
    }

    private suspend fun writeResponses(tun: TunWriter, handle: Long, epoch: Long) {
        val response = ByteBuffer.allocateDirect(TUN_MTU)
        val parser = EndpointReader(reverse = true)
        val dns = ByteArray(TUN_MTU)
        while (currentCoroutineContext().isActive) {
            response.clear()
            val n = NativeStack.pull(handle, response)
            if (n == 0 || !currentCoroutineContext().isActive) return
            if (n == -1) {
                PacketStats.oversized.incrementAndGet()
                continue
            }
            check(n in 1..TUN_MTU)
            response.limit(n)
            check(tun.write(response) == n)
            val key = parser.read(response, n) ?: continue
            val now = System.currentTimeMillis()
            if (key.protocol == 17 && key.remote.port == 53) {
                response.rewind()
                response.get(dns, 0, n)
                dnsCache.ingestUdpResponse(dns, n, now)
            }
            log.receivedKey(key, epoch, n, now)
        }
    }

    private fun finish(message: String? = null) {
        revision++
        configuring?.cancel()
        screenOffJob?.cancel()
        screenOffJob = null
        foreground = false
        snoozeJob?.cancel()
        snoozeJob = null
        snoozeUntilMs = 0L
        state.value = Protection(error = message)
        FirewallWidgetProvider.updateAll(this)
        if (watcher) cm.unregisterNetworkCallback(callback)
        watcher = false
        lastNetwork = null
        closeTunnel()
        releaseCountries()
        count.set(0)
        stopForeground(STOP_FOREGROUND_REMOVE)
        stopSelf()
    }

    private fun closeTunnel() {
        currentPlan = null
        if (tunnel == null) return
        BehaviorStore.session(-1, emptyMap())
        reader?.cancel()
        if (engine != 0L) {
            val metrics = NativeStack.counters(engine)
            android.util.Log.d("NetScope", "slotsFull/dial/truncation/queueDrops/peak/open=" +
                metrics.contentToString() + " fragments=${PacketStats.fragments} oversized=${PacketStats.oversized}" +
                " ownerMiss=${PacketStats.ownerMiss} unknown=${PacketStats.unassigned} late=${PacketStats.lateWindows}" +
                " unsupported=${PacketStats.unsupported} omitted=${historyStore?.engine?.omitted}" +
                " metadataSkipped=${PacketStats.metadataSkipped} lostHistory=${log.lostDeltas}")
            NativeStack.end(engine)
            engine = 0L
        }
        reader = null
        val fd = tunnel
        tunnel = null
        try { fd?.close() } catch (_: java.io.IOException) { /* already closed */ }
        historyStore?.markSessionEnd(System.currentTimeMillis())
    }

    override fun onRevoke() {
        val en = AppPrefs.get(applicationContext).settings.value.language == AppLanguage.EN
        scope.launch { finish(if (en) "Android revoked VPN permission" else "Android відкликав дозвіл VPN") }
    }

    override fun onDestroy() {
        unregisterReceiver(screen)
        log.behavior = false
        unregisterReceiver(removed)
        if (watcher) cm.unregisterNetworkCallback(callback)
        scope.cancel()
        closeTunnel()
        releaseCountries()
        log.disk = null
        if (state.value.active) state.value = Protection()
        super.onDestroy()
    }
}
