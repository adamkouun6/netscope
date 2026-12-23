package uk.org.netscope

import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.withContext
import okhttp3.ConnectionSpec
import okhttp3.Dns
import okhttp3.MediaType.Companion.toMediaType
import okhttp3.OkHttpClient
import okhttp3.Request
import okhttp3.RequestBody.Companion.toRequestBody
import okhttp3.TlsVersion
import org.json.JSONArray
import org.json.JSONObject
import java.net.Inet4Address
import java.net.InetAddress
import java.net.URLEncoder
import java.util.concurrent.TimeUnit
import javax.net.ssl.SSLException

data class IpIdentity(
    val ip: String?,
    val family: Int?,
    val country: String?,
    val countryCode: String?,
    val city: String?,
    val region: String?,
    val asn: Int?,
    val isp: String?,
    val organization: String?,
    val ptr: String?,
    val riskLevel: String?,
    val isVpn: Boolean,
    val isProxy: Boolean,
    val isTor: Boolean,
    val isHosting: Boolean,
    val v4Probe: String?,
    val v6Probe: String?,
    val observedAt: String?
)

data class HostLookupInfo(
    val target: String,
    val ip: String?,
    val country: String?,
    val city: String?,
    val asn: Int?,
    val isp: String?,
    val organization: String?,
    val ptr: String?,
    val dnsRecords: List<String>,
    val registrar: String?,
    val riskLevel: String?
)

data class SpeedNode(
    val id: String,
    val name: String,
    val echoUrl: String,
    val downUrl: String,
    val upUrl: String
)

data class OutageItem(
    val title: String,
    val region: String,
    val severity: String,
    val detail: String
)

data class BackboneItem(
    val name: String,
    val status: String,
    val detail: String,
    /** Raw line state from the server: up, degraded, down or unknown. */
    val state: String = "unknown"
)

data class DnsPropRow(val resolver: String, val status: String, val ms: Int, val records: List<String>)
data class DnsPropSummary(val domain: String, val type: String, val consistent: Boolean, val rows: List<DnsPropRow>)

data class SiteInspectSummary(
    val target: String,
    val resolvedIp: String?,
    val httpStatus: Int?,
    val totalMs: Int,
    val server: String?,
    val tlsVersion: String?,
    val tlsIssuer: String?,
    val tlsDaysRemaining: Int?,
    val tlsAuthorized: Boolean
)

data class EmailAuditSummary(
    val domain: String,
    val mxStatus: String,
    val mxHosts: List<String>,
    val spfPresent: Boolean,
    val spfPolicy: String?,
    val dmarcPresent: Boolean,
    val dmarcPolicy: String?
)

data class DnsblSummary(val ip: String, val checked: Int, val listedCount: Int, val listedNames: List<String>)

data class ProviderRankItem(val provider: String, val downloadMbps: Double, val uploadMbps: Double, val samples: Int)

data class ServiceSignalTile(
    val name: String,
    val host: String,
    val downCount: Int?,
    val zbiyCount: Int?,
    val ooniOk: Int?,
    val ooniTotal: Int?,
    val points: List<Int>
)

data class ServiceSignalsData(
    val atMs: Long,
    val since: String,
    val tiles: List<ServiceSignalTile>
)

data class SpeedRankRow(
    val id: String,
    val name: String,
    val fixedTests: Int,
    val fixedDown: Double,
    val fixedUp: Double,
    val fixedPing: Double,
    val mobileTests: Int,
    val mobileDown: Double,
    val mobileUp: Double,
    val mobilePing: Double
)

data class SpeedAnalyticsDataset(
    val period: String,
    val areas: List<SpeedRankRow>,
    val cities: List<SpeedRankRow>,
    val world: List<SpeedRankRow>
)

data class OoklaProviderRow(
    val name: String,
    val score: Double,
    val downMbps: Double,
    val upMbps: Double,
    val pingMs: Double
)

data class OoklaProviderPlace(
    val city: String,
    val rows: List<OoklaProviderRow>
)

object NetScopeApi {
    private const val TIMEOUT_MS = 7_000
    private const val FILE_TIMEOUT_MS = 20_000
    private const val FILE_TTL_MS = 30 * 60_000L

    /** Interface language for messages produced here; set from the UI. */
    @Volatile var english: Boolean = false
    /** Disk cache for website datasets, set once from MainActivity. */
    @Volatile var cacheDir: java.io.File? = null

    private val userAgent: String
        get() = "NetScope-Android/${BuildConfig.VERSION_NAME} (Android ${android.os.Build.VERSION.RELEASE})"

    private fun t(uk: String, en: String) = if (english) en else uk

    private val memo = java.util.concurrent.ConcurrentHashMap<String, Pair<Long, String>>()
    private val staleUrls = java.util.concurrent.ConcurrentHashMap.newKeySet<String>()

    /** When a cached dataset was last fetched, and whether it is an offline copy. */
    fun freshness(url: String): Pair<Long, Boolean>? = memo[url]?.let { it.first to staleUrls.contains(url) }

    /** GET with an in-memory TTL, a disk copy and an offline fallback. */
    private fun cachedBody(url: String, ttlMs: Long = FILE_TTL_MS): String {
        val now = System.currentTimeMillis()
        memo[url]?.let { (at, body) -> if (now - at < ttlMs && !staleUrls.contains(url)) return body }
        val file = cacheDir?.let { java.io.File(it, "web-" + Integer.toHexString(url.hashCode()) + ".json") }
        try {
            val req = Request.Builder()
                .url(url)
                .header("Accept", "application/json")
                .header("User-Agent", userAgent)
                .get()
                .build()
            val (code, body) = executeRequest(req, fileClient)
            if (code !in 200..299) error(httpMessage(code))
            memo[url] = now to body
            staleUrls.remove(url)
            runCatching { file?.writeText(body) }
            return body
        } catch (e: Exception) {
            val stale = memo[url]?.second
                ?: file?.takeIf { it.exists() }?.let { f ->
                    runCatching { f.readText() }.getOrNull()?.also { memo[url] = f.lastModified() to it }
                }
            if (stale != null) {
                staleUrls.add(url)
                return stale
            }
            throw e
        }
    }

    private val uaCityNames = mapOf(
        "IEV" to "Київ", "LWO" to "Львів", "DNK" to "Дніпро", "ODS" to "Одеса",
        "HRK" to "Харків", "ZAP" to "Запоріжжя", "VIN" to "Вінниця", "IFO" to "Івано-Франківськ",
        "CWC" to "Чернівці", "UDJ" to "Ужгород", "POL" to "Полтава", "KHE" to "Херсон",
        "NLV" to "Миколаїв", "KGO" to "Кропивницький", "CKC" to "Черкаси", "RWN" to "Рівне",
        "TNL" to "Тернопіль", "HMJ" to "Хмельницький", "ZTR" to "Житомир", "CEJ" to "Чернігів",
        "UMY" to "Суми", "UCK" to "Луцьк"
    )

    val builtInNodes: List<SpeedNode> = listOf(
        SpeedNode(
            id = "cloud",
            name = "Інтернет · Cloudflare",
            echoUrl = "https://speed.cloudflare.com/__down?bytes=0",
            downUrl = "https://speed.cloudflare.com/__down?bytes=4194304",
            upUrl = "https://speed.cloudflare.com/__up"
        ),
        SpeedNode(
            id = "kyiv",
            name = "Київ · Hosting Ukraine",
            echoUrl = "https://speed.org.ua/?t=p",
            downUrl = "https://speed.org.ua/?t=d",
            upUrl = "https://speed.org.ua/?t=u"
        ),
        SpeedNode(
            id = "fra",
            name = "Франкфурт · Clouvider",
            echoUrl = "https://fra.speedtest.clouvider.net/backend/empty.php?cors=true",
            downUrl = "https://fra.speedtest.clouvider.net/backend/garbage.php?cors=true&ckSize=4",
            upUrl = "https://fra.speedtest.clouvider.net/backend/empty.php?cors=true"
        ),
        SpeedNode(
            id = "ams",
            name = "Амстердам · Clouvider",
            echoUrl = "https://ams.speedtest.clouvider.net/backend/empty.php?cors=true",
            downUrl = "https://ams.speedtest.clouvider.net/backend/garbage.php?cors=true&ckSize=4",
            upUrl = "https://ams.speedtest.clouvider.net/backend/empty.php?cors=true"
        )
    )

    private val primaryClient: OkHttpClient by lazy {
        OkHttpClient.Builder()
            .connectTimeout(TIMEOUT_MS.toLong(), TimeUnit.MILLISECONDS)
            .readTimeout(TIMEOUT_MS.toLong(), TimeUnit.MILLISECONDS)
            .writeTimeout(TIMEOUT_MS.toLong(), TimeUnit.MILLISECONDS)
            .retryOnConnectionFailure(true)
            .build()
    }

    // Datasets of 85-120 KB need more time on weak mobile links; traceroute takes up to 22 s.
    private val fileClient: OkHttpClient by lazy {
        primaryClient.newBuilder()
            .readTimeout(FILE_TIMEOUT_MS.toLong(), TimeUnit.MILLISECONDS)
            .callTimeout(25_000L, TimeUnit.MILLISECONDS)
            .build()
    }

    // Fallback client: forces TLS 1.2 + IPv4-first if an edge/middlebox triggers TLS 1.3 alert 80.
    private val compatClient: OkHttpClient by lazy {
        val tls12 = ConnectionSpec.Builder(ConnectionSpec.MODERN_TLS)
            .tlsVersions(TlsVersion.TLS_1_2)
            .build()
        val ipv4First = object : Dns {
            override fun lookup(hostname: String): List<InetAddress> {
                val all = Dns.SYSTEM.lookup(hostname)
                val v4 = all.filterIsInstance<Inet4Address>()
                return if (v4.isNotEmpty()) v4 else all
            }
        }
        OkHttpClient.Builder()
            .connectionSpecs(listOf(tls12))
            .dns(ipv4First)
            .connectTimeout(TIMEOUT_MS.toLong(), TimeUnit.MILLISECONDS)
            .readTimeout(TIMEOUT_MS.toLong(), TimeUnit.MILLISECONDS)
            .writeTimeout(TIMEOUT_MS.toLong(), TimeUnit.MILLISECONDS)
            .build()
    }

    private fun friendlyError(e: Exception): String {
        val msg = e.message.orEmpty()
        return when {
            e is SSLException || msg.contains("SSL", ignoreCase = true) || msg.contains("TLS", ignoreCase = true) ->
                t("Помилка захищеного TLS-з’єднання з сервером. Перевірте мережу або адресу сервера.",
                    "Secure TLS connection to the server failed. Check the network or the server address.")
            msg.contains("Unable to resolve host", ignoreCase = true) ->
                t("Не вдалося знайти сервер (помилка DNS).", "Could not find the server (DNS error).")
            msg.contains("timed out", ignoreCase = true) || msg.contains("timeout", ignoreCase = true) ->
                t("Сервер не відповів вчасно (тайм-аут).", "The server did not respond in time.")
            else -> t("Немає зв’язку із сервером.", "No connection to the server.")
        }
    }

    // Retry with TLS 1.2 only for protocol alerts from middleboxes, never for certificate failures.
    private fun isProtocolAlert(e: SSLException): Boolean {
        if (e is javax.net.ssl.SSLPeerUnverifiedException) return false
        var c: Throwable? = e
        while (c != null) {
            if (c is java.security.cert.CertificateException) return false
            c = c.cause
        }
        return true
    }

    /** Maps an HTTP status to a short message in the interface language. */
    private fun httpMessage(code: Int): String = when (code) {
        403 -> t("Доступ до цієї перевірки обмежено на сервері.", "This check is restricted on the server.")
        404 -> t("Дані на сервері не знайдено.", "Data not found on the server.")
        429 -> t("Забагато запитів. Спробуйте за хвилину.", "Too many requests. Try again in a minute.")
        in 500..599 -> t("Сервер NetScope тимчасово недоступний.", "NetScope server is temporarily unavailable.")
        else -> "HTTP $code"
    }

    // LTE can stay connected after Wi-Fi takes over. Do not reuse its HTTP/2
    // connection or resolver when reading the new network's public identity.
    private fun OkHttpClient.onNetwork(network: android.net.Network?): OkHttpClient {
        if (network == null) return this
        return newBuilder().socketFactory(network.socketFactory)
            .dns(object : Dns {
                override fun lookup(hostname: String) = network.getAllByName(hostname).toList()
            }).build()
    }

    private fun executeRequest(request: Request, client: OkHttpClient = primaryClient,
                               network: android.net.Network? = null): Pair<Int, String> {
        val response = try {
            client.onNetwork(network).newCall(request).execute()
        } catch (e: SSLException) {
            if (!isProtocolAlert(e)) error(friendlyError(e))
            try {
                compatClient.onNetwork(network).newCall(request).execute()
            } catch (e2: Exception) {
                error(friendlyError(e2))
            }
        } catch (e: Exception) {
            error(friendlyError(e))
        }
        response.use { res ->
            return res.code to (res.body?.string().orEmpty())
        }
    }

    private fun httpGetJson(url: String, network: android.net.Network? = null): JSONObject {
        val req = Request.Builder()
            .url(url)
            .header("Accept", "application/json")
            .header("User-Agent", userAgent)
            .get()
            .build()
        val (code, body) = executeRequest(req, network = network)
        if (code !in 200..299) {
            val err = runCatching { JSONObject(body).optString("error") }.getOrNull()
            // Server messages are Ukrainian; English UI gets a mapped message instead.
            error(err?.takeIf { it.isNotBlank() && !english } ?: httpMessage(code))
        }
        return JSONObject(body)
    }

    suspend fun fetchIdentity(baseUrl: String, network: android.net.Network? = null): Result<IpIdentity> = withContext(Dispatchers.IO) {
        runCatching {
            val root = try {
                httpGetJson("$baseUrl/api/identity", network)
            } catch (_: Exception) {
                httpGetJson("$baseUrl/api/ip", network)
            }
            val privacy = root.optJSONObject("privacy")
            val probes = root.optJSONObject("probes")
            IpIdentity(
                ip = root.optString("ip").takeIf { it.isNotBlank() && it != "null" },
                family = root.optInt("family", 0).takeIf { it == 4 || it == 6 },
                country = root.optString("country").takeIf { it.isNotBlank() && it != "null" },
                countryCode = root.optString("countryCode").takeIf { it.isNotBlank() && it != "null" },
                city = root.optString("city").takeIf { it.isNotBlank() && it != "null" },
                region = root.optString("region").takeIf { it.isNotBlank() && it != "null" },
                asn = root.optInt("asn", 0).takeIf { it > 0 },
                isp = root.optString("isp").takeIf { it.isNotBlank() && it != "null" },
                organization = root.optString("organization").takeIf { it.isNotBlank() && it != "null" },
                ptr = root.optString("ptr").takeIf { it.isNotBlank() && it != "null" },
                riskLevel = privacy?.optString("riskLevel")?.takeIf { it.isNotBlank() },
                isVpn = privacy?.optBoolean("isVpn", false) ?: false,
                isProxy = privacy?.optBoolean("isProxy", false) ?: false,
                isTor = privacy?.optBoolean("isTor", false) ?: false,
                isHosting = privacy?.optBoolean("isHosting", false) ?: false,
                v4Probe = probes?.optString("v4")?.takeIf { it.isNotBlank() && it != "null" },
                v6Probe = probes?.optString("v6")?.takeIf { it.isNotBlank() && it != "null" },
                observedAt = root.optString("observedAt").takeIf { it.isNotBlank() && it != "null" }
            )
        }
    }

    suspend fun lookupHost(baseUrl: String, rawTarget: String): Result<HostLookupInfo> = withContext(Dispatchers.IO) {
        runCatching {
            val target = rawTarget.trim()
            require(target.isNotEmpty()) { "Введіть IP або домен" }
            val enc = URLEncoder.encode(target, "UTF-8")
            val root = httpGetJson("$baseUrl/api/ip-lookup?target=$enc")
            val profile = root.optJSONObject("profile") ?: root
            val privacy = profile.optJSONObject("privacy")

            val dnsList = mutableListOf<String>()
            val isIp = target.all { it in '0'..'9' || it == '.' || it == ':' || it in 'a'..'f' || it in 'A'..'F' }
            if (!isIp) {
                runCatching {
                    val dnsJson = httpGetJson("$baseUrl/api/dns?name=$enc&type=A")
                    val queries = dnsJson.optJSONArray("queries") ?: JSONArray()
                    for (i in 0 until queries.length()) {
                        val q = queries.optJSONObject(i) ?: continue
                        val type = q.optString("type")
                        val recs = q.optJSONArray("records") ?: continue
                        for (j in 0 until recs.length()) {
                            val r = recs.optJSONObject(j) ?: continue
                            dnsList.add("$type: ${r.optString("data")}")
                        }
                    }
                }
            }
            val registrar = runCatching {
                httpGetJson("$baseUrl/api/rdap?name=$enc").optString("registrar")
                    .takeIf { it.isNotBlank() && it != "null" }
            }.getOrNull()

            HostLookupInfo(
                target = target,
                ip = profile.optString("ip").takeIf { it.isNotBlank() && it != "null" },
                country = profile.optString("country").takeIf { it.isNotBlank() && it != "null" },
                city = profile.optString("city").takeIf { it.isNotBlank() && it != "null" },
                asn = profile.optInt("asn", 0).takeIf { it > 0 },
                isp = profile.optString("isp").takeIf { it.isNotBlank() && it != "null" },
                organization = profile.optString("organization").takeIf { it.isNotBlank() && it != "null" },
                ptr = profile.optString("ptr").takeIf { it.isNotBlank() && it != "null" },
                dnsRecords = dnsList.take(12),
                registrar = registrar,
                riskLevel = privacy?.optString("riskLevel")?.takeIf { it.isNotBlank() }
            )
        }
    }

    /** Rejects non-HTTPS, private/loopback IP literals, credentials in URLs, and optionally restricts host suffix. */
    internal fun isSafeEndpointUrl(raw: String?, allowedHost: String? = null): Boolean {
        if (raw.isNullOrBlank()) return false
        val uri = runCatching { java.net.URI(raw.trim()) }.getOrNull() ?: return false
        if (!uri.scheme.equals("https", ignoreCase = true) || !uri.userInfo.isNullOrEmpty()) return false
        val host = uri.host?.lowercase(java.util.Locale.ROOT)?.trimEnd('.') ?: return false
        if (host.isEmpty() || host == "localhost" || host.endsWith(".local") || host.endsWith(".internal")) return false
        val cleanHost = host.removePrefix("[").removeSuffix("]")
        val isIpLiteral = cleanHost.all { it in '0'..'9' || it == '.' } || ':' in cleanHost
        if (isIpLiteral) {
            val addr = runCatching { InetAddress.getByName(cleanHost) }.getOrNull() ?: return false
            if (addr.isAnyLocalAddress || addr.isLoopbackAddress || addr.isLinkLocalAddress ||
                addr.isSiteLocalAddress || addr.isMulticastAddress) return false
            val bytes = addr.address
            if (bytes.size == 4) {
                val b0 = bytes[0].toInt() and 0xFF
                val b1 = bytes[1].toInt() and 0xFF
                // Block 0.0.0.0/8, 100.64.0.0/10 (CGNAT), 127.0.0.0/8, 169.254.0.0/16, 10/8, 172.16/12, 192.168/16
                if (b0 == 0 || b0 == 10 || b0 == 127 || (b0 == 100 && b1 in 64..127) ||
                    (b0 == 169 && b1 == 254) || (b0 == 172 && b1 in 16..31) || (b0 == 192 && b1 == 168)) return false
            } else if (bytes.size == 16 && (bytes[0].toInt() and 0xFE) == 0xFC) return false // IPv6 ULA fc00::/7
        }
        if (allowedHost != null) {
            val expected = allowedHost.lowercase(java.util.Locale.ROOT).trimEnd('.')
            if (host != expected && !host.endsWith(".$expected")) return false
        }
        return true
    }

    private fun hostOf(url: String): String? = runCatching { java.net.URI(url).host?.lowercase(java.util.Locale.ROOT) }.getOrNull()

    suspend fun fetchSpeedNodes(baseUrl: String): List<SpeedNode> = withContext(Dispatchers.IO) {
        runCatching {
            val root = httpGetJson("$baseUrl/api/speed-config")
            val arr = root.optJSONArray("nodes") ?: return@runCatching builtInNodes
            val parsed = mutableListOf<SpeedNode>()
            for (i in 0 until arr.length()) {
                val obj = arr.optJSONObject(i) ?: continue
                val ep = obj.optJSONObject("endpoints") ?: continue
                val echo = ep.optString("echo")
                val down = ep.optString("down")
                val up = ep.optString("up")
                if (isSafeEndpointUrl(echo) && isSafeEndpointUrl(down) && isSafeEndpointUrl(up)) {
                    parsed.add(
                        SpeedNode(
                            id = obj.optString("id"),
                            name = obj.optString("name", obj.optString("id")),
                            echoUrl = echo,
                            downUrl = down,
                            upUrl = up
                        )
                    )
                }
            }
            parsed.ifEmpty { builtInNodes }
        }.getOrDefault(builtInNodes)
    }

    suspend fun fetchOutages(baseUrl: String): Result<List<OutageItem>> = withContext(Dispatchers.IO) {
        runCatching {
            val root = httpGetJson("$baseUrl/api/outages")
            val items = mutableListOf<OutageItem>()
            val feeds = root.optJSONArray("feeds")
            if (feeds != null) {
                for (f in 0 until feeds.length()) {
                    val feed = feeds.optJSONObject(f) ?: continue
                    val feedName = feed.optString("name", "Feed")
                    val events = feed.optJSONArray("events") ?: continue
                    for (e in 0 until events.length().coerceAtMost(8)) {
                        val ev = events.optJSONObject(e) ?: continue
                        val atMs = ev.optLong("at", 0L)
                        val timeStr = if (atMs > 0L) {
                            android.text.format.DateFormat.format("dd.MM HH:mm", atMs).toString()
                        } else ""
                        items.add(
                            OutageItem(
                                title = ev.optString("title", "Подія"),
                                region = feedName,
                                severity = ev.optString("state", "info"),
                                detail = listOfNotNull(
                                    ev.optString("state").takeIf { it.isNotBlank() },
                                    timeStr.takeIf { it.isNotBlank() }
                                ).joinToString(" • ")
                            )
                        )
                    }
                }
            }
            items
        }
    }

    suspend fun fetchBackbone(baseUrl: String): Result<List<BackboneItem>> = withContext(Dispatchers.IO) {
        runCatching {
            val root = httpGetJson("$baseUrl/api/backbone?line=ukraine")
            val out = mutableListOf<BackboneItem>()
            val arr = root.optJSONArray("lines") ?: JSONArray()
            for (i in 0 until arr.length().coerceAtMost(24)) {
                val obj = arr.optJSONObject(i) ?: continue
                val aCode = obj.optString("a")
                val bCode = obj.optString("b")
                val routeName = if (aCode.isNotBlank() && bCode.isNotBlank()) {
                    "${uaCityNames[aCode] ?: aCode} ↔ ${uaCityNames[bCode] ?: bCode}"
                } else obj.optString("id", "Магістраль")
                val rtt = if (obj.has("rtt") && !obj.isNull("rtt")) obj.optDouble("rtt", -1.0) else -1.0
                val state = obj.optString("state", "unknown")
                val statusLabel = when {
                    rtt > 0.0 -> "${"%.1f".format(java.util.Locale.US, rtt)} ms"
                    state == "up" -> "UP"
                    state == "degraded" -> "DEGRADED"
                    state == "down" -> "DOWN"
                    else -> "RTT —"
                }
                val cap = if (obj.has("capacity") && !obj.isNull("capacity")) "${obj.optInt("capacity")} Gbps" else null
                val load = obj.optString("load").takeIf { it.isNotBlank() && it != "null" }?.let { "Load $it%" }
                out.add(
                    BackboneItem(
                        name = routeName,
                        status = statusLabel,
                        detail = listOfNotNull(cap, load).joinToString(" • "),
                        state = state
                    )
                )
            }
            out
        }
    }

    suspend fun fetchDnsPropagation(baseUrl: String, domain: String, type: String = "A"): Result<DnsPropSummary> = withContext(Dispatchers.IO) {
        runCatching {
            val enc = URLEncoder.encode(domain.trim(), "UTF-8")
            val root = httpGetJson("$baseUrl/api/dns-propagation?name=$enc&type=$type")
            val arr = root.optJSONArray("results") ?: JSONArray()
            val rows = mutableListOf<DnsPropRow>()
            for (i in 0 until arr.length()) {
                val o = arr.optJSONObject(i) ?: continue
                val recsArr = o.optJSONArray("records") ?: JSONArray()
                val recs = List(recsArr.length()) { recsArr.optString(it) }
                rows.add(DnsPropRow(o.optString("resolver"), o.optString("status"), o.optInt("ms"), recs))
            }
            DnsPropSummary(root.optString("domain", domain), root.optString("type", type), root.optBoolean("consistent", false), rows)
        }
    }

    suspend fun inspectSite(baseUrl: String, target: String): Result<SiteInspectSummary> = withContext(Dispatchers.IO) {
        runCatching {
            val enc = URLEncoder.encode(target.trim(), "UTF-8")
            val root = httpGetJson("$baseUrl/api/site-inspect?target=$enc")
            val tls = root.optJSONObject("tls")
            SiteInspectSummary(
                target = root.optString("target", target),
                resolvedIp = root.optString("resolvedIp").takeIf { it.isNotBlank() && it != "null" },
                httpStatus = root.optInt("httpStatus", 0).takeIf { it > 0 },
                totalMs = root.optInt("totalMs", 0),
                server = root.optString("server").takeIf { it.isNotBlank() && it != "null" },
                tlsVersion = tls?.optString("version")?.takeIf { it.isNotBlank() && it != "null" },
                tlsIssuer = tls?.optString("issuer")?.takeIf { it.isNotBlank() && it != "null" },
                tlsDaysRemaining = if (tls != null && tls.has("daysRemaining") && !tls.isNull("daysRemaining")) tls.optInt("daysRemaining") else null,
                tlsAuthorized = tls?.optBoolean("authorized", false) ?: false
            )
        }
    }

    suspend fun fetchEmailAudit(baseUrl: String, domain: String): Result<EmailAuditSummary> = withContext(Dispatchers.IO) {
        runCatching {
            val enc = URLEncoder.encode(domain.trim(), "UTF-8")
            val root = httpGetJson("$baseUrl/api/email-audit?name=$enc")
            val mxArr = root.optJSONArray("mx") ?: JSONArray()
            val mxHosts = mutableListOf<String>()
            for (i in 0 until mxArr.length()) {
                val m = mxArr.optJSONObject(i) ?: continue
                mxHosts.add("${m.optInt("priority")} ${m.optString("exchange")}")
            }
            val spf = root.optJSONObject("spf")
            val dmarc = root.optJSONObject("dmarc")
            EmailAuditSummary(
                domain = root.optString("domain", domain),
                mxStatus = root.optString("mxStatus", "unknown"),
                mxHosts = mxHosts,
                spfPresent = spf?.optBoolean("present", false) ?: false,
                spfPolicy = spf?.optString("policy")?.takeIf { it.isNotBlank() && it != "null" },
                dmarcPresent = dmarc?.optBoolean("present", false) ?: false,
                dmarcPolicy = dmarc?.optString("policy")?.takeIf { it.isNotBlank() && it != "null" }
            )
        }
    }

    suspend fun checkDnsbl(baseUrl: String, ip: String): Result<DnsblSummary> = withContext(Dispatchers.IO) {
        runCatching {
            val enc = URLEncoder.encode(ip.trim(), "UTF-8")
            val root = httpGetJson("$baseUrl/api/dnsbl?ip=$enc")
            val items = root.optJSONArray("items") ?: JSONArray()
            val listed = mutableListOf<String>()
            for (i in 0 until items.length()) {
                val it = items.optJSONObject(i) ?: continue
                if (it.optBoolean("listed", false)) listed.add(it.optString("list"))
            }
            DnsblSummary(root.optString("ip", ip), root.optInt("checked", 0), root.optInt("listedCount", listed.size), listed)
        }
    }

    suspend fun fetchSpeedCommunity(baseUrl: String): Result<List<ProviderRankItem>> = withContext(Dispatchers.IO) {
        runCatching {
            val root = httpGetJson("$baseUrl/api/speed-community")
            val arr = root.optJSONArray("rows")
                ?: root.optJSONArray("providers")
                ?: root.optJSONArray("items")
                ?: JSONArray()
            val out = mutableListOf<ProviderRankItem>()
            for (i in 0 until arr.length().coerceAtMost(15)) {
                val o = arr.optJSONObject(i) ?: continue
                val name = o.optString("name", o.optString("isp", "ISP"))
                val city = o.optString("city").takeIf { it.isNotBlank() && it != "null" }
                val label = if (city != null) "$name ($city)" else name
                out.add(
                    ProviderRankItem(
                        provider = label,
                        downloadMbps = o.optDouble("download", 0.0),
                        uploadMbps = o.optDouble("upload", 0.0),
                        samples = o.optInt("count", o.optInt("samples", 0))
                    )
                )
            }
            out
        }
    }

    suspend fun submitSpeedCommunity(baseUrl: String, m: SpeedMeasurement): Result<String> = withContext(Dispatchers.IO) {
        runCatching {
            val payload = JSONObject().apply {
                put("consent", true)
                put("mobile", m.radio.isCellular)
                put("serverId", m.nodeId)
                put("download", m.downloadMbps)
                put("upload", m.uploadMbps)
            }.toString()
            val req = Request.Builder()
                .url("$baseUrl/api/speed-community")
                .header("Accept", "application/json")
                .header("User-Agent", userAgent)
                .post(payload.toRequestBody("application/json; charset=utf-8".toMediaType()))
                .build()
            val (code, body) = executeRequest(req)
            if (code == 429) error(t("Сьогоднішній вимір уже в рейтингу.", "Today's result is already in the ranking."))
            if (code == 422) error(t("Рейтинг приймає лише виміри з України з відомим містом і провайдером.",
                "The ranking accepts only measurements from Ukraine with a known city and ISP."))
            if (code !in 200..299) {
                val err = runCatching { JSONObject(body).optString("error") }.getOrNull()
                error(err?.takeIf { it.isNotBlank() && !english } ?: httpMessage(code))
            }
            t("Надіслано до рейтингу NetScope", "Sent to the NetScope ranking")
        }
    }

    suspend fun probeFamily(url: String?, family: Int, baseUrl: String = UserSettings.DEFAULT_API_BASE): String? = withContext(Dispatchers.IO) {
        val allowed = hostOf(baseUrl) ?: "netscope.org.uk"
        if (!isSafeEndpointUrl(url, allowedHost = allowed)) return@withContext null
        runCatching {
            val root = httpGetJson(url!!)
            if (root.optInt("family") == family) root.optString("ip").takeIf { it.isNotBlank() && it != "null" } else null
        }.getOrNull()
    }

    suspend fun fetchMacVendor(baseUrl: String, mac: String): Result<Pair<String, String?>> = withContext(Dispatchers.IO) {
        runCatching {
            val enc = URLEncoder.encode(mac.trim(), "UTF-8")
            val root = httpGetJson("$baseUrl/api/mac?address=$enc")
            val prefix = root.optString("prefix", mac.trim())
            val vendor = root.optString("vendor").takeIf { it.isNotBlank() && it != "null" }
            prefix to vendor
        }
    }

    suspend fun checkDomainDns(baseUrl: String, domain: String): Result<Boolean?> = withContext(Dispatchers.IO) {
        runCatching {
            val host = domain.trim().lowercase(java.util.Locale.ROOT).removeSuffix(".")
            val enc = URLEncoder.encode(host, "UTF-8")
            val a = runCatching { httpGetJson("$baseUrl/api/dns?name=$enc&type=A") }.getOrNull()
            val aaaa = runCatching { httpGetJson("$baseUrl/api/dns?name=$enc&type=AAAA") }.getOrNull()
            val queries = listOfNotNull(a, aaaa).flatMap { json ->
                val arr = json.optJSONArray("queries") ?: JSONArray()
                List(arr.length()) { arr.optJSONObject(it) }.filterNotNull()
            }
            val found = queries.any { q ->
                val recs = q.optJSONArray("records") ?: JSONArray()
                (0 until recs.length()).any { idx ->
                    val t = recs.optJSONObject(idx)?.optInt("type", 0) ?: 0
                    t == 1 || t == 28
                }
            }
            when {
                found -> true
                queries.isNotEmpty() && queries.all { it.optString("status") in setOf("NODATA", "NXDOMAIN") } -> false
                else -> null
            }
        }
    }

    suspend fun fetchServiceSignals(baseUrl: String): Result<ServiceSignalsData> = withContext(Dispatchers.IO) {
        runCatching {
            val root = httpGetJson("$baseUrl/api/service-signals")
            val atMs = root.optLong("at", System.currentTimeMillis())
            val since = root.optString("since", "")
            val reportsArr = root.optJSONArray("reports") ?: JSONArray()
            val probesObj = root.optJSONObject("probes") ?: JSONObject()

            val byName = LinkedHashMap<String, MutableMap<String, Any?>>()
            for (i in 0 until reportsArr.length()) {
                val r = reportsArr.optJSONObject(i) ?: continue
                val name = r.optString("name").takeIf { it.isNotBlank() } ?: continue
                val source = r.optString("source")
                val entry = byName.getOrPut(name) { mutableMapOf("name" to name) }
                val count = if (r.has("count") && !r.isNull("count")) r.optInt("count") else null
                if (source == "down") entry["down"] = count
                if (source == "zbiy") entry["zbiy"] = count
                val ptsArr = r.optJSONArray("points")
                if (ptsArr != null && ptsArr.length() > 0 && entry["points"] == null) {
                    entry["points"] = List(ptsArr.length()) { ptsArr.optInt(it, 0) }
                }
            }

            val hostByService = mapOf(
                "Дія" to "diia.gov.ua", "Приват24" to "next.privat24.ua", "Ощадбанк" to "oschadbank.ua",
                "Монобанк" to "monobank.ua", "Київстар" to "kyivstar.ua", "Vodafone" to "vodafone.ua",
                "lifecell" to "lifecell.ua", "Нова пошта" to "novaposhta.ua", "Укрзалізниця" to "uz.gov.ua",
                "YouTube" to "youtube.com", "Telegram" to "telegram.org", "Instagram" to "instagram.com",
                "TikTok" to "tiktok.com", "WhatsApp" to "whatsapp.com", "Discord" to "discord.com",
                "ChatGPT" to "chatgpt.com", "Google" to "google.com", "Cloudflare" to "cloudflare.com",
                "Steam" to "store.steampowered.com", "OLX" to "olx.ua", "Rozetka" to "rozetka.com.ua"
            )

            val tiles = byName.values.map { entry ->
                val name = entry["name"] as String
                val host = hostByService[name] ?: ""
                var ooniOk: Int? = null
                var ooniTotal: Int? = null
                if (host.isNotBlank()) {
                    val arr = probesObj.optJSONArray(host)
                    if (arr != null) {
                        for (j in 0 until arr.length()) {
                            val row = arr.optJSONObject(j) ?: continue
                            if (row.optString("cc") == "UA") {
                                ooniOk = row.optInt("ok")
                                ooniTotal = row.optInt("total")
                                break
                            }
                        }
                    }
                }
                @Suppress("UNCHECKED_CAST")
                ServiceSignalTile(
                    name = name,
                    host = host,
                    downCount = entry["down"] as? Int,
                    zbiyCount = entry["zbiy"] as? Int,
                    ooniOk = ooniOk,
                    ooniTotal = ooniTotal,
                    points = (entry["points"] as? List<Int>) ?: emptyList()
                )
            }.sortedByDescending { (it.downCount ?: 0) + (it.zbiyCount ?: 0) }

            ServiceSignalsData(atMs, since, tiles)
        }
    }

    suspend fun fetchSpeedAnalytics(baseUrl: String): Result<SpeedAnalyticsDataset> = withContext(Dispatchers.IO) {
        runCatching {
            val root = JSONObject(cachedBody("$baseUrl/analytics/speed.json"))
            fun parseList(key: String): List<SpeedRankRow> {
                val arr = root.optJSONArray(key) ?: return emptyList()
                return List(arr.length()) { i ->
                    val o = arr.optJSONObject(i) ?: return@List null
                    val f = o.optJSONArray("fixed")
                    val m = o.optJSONArray("mobile")
                    SpeedRankRow(
                        id = o.optString("id"),
                        name = o.optString("name"),
                        fixedTests = f?.optInt(0, 0) ?: 0,
                        fixedDown = f?.optDouble(1, 0.0) ?: 0.0,
                        fixedUp = f?.optDouble(2, 0.0) ?: 0.0,
                        fixedPing = f?.optDouble(3, 0.0) ?: 0.0,
                        mobileTests = m?.optInt(0, 0) ?: 0,
                        mobileDown = m?.optDouble(1, 0.0) ?: 0.0,
                        mobileUp = m?.optDouble(2, 0.0) ?: 0.0,
                        mobilePing = m?.optDouble(3, 0.0) ?: 0.0
                    )
                }.filterNotNull()
            }
            SpeedAnalyticsDataset(
                period = root.optString("period", ""),
                areas = parseList("areas"),
                cities = parseList("cities"),
                world = parseList("world")
            )
        }
    }

    suspend fun fetchProvidersAnalytics(baseUrl: String): Result<List<OoklaProviderPlace>> = withContext(Dispatchers.IO) {
        runCatching {
            val arr = JSONArray(cachedBody("$baseUrl/analytics/providers.json"))
            List(arr.length()) { i ->
                val o = arr.optJSONObject(i) ?: return@List null
                val city = o.optString("name", o.optString("city", ""))
                val items = o.optJSONArray("providers") ?: o.optJSONArray("rows") ?: JSONArray()
                val rows = List(items.length()) { j ->
                    val p = items.optJSONObject(j) ?: return@List null
                    OoklaProviderRow(
                        name = p.optString("name", p.optString("provider", "ISP")),
                        score = p.optDouble("score", 0.0),
                        downMbps = p.optDouble("down", p.optDouble("download", 0.0)),
                        upMbps = p.optDouble("up", p.optDouble("upload", 0.0)),
                        pingMs = p.optDouble("ping", p.optDouble("latency", 0.0))
                    )
                }.filterNotNull()
                OoklaProviderPlace(city, rows)
            }.filterNotNull()
        }
    }

    suspend fun fetchTableAnalytics(baseUrl: String, key: String): Result<List<List<String>>> = withContext(Dispatchers.IO) {
        runCatching {
            val arr = JSONArray(cachedBody("$baseUrl/analytics/$key.json"))
            List(arr.length()) { i ->
                val row = arr.optJSONArray(i) ?: return@List emptyList()
                List(row.length()) { j ->
                    val v = row.opt(j)
                    if (v == null || v == JSONObject.NULL) "—" else v.toString()
                }
            }.filter { it.isNotEmpty() }
        }
    }
}
