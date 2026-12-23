package uk.org.netscope.live

import uk.org.netscope.*
import uk.org.netscope.R

import androidx.compose.runtime.getValue
import androidx.compose.runtime.setValue
import android.app.Application
import android.content.Context
import android.net.*
import android.net.wifi.*
import android.os.Build
import android.os.SystemClock
import android.telephony.TelephonyManager
import androidx.lifecycle.AndroidViewModel
import androidx.lifecycle.viewModelScope
import kotlinx.coroutines.*
import kotlinx.coroutines.flow.*
import java.net.*
import javax.net.ssl.SSLSocket
import javax.net.ssl.SSLSocketFactory
import kotlin.math.*

internal data class LinkInfo(
    val network: Network? = null, val transport: Int = -1, val gateway: InetAddress? = null,
    val ip: String? = null, val dns: String = "", val validated: Boolean = false,
    val radio: Map<Metric,Double> = emptyMap(), val tags: Map<String,String?> = emptyMap()
)

@Suppress("DEPRECATION")
private fun Context.readLink(): LinkInfo {
    val cm = getSystemService(ConnectivityManager::class.java) ?: return LinkInfo()
    val n = cm.activeNetwork ?: return LinkInfo()
    val caps = cm.getNetworkCapabilities(n) ?: return LinkInfo()
    val lp = cm.getLinkProperties(n)
    val kind = listOf(NetworkCapabilities.TRANSPORT_VPN, NetworkCapabilities.TRANSPORT_WIFI,
        NetworkCapabilities.TRANSPORT_CELLULAR,NetworkCapabilities.TRANSPORT_ETHERNET)
        .firstOrNull { caps.hasTransport(it) } ?: -1
    val radio = mutableMapOf<Metric,Double>()
    val tags = mutableMapOf<String,String?>()
    if (kind == NetworkCapabilities.TRANSPORT_WIFI) {
        val w = caps.transportInfo as? WifiInfo ?: runCatching { getSystemService(WifiManager::class.java)?.connectionInfo }.getOrNull()
        if (w != null) {
            if (w.rssi in -120..-1) radio[Metric.WIFI] = w.rssi.toDouble()
            if (w.txLinkSpeedMbps > 0) radio[Metric.TX] = w.txLinkSpeedMbps.toDouble()
            if (w.rxLinkSpeedMbps > 0) radio[Metric.RX] = w.rxLinkSpeedMbps.toDouble()
            val unknownSsid = if (Build.VERSION.SDK_INT >= 30) WifiManager.UNKNOWN_SSID else "<unknown ssid>"
            tags["ssid"] = w.ssid?.takeUnless { it == unknownSsid }?.trim('"')
            tags["bssid"] = w.bssid?.takeUnless { it == "02:00:00:00:00:00" }?.let { it.take(2)+"****"+it.takeLast(2) }
            val f = w.frequency
            tags["channel"] = when {
                Build.VERSION.SDK_INT >= 31 -> ScanResult.convertFrequencyMhzToChannelIfSupported(f)
                f == 2484 -> 14
                f in 2412..2472 -> (f-2407)/5
                f in 5000..5895 -> (f-5000)/5
                else -> -1
            }.takeIf { it > 0 }?.toString()
            tags["band"] = when (f) { in 2400..2500 -> "2.4"; in 4900..5924 -> "5"; in 5925..7125 -> "6"; else -> null }
            tags["phy"] = if (Build.VERSION.SDK_INT >= 30) when (w.wifiStandard) {
                ScanResult.WIFI_STANDARD_11N -> "802.11n"
                ScanResult.WIFI_STANDARD_11AC -> "802.11ac"
                ScanResult.WIFI_STANDARD_11AX -> "802.11ax"
                ScanResult.WIFI_STANDARD_11BE -> "802.11be"
                else -> null
            } else null
        }
    } else if (kind == NetworkCapabilities.TRANSPORT_CELLULAR) {
        val tel = getSystemService(TelephonyManager::class.java)
        tags["operator"] = runCatching { tel?.networkOperatorName?.ifBlank { null } }.getOrNull()
        val cell = runCatching { tel?.signalStrength?.cellSignalStrengths?.firstOrNull { it.dbm in -150..-1 } }.getOrNull()
        if (cell != null) radio[Metric.CELL] = cell.dbm.toDouble()
        tags["type"] = when (cell) {
            is android.telephony.CellSignalStrengthNr -> "5G"
            is android.telephony.CellSignalStrengthLte -> "4G"
            is android.telephony.CellSignalStrengthWcdma -> "3G"
            is android.telephony.CellSignalStrengthGsm -> "2G"
            else -> null
        }
    }
    return LinkInfo(n,kind,lp?.routes?.firstOrNull { it.isDefaultRoute && it.hasGateway() }?.gateway,
        lp?.linkAddresses?.firstOrNull { !it.address.isLinkLocalAddress }?.address?.hostAddress,
        lp?.dnsServers?.joinToString { it.hostAddress.orEmpty() }.orEmpty(),
        caps.hasCapability(NetworkCapabilities.NET_CAPABILITY_VALIDATED),radio,tags)
}

private fun now() = SystemClock.elapsedRealtime()/1000
private fun elapsed(start: Long) = (System.nanoTime()-start)/1e6

// Measure a cold request up to the first HTTP byte, including DNS and TLS.
private fun firstByte(url: URL): Double? = runCatching {
    val start = System.nanoTime()
    Socket().use { tcp ->
        tcp.connect(InetSocketAddress(url.host,443),3000)
        tcp.soTimeout = 3000
        val factory = SSLSocketFactory.getDefault() as SSLSocketFactory
        (factory.createSocket(tcp,url.host,443,true) as SSLSocket).use { tls ->
            tls.soTimeout = 3000
            tls.sslParameters = tls.sslParameters.apply { endpointIdentificationAlgorithm = "HTTPS" }
            tls.startHandshake()
            val request = "GET ${url.file} HTTP/1.1\r\nHost: ${url.host}\r\nConnection: close\r\n\r\n"
            tls.outputStream.write(request.toByteArray(Charsets.US_ASCII))
            if (tls.inputStream.read() == -1) null else elapsed(start)
        }
    }
}.getOrNull()
private fun rtt(host: InetAddress, port: Int): Double? = runCatching {
    Socket().use {
        val start = System.nanoTime()
        try { it.connect(InetSocketAddress(host,port),850) }
        catch (e: ConnectException) {
            // A TCP reset is also a reply from a local gateway.
            if (port != 80 || e.message?.contains("ECONNREFUSED") != true) throw e
        }
        elapsed(start)
    }
}.getOrNull()

internal data class LiveState(
    val running: Boolean = false, val link: LinkInfo = LinkInfo(), val identity: IpIdentity? = null,
    val health: Health = Health.INACTIVE, val since: Long = 0, val timeline: Timeline? = null,
    val scores: Map<Metric,Double> = emptyMap(), val message: Int? = null,
    val testing: Boolean = false, val progress: Float = 0f,
    val importedSpeed: RecentSpeed? = null
)

internal class LiveMonitorEngine(app: Application) : AndroidViewModel(app) {
    private val context = app
    private val history = LiveHistory()
    private val current = MutableStateFlow(LiveState())
    val state = current.asStateFlow()
    private var session: Job? = null
    var stoppedFirewall by androidx.compose.runtime.mutableStateOf(false)
        private set
    private var speedJob: Job? = null
    private var result: ExpressResult? = null
    private var speedAt = 0L
    private var speedScore: Double? = null
    private var recentTest: RecentSpeed? = null

    // Keep the standalone reading only in this activity's ViewModel, never across process restarts.
    fun rememberSpeed(network: Network?, measurement: SpeedMeasurement) {
        val active = context.getSystemService(ConnectivityManager::class.java)?.activeNetwork
        recentTest = if (network != null && active == network)
            RecentSpeed(network.networkHandle, now(), measurement.downloadMbps, measurement.uploadMbps)
        else null
    }
    private var window = Window.NOW
    private val node = NetScopeApi.builtInNodes.first { it.id == "cloud" }
    private fun allowed() = !Firewall.state.value.active && current.value.running

    fun markFirewallStopped() {
        stoppedFirewall = true
        viewModelScope.launch {
            Firewall.state.first { it.active }
            stoppedFirewall = false
        }
    }

    fun select(w: Window) {
        window = w
        current.update { it.copy(timeline = history.snapshot(now(),w)) }
    }

    fun stop(message: Int? = null) {
        if (!current.value.running) return
        session?.cancel()
        speedJob?.cancel()
        history.event(now(),if (Firewall.state.value.active) EventType.FIREWALL else EventType.STOP)
        current.update { it.copy(running=false,testing=false,health=Health.INACTIVE,scores=emptyMap(),
            message=message,timeline=history.snapshot(now(),window)) }
    }

    fun start(base: String) {
        if (Firewall.state.value.active || current.value.running) return
        current.value = LiveState(running=true, since=now(),timeline=history.snapshot(now(),window))
        history.event(now(),EventType.START)
        session = viewModelScope.launch {
            launch { Firewall.state.first { it.active }; stop(R.string.live_interrupted) }
            try { monitor(base) } catch (e: CancellationException) { throw e }
            catch (_: Exception) { stop(R.string.live_error) }
        }
    }

    fun test(mode: SpeedTestMode?) {
        if (!allowed() || current.value.testing || current.value.link.network == null || speedJob?.isCompleted == false) return
        history.event(now(),if (mode == null) EventType.QUICK else EventType.SPEED)
        current.update { it.copy(testing=true,progress=0f,message=null) }
        speedJob = viewModelScope.launch(start=CoroutineStart.LAZY) {
            try {
                val measured = if (mode == null) SpeedEngine.probeShortSpeed(node,524288,262144)
                else {
                    val owner = coroutineContext.job
                    val m = SpeedEngine.runSpeedTest(context,node,mode) { p ->
                        if (owner.isActive && allowed()) current.update { it.copy(progress=p.progress) }
                    }
                    ensureActive()
                    if (!allowed()) return@launch
                    SpeedEngine.saveHistory(context,m)
                    ExpressResult(m.downloadMbps,m.uploadMbps,m.bytesTransferred)
                }
                ensureActive()
                if (allowed()) {
                    result = measured
                    if (measured.downloadMbps == null || measured.uploadMbps == null)
                        current.update { it.copy(message=R.string.live_error) }
                }
            } catch (e: CancellationException) { throw e }
            catch (_: Exception) { current.update { it.copy(message=R.string.live_error) } }
            finally { if (speedJob == coroutineContext[Job]) current.update { it.copy(testing=false) } }
        }
        speedJob?.start()
    }

    private suspend fun monitor(base: String) = coroutineScope {
        var previous: LinkInfo? = null
        var net = DelayWindow()
        var router = DelayWindow()
        var routerSeen = false
        var misses = 0
        val reliability = ArrayDeque<Double>()
        var info: Job? = null
        var http: Job? = null
        var ttfb: Double? = null
        var nextHttp = 0L
        val primary = InetAddress.getByName("1.1.1.1")
        val backup = InetAddress.getByName("8.8.8.8")
        while (isActive && allowed()) {
            val tick = SystemClock.elapsedRealtime()
            val link = withContext(Dispatchers.IO) { context.readLink() }
            if (link.transport == NetworkCapabilities.TRANSPORT_VPN) {
                stop(R.string.live_vpn)
                return@coroutineScope
            }
            if (previous == null || previous.network != link.network || previous.gateway != link.gateway || previous.transport != link.transport) {
                if (previous != null) history.event(now(),EventType.NETWORK)
                previous = link
                info?.cancel()
                http?.cancel()
                speedJob?.cancel()
                current.update { it.copy(link=link,identity=null,testing=false,since=now(),scores=emptyMap(),importedSpeed=null) }
                routerSeen = false
                net = DelayWindow()
                router = DelayWindow()
                misses = 0
                reliability.clear()
                result = null
                val fresh = recentTest?.takeIf { it.validFor(link.network?.networkHandle, now()) }
                recentTest = fresh
                speedScore = fresh?.score
                speedAt = fresh?.measuredAt ?: 0L
                ttfb = null
                nextHttp = 0
                if (link.network != null && allowed()) info = launch {
                    val id = NetScopeApi.fetchIdentity(base, link.network).getOrNull()
                    ensureActive()
                    current.update { it.copy(identity=id) }
                }
            }
            val data = link.radio.toMutableMap()
            var health = Health.OFFLINE
            if (link.network != null && allowed()) {
                val gateway = link.gateway?.takeIf {
                    Build.VERSION.SDK_INT < 37 || context.checkSelfPermission(android.Manifest.permission.ACCESS_LOCAL_NETWORK) == android.content.pm.PackageManager.PERMISSION_GRANTED
                }
                val local = async(Dispatchers.IO) { gateway?.let { rtt(it,80) } }
                val remote = async(Dispatchers.IO) { rtt(if (misses >= 2 && misses % 2 == 0) backup else primary,443) }
                if (now() >= nextHttp && http?.isActive != true) {
                    nextHttp = now()+20
                    http = launch {
                        val ms = withContext(Dispatchers.IO) {
                            firstByte(URL(node.echoUrl))
                        }
                        ttfb = ms
                    }
                }
                val a = remote.await()
                val b = local.await()
                if (!allowed()) break
                if (context.getSystemService(ConnectivityManager::class.java)?.activeNetwork != link.network) continue
                if (b != null) routerSeen = true
                val internet = net.add(a)
                val lan = if (routerSeen && gateway != null) router.add(b) else null
                fun add(d: DelayStats, r: Metric, j: Metric, l: Metric, lag: Metric) {
                    d.rtt?.let { data[r]=it }
                    d.jitter?.let { data[j]=it }
                    d.lag?.let { data[lag]=it }
                    data[l]=d.loss
                }
                add(internet,Metric.INTERNET_RTT,Metric.INTERNET_JITTER,Metric.INTERNET_LOSS,Metric.INTERNET_LAG)
                if (lan != null) add(lan,Metric.ROUTER_RTT,Metric.ROUTER_JITTER,Metric.ROUTER_LOSS,Metric.ROUTER_LAG)
                ttfb?.let { data[Metric.TTFB]=it; ttfb=null }
                misses = if (a == null) misses+1 else 0
                val response = LiveScore.response(internet,lan)
                data[Metric.RESPONSE]=response
                health = when {
                    misses >= 3 && !link.validated -> Health.OFFLINE
                    misses >= 3 -> Health.UNRESPONSIVE
                    response < 65 -> Health.DEGRADED
                    else -> Health.ONLINE
                }
            }
            if (!allowed()) break
            val t = tick/1000
            result?.let { m ->
                m.downloadMbps?.let { data[Metric.DOWNLOAD]=it; data[Metric.DOWN_SCORE]=LiveScore.speed(it,250.0) }
                m.uploadMbps?.let { data[Metric.UPLOAD]=it; data[Metric.UP_SCORE]=LiveScore.speed(it,50.0) }
                if (m.downloadMbps != null && m.uploadMbps != null) {
                    recentTest = null
                    speedScore = LiveScore.combinedSpeed(m.downloadMbps, m.uploadMbps)
                    speedAt = t
                }
                result = null
            }
            if (t-speedAt >= 900) { speedScore=null; recentTest=null }
            speedScore?.let { data[Metric.SPEED]=it }
            reliability.addLast(when (health) { Health.ONLINE -> 100.0; Health.DEGRADED -> 50.0; else -> 0.0 })
            if (reliability.size > 60) reliability.removeFirst()
            val rel = reliability.average()
            data[Metric.RELIABILITY]=rel
            data[Metric.LIVE]=if (health == Health.OFFLINE || health == Health.UNRESPONSIVE) 0.0
                else LiveScore.total(data[Metric.RESPONSE] ?: 0.0,rel,speedScore)
            history.record(t,health,data,link.tags)
            current.update { it.copy(link=link,health=health,since=if (it.health == health) it.since else t,
                timeline=history.snapshot(t,window),scores=data,importedSpeed=recentTest) }
            delay((tick+1000-SystemClock.elapsedRealtime()).coerceAtLeast(1))
        }
    }
}



