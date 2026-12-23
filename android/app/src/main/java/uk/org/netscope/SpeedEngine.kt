package uk.org.netscope

import androidx.core.content.edit

import android.content.Context
import kotlinx.coroutines.*
import org.json.JSONArray
import org.json.JSONObject
import java.net.HttpURLConnection
import java.net.URL
import java.util.concurrent.atomic.AtomicInteger
import java.util.concurrent.atomic.AtomicLong
import kotlin.math.abs
import kotlin.math.roundToInt

// SpeedTestMode lives in SpeedPlan.kt (pure, unit-tested).

data class SpeedMeasurement(
    val timestamp: Long,
    val nodeId: String,
    val nodeName: String,
    val mode: SpeedTestMode,
    val idleMs: Double?,
    val jitterMs: Double?,
    val downloadMbps: Double,
    val uploadMbps: Double,
    val loadedLatencyMs: Double?,
    val grade: String?,
    val score: Int?,
    val bytesTransferred: Long,
    val radio: RadioSnapshot,
    val radioVerdict: String
)

data class SpeedProgress(
    val phase: String,
    val currentMbps: Double = 0.0,
    val idleMs: Double? = null,
    val jitterMs: Double? = null,
    val progress: Float = 0f,
    val bytesTransferred: Long = 0L
)

data class ExpressResult(
    val downloadMbps: Double?,
    val uploadMbps: Double?,
    val bytesTransferred: Long
)

data class ChronoPoint(
    val atMs: Long,
    val latencyMs: Double?,
    val downMbps: Double? = null,
    val upMbps: Double? = null
)

data class NodeRanking(
    val node: SpeedNode,
    val pingMs: Double?,
    val downMbps: Double? = null,
    val upMbps: Double? = null
)

data class StabilityResult(
    val nodeName: String,
    val sent: Int,
    val received: Int,
    val lossPercent: Double,
    val minMs: Double?,
    val medianMs: Double?,
    val maxMs: Double?,
    val jitterMs: Double?,
    val samples: List<Double?>
)

internal class ByteBudget(bytes: Long) {
    private val left = AtomicLong(bytes)
    fun claim(max: Int): Int {
        while (true) {
            val remaining = left.get()
            val n = minOf(remaining, max.toLong()).toInt()
            if (left.compareAndSet(remaining, remaining - n)) return n
        }
    }
    fun refund(bytes: Int) { left.addAndGet(bytes.toLong()) }
}

object SpeedEngine {
    private const val MIB = 1024L * 1024L

    fun median(values: List<Double>): Double? {
        if (values.isEmpty()) return null
        val sorted = values.sorted()
        val mid = sorted.size / 2
        return if (sorted.size % 2 == 1) sorted[mid] else (sorted[mid - 1] + sorted[mid]) / 2.0
    }

    fun computeGrade(idleMs: Double?, loadedMs: Double?): String? {
        if (idleMs == null || loadedMs == null) return null
        val increase = loadedMs - idleMs
        val thresholds = listOf(5.0, 30.0, 60.0, 200.0, 400.0)
        val grades = listOf("A+", "A", "B", "C", "D", "F")
        return grades[thresholds.count { increase >= it }]
    }

    fun computeScore(downloadMbps: Double, uploadMbps: Double, idleMs: Double?, jitterMs: Double?, loadedMs: Double?): Int? {
        if (idleMs == null || jitterMs == null || loadedMs == null) return null
        fun clamp(v: Double) = v.coerceIn(0.0, 1.0)
        val s = 25.0 * clamp(downloadMbps / 100.0) +
            15.0 * clamp(uploadMbps / 25.0) +
            20.0 * clamp(1.0 - idleMs / 200.0) +
            15.0 * clamp(1.0 - jitterMs / 50.0) +
            15.0 * clamp(1.0 - (loadedMs - idleMs) / 200.0) +
            10.0
        return s.roundToInt().coerceIn(0, 100)
    }

    private fun withNonce(url: String) = "$url${if ('?' in url) '&' else '?'}r=${System.nanoTime()}"

    private fun connect(url: String, method: String, timeoutMs: Int): HttpURLConnection =
        (URL(url).openConnection() as HttpURLConnection).apply {
            requestMethod = method
            connectTimeout = minOf(6000, timeoutMs)
            readTimeout = timeoutMs
            useCaches = false
            // Count bytes on the wire, as the browser does: no transparent gzip.
            setRequestProperty("Accept-Encoding", "identity")
            setRequestProperty("Cache-Control", "no-store")
        }

    /** Read to the end and close: the socket returns to the keep-alive pool, so the next request skips TCP and TLS setup. */
    private fun drain(conn: HttpURLConnection) {
        try {
            conn.inputStream.use { s -> val b = ByteArray(8192); while (s.read(b) >= 0) Unit }
        } catch (e: Exception) {
            conn.disconnect()
        }
    }

    /** One round trip. Connections are reused, so after the warmup this measures RTT, not a handshake (as on the website). */
    private fun probeOnce(url: String, head: Boolean = false, timeoutMs: Int = 5000): Double? {
        val start = System.nanoTime()
        val conn = runCatching { connect(withNonce(url), if (head) "HEAD" else "GET", timeoutMs) }.getOrNull() ?: return null
        return try {
            val code = conn.responseCode
            drain(conn)
            if (code in 200..299) (System.nanoTime() - start) / 1_000_000.0 else null
        } catch (_: Exception) {
            conn.disconnect()
            null
        }
    }

    suspend fun runStability(
        node: SpeedNode,
        probes: Int = 15,
        onSample: (Int, Double?) -> Unit = { _, _ -> }
    ): StabilityResult = withContext(Dispatchers.IO) {
        val samples = mutableListOf<Double?>()
        // Warmup 1 probe
        probeOnce(node.echoUrl)
        for (i in 0 until probes) {
            ensureActive()
            val ms = probeOnce(node.echoUrl)
            samples.add(ms)
            onSample(i + 1, ms)
            delay(180)
        }
        val valid = samples.filterNotNull()
        val diffs = mutableListOf<Double>()
        for (i in 1 until samples.size) {
            val a = samples[i - 1]
            val b = samples[i]
            if (a != null && b != null) diffs.add(abs(a - b))
        }
        val loss = if (probes > 0) ((probes - valid.size) * 100.0 / probes) else 0.0
        StabilityResult(
            nodeName = node.name,
            sent = probes,
            received = valid.size,
            lossPercent = loss,
            minMs = valid.minOrNull(),
            medianMs = median(valid),
            maxMs = valid.maxOrNull(),
            jitterMs = median(diffs),
            samples = samples
        )
    }

    /** How a node's download URL sets the response size. FIXED serves one file (speed.org.ua). */
    private enum class DownKind { FIXED, BYTES, CKSIZE }

    private fun downKind(url: String) = when {
        Regex("[?&]ckSize=\\d+").containsMatchIn(url) -> DownKind.CKSIZE
        Regex("[?&]bytes=\\d+").containsMatchIn(url) -> DownKind.BYTES
        else -> DownKind.FIXED
    }

    private fun sized(url: String, kind: DownKind, n: Long) = when (kind) {
        DownKind.CKSIZE -> url.replace(Regex("ckSize=\\d+"), "ckSize=${n / MIB}")
        DownKind.BYTES -> url.replace(Regex("bytes=\\d+"), "bytes=$n")
        DownKind.FIXED -> url
    }

    private val uploadPayload by lazy { ByteArray((8 * MIB).toInt()).also { java.util.Random().nextBytes(it) } }

    private class PhaseResult(val mbps: Double, val loaded: Double?, val stats: PhaseStats)

    /**
     * One direction of Speed Engine 3, as runSpeed() in the website's src/lib/client.ts: two streams that grow
     * to [SpeedTestMode.streams] while throughput rises, request sizes of about 750 ms, a ping every 135 ms
     * for loaded latency, and an early finish once throughput is steady.
     */
    private suspend fun phase(
        node: SpeedNode,
        mode: SpeedTestMode,
        down: Boolean,
        hardLimit: Long,
        head: Boolean,
        totalBytes: AtomicLong,
        report: (Double, Float) -> Unit
    ): PhaseResult = coroutineScope {
        val kind = if (down) downKind(node.downUrl) else DownKind.BYTES
        val fixed = down && kind == DownKind.FIXED
        val unit = if (down && kind == DownKind.CKSIZE) MIB else 65536L
        val bytes = AtomicLong(0L)
        val budget = AtomicLong(hardLimit)
        val lock = Any()
        var reserved = 0L
        var requests = 0
        val start = System.nanoTime()
        val deadline = AtomicLong(start + mode.durationSec * 1_000_000_000L)
        fun elapsedMs() = (System.nanoTime() - start) / 1_000_000.0
        fun running() = System.nanoTime() < deadline.get()
        val ramp = SpeedV3.Ramp(mode.durationSec, mode.streams)
        val points = mutableListOf(ThroughputPoint(0.0, 0L))
        val loaded = mutableListOf<Double>()
        val loadedLock = Any()
        val attempts = AtomicInteger()
        val failed = AtomicInteger()

        suspend fun worker() {
            var size = when {
                fixed -> 0L
                down && kind == DownKind.CKSIZE -> MIB
                down && node.id != "cloud" -> 4 * unit
                else -> MIB
            }
            while (currentCoroutineContext().isActive && running()) {
                val n = synchronized(lock) {
                    val room = (budget.get() - reserved) / unit * unit
                    if (requests >= 400 || room < unit) return
                    // A fixed file has no size parameter: share the budget between the open streams.
                    val n = if (fixed) maxOf(unit, minOf(room, budget.get() / ramp.count / unit * unit)) else minOf(size, room)
                    reserved += n; requests++
                    n
                }
                val t = System.nanoTime()
                val timeout = ((deadline.get() - t) / 1_000_000 + 8000).toInt().coerceAtLeast(1000)
                var conn: HttpURLConnection? = null
                var done = 0L
                try {
                    if (down) {
                        val c = connect(withNonce(sized(node.downUrl, kind, n)), "GET", timeout).also { conn = it }
                        if (c.responseCode !in 200..299 || c.contentType?.contains("text/html") == true) error("download")
                        val input = c.inputStream
                        val buf = ByteArray(65536)
                        var cut = false
                        while (true) {
                            val r = input.read(buf)
                            if (r < 0) break
                            done += r
                            bytes.addAndGet(r.toLong())
                            totalBytes.addAndGet(r.toLong())
                            if (fixed && done >= n || !running()) { cut = true; break }
                            if (!fixed && done > n) error("oversized")
                        }
                        // A cut body cannot be reused; a complete one goes back to the pool.
                        if (cut) c.disconnect() else input.close()
                        if (!cut && !fixed && done < n && running()) error("short")
                        if (done > n) synchronized(lock) { reserved += done - n }
                        if (fixed && done < n) synchronized(lock) { reserved -= n - done }
                    } else {
                        val c = connect(withNonce(node.upUrl), "POST", timeout).apply {
                            doOutput = true
                            setFixedLengthStreamingMode(n)
                            setRequestProperty("Content-Type", "application/octet-stream")
                        }.also { conn = it }
                        // Started requests finish after the deadline, as on the website; the mean includes that wait.
                        c.outputStream.use { out ->
                            var offset = 0
                            while (offset < n) {
                                val len = minOf(65536L, n - offset).toInt()
                                out.write(uploadPayload, offset, len)
                                offset += len
                                done += len
                                bytes.addAndGet(len.toLong())
                                totalBytes.addAndGet(len.toLong())
                            }
                        }
                        if (c.responseCode !in 200..299) error("upload")
                        drain(c)
                    }
                } catch (e: CancellationException) {
                    conn?.disconnect()
                    throw e
                } catch (_: Exception) {
                    conn?.disconnect()
                    return
                }
                if (done == 0L) return
                val elapsed = (System.nanoTime() - t) / 1_000_000.0
                if (fixed) continue
                size = maxOf(unit, Math.round(SpeedV3.chunkSize(done, elapsed, 8 * MIB).toDouble() / unit) * unit)
                if (!down) {
                    val leftMs = (deadline.get() - System.nanoTime()) / 1_000_000.0
                    if (maxOf(50.0, elapsed * size / done) > leftMs) {
                        if (leftMs < 250) return
                        size = minOf(size, (leftMs * .8 * done / elapsed / unit).toLong() * unit)
                        if (size < unit) return
                    }
                }
            }
        }

        val jobs = mutableListOf<Job>()
        var closed = false
        fun grow(target: Int) = synchronized(jobs) {
            while (!closed && jobs.size < target) jobs += launch(Dispatchers.IO) { worker() }
        }

        val monitor = launch {
            var calibrated = false
            while (isActive) {
                delay(100)
                val ms = elapsedMs()
                val b = bytes.get()
                synchronized(points) { if (ms > points.last().ms) points += ThroughputPoint(ms, b) }
                if (!running()) continue
                if (mode.forecast && ms >= 1500 && b > 0) {
                    val forecast = SpeedV3.phaseBudget(b, ms, mode.durationSec, hardLimit)
                    val floor = minOf(hardLimit, 64 * MIB)
                    val held = synchronized(lock) { reserved }
                    budget.set(maxOf(held, b, if (calibrated) budget.get() else floor, forecast))
                    calibrated = true
                }
                if (b < budget.get() && (fixed || synchronized(lock) { reserved } < budget.get())) grow(ramp.update(ms, b))
            }
        }
        val ticker = launch {
            val samples = mutableListOf<Double>()
            var lastNs = start
            var lastBytes = 0L
            var early = false
            val steadyAfter = if (mode == SpeedTestMode.ECO) 2000.0 else 3000.0
            while (isActive) {
                delay(250)
                val now = System.nanoTime()
                val b = bytes.get()
                val mbps = 8.0 * (b - lastBytes) / ((now - lastNs) / 1_000_000.0) / 1000.0
                lastNs = now; lastBytes = b
                samples += mbps
                val ms = (now - start) / 1_000_000.0
                if (mode.earlyStop && !early && (down || node.id != "kyiv") && ms >= steadyAfter &&
                    SpeedV3.steady(samples, if (mode == SpeedTestMode.ECO) 6 else 10)) {
                    early = true
                    deadline.set(now)
                }
                report(mbps, (ms / (mode.durationSec * 1000.0)).toFloat().coerceIn(0f, 1f))
            }
        }
        val pinger = launch(Dispatchers.IO) {
            while (isActive && running()) {
                val sample = probeOnce(node.echoUrl, head, 1800)
                if (!isActive) break
                attempts.incrementAndGet()
                if (sample != null) synchronized(loadedLock) { loaded += sample } else failed.incrementAndGet()
                delay(135)
            }
        }

        grow(ramp.count)
        // Wait for every stream, including those the ramp adds while we wait.
        while (true) {
            val snapshot = synchronized(jobs) { jobs.toList() }
            snapshot.joinAll()
            val finished = synchronized(jobs) { (jobs.size == snapshot.size).also { if (it) closed = true } }
            if (finished) break
        }
        monitor.cancel(); ticker.cancel(); pinger.cancel()
        ensureActive()

        val duration = maxOf(1.0, elapsedMs())
        val total = bytes.get()
        check(total >= 1024) { if (down) "Download failed" else "Upload failed" }
        val mean = 8.0 * total / duration / 1000.0
        val estimate = if (down) synchronized(points) { points += ThroughputPoint(duration, total); SpeedV3.estimate(points) } else null
        val loadedList = synchronized(loadedLock) { loaded.toList() }
        PhaseResult(
            mbps = estimate?.trimmed ?: mean,
            loaded = if (loadedList.size >= 3) SpeedV3.median(loadedList) else null,
            stats = PhaseStats(duration, loadedList.size, attempts.get(), failed.get())
        )
    }

    suspend fun runSpeedTest(
        context: Context,
        node: SpeedNode,
        mode: SpeedTestMode,
        capMiB: Int = mode.capMiB,
        isEn: Boolean = AppPrefs.get(context).settings.value.language == AppLanguage.EN,
        onProgress: (SpeedProgress) -> Unit
    ): SpeedMeasurement = withContext(Dispatchers.IO) {
        val radio = RadioDiagnostics.capture(context)
        val totalBytes = AtomicLong(0L)
        // As on the website: each direction may use half of the data budget.
        val hardLimit = capMiB.coerceIn(1, mode.capMiB) * MIB / 2
        val head = node.id == "kyiv"
        val pingLabel = if (isEn) "Latency (Ping)" else "Затримка (Ping)"
        val downLabel = if (isEn) "Download" else "Завантаження"
        val upLabel = if (isEn) "Upload" else "Вивантаження"

        // Idle latency. The parallel warmup opens the connections the first phase reuses.
        onProgress(SpeedProgress(pingLabel, progress = 0.02f))
        List(minOf(2, mode.streams)) { async { probeOnce(node.echoUrl, head, 1800) } }.awaitAll()
        val pings = mutableListOf<Double?>()
        for (i in 0 until mode.probes) {
            ensureActive()
            pings += probeOnce(node.echoUrl, head, 1800)
            if (i == 2 && pings.all { it == null }) error("Node does not respond")
            onProgress(SpeedProgress(pingLabel, progress = 0.02f + 0.1f * (i + 1) / mode.probes))
        }
        val latency = SpeedV3.latency(pings)

        val dl = phase(node, mode, true, hardLimit, head, totalBytes) { mbps, f ->
            onProgress(SpeedProgress(downLabel, mbps, latency.idle, latency.jitter, 0.12f + 0.43f * f, totalBytes.get()))
        }
        delay(500)
        val ul = phase(node, mode, false, hardLimit, head, totalBytes) { mbps, f ->
            onProgress(SpeedProgress(upLabel, mbps, latency.idle, latency.jitter, 0.57f + 0.41f * f, totalBytes.get()))
        }

        val verdict = RadioDiagnostics.verdict(radio, dl.mbps, isEn)
        SpeedMeasurement(
            timestamp = System.currentTimeMillis(),
            nodeId = node.id,
            nodeName = node.name,
            mode = mode,
            idleMs = latency.idle,
            jitterMs = latency.jitter,
            downloadMbps = dl.mbps,
            uploadMbps = ul.mbps,
            loadedLatencyMs = listOfNotNull(dl.loaded, ul.loaded).maxOrNull(),
            grade = SpeedV3.grade(latency.idle, dl.loaded, ul.loaded),
            score = SpeedV3.score(dl.mbps, ul.mbps, latency, dl.loaded, ul.loaded, listOf(dl.stats, ul.stats)),
            bytesTransferred = totalBytes.get(),
            radio = radio,
            radioVerdict = verdict
        )
    }

    fun saveHistory(context: Context, item: SpeedMeasurement) {
        val prefs = context.applicationContext.getSharedPreferences("netscope_speed_history", Context.MODE_PRIVATE)
        val arr = runCatching { JSONArray(prefs.getString("items", "[]")) }.getOrDefault(JSONArray())
        val obj = JSONObject().apply {
            put("ts", item.timestamp)
            put("nodeId", item.nodeId)
            put("nodeName", item.nodeName)
            put("mode", item.mode.name)
            item.idleMs?.let { put("idle", it) }
            item.jitterMs?.let { put("jitter", it) }
            put("down", item.downloadMbps)
            put("up", item.uploadMbps)
            item.loadedLatencyMs?.let { put("loaded", it) }
            item.grade?.let { put("grade", it) }
            item.score?.let { put("score", it) }
            put("bytes", item.bytesTransferred)
            put("transport", item.radio.transportLabel)
            put("verdict", item.radioVerdict)
        }
        val next = JSONArray()
        next.put(obj)
        for (i in 0 until arr.length().coerceAtMost(499)) next.put(arr.get(i))
        prefs.edit { putString("items", next.toString()) }
    }

    fun clearHistory(context: Context) {
        val prefs = context.applicationContext.getSharedPreferences("netscope_speed_history", Context.MODE_PRIVATE)
        prefs.edit { remove("items") }
    }

    suspend fun probeLatencyOnce(url: String): Double? = withContext(Dispatchers.IO) { probeOnce(url) }

    suspend fun runQuickLatency(baseUrl: String): StabilityResult = withContext(Dispatchers.IO) {
        val echoUrl = "${baseUrl.trimEnd('/')}/api/echo"
        probeOnce(echoUrl) // warmup
        val samples = mutableListOf<Double?>()
        repeat(3) {
            ensureActive()
            samples.add(probeOnce(echoUrl))
            delay(100)
        }
        val valid = samples.filterNotNull()
        val diffs = mutableListOf<Double>()
        for (i in 1 until samples.size) {
            val a = samples[i - 1]
            val b = samples[i]
            if (a != null && b != null) diffs.add(abs(a - b))
        }
        StabilityResult(
            nodeName = "NetScope",
            sent = 3,
            received = valid.size,
            lossPercent = ((3 - valid.size) * 100.0 / 3.0),
            minMs = valid.minOrNull(),
            medianMs = if (valid.size >= 2) median(valid) else valid.firstOrNull(),
            maxMs = valid.maxOrNull(),
            jitterMs = if (diffs.isNotEmpty()) diffs.average() else null,
            samples = samples
        )
    }

    suspend fun probeShortSpeed(node: SpeedNode, downBytesLimit: Int = 1_048_576, upBytesLimit: Int = 524_288): ExpressResult = withContext(Dispatchers.IO) {
        var total = 0L
        val downMbps = runCatching {
            val url = if (node.id == "cloud") "https://speed.cloudflare.com/__down?bytes=$downBytesLimit&r=${System.nanoTime()}"
            else "${node.downUrl}${if ('?' in node.downUrl) '&' else '?'}r=${System.nanoTime()}"
            val start = System.nanoTime()
            val conn = (URL(url).openConnection() as HttpURLConnection).apply {
                requestMethod = "GET"
                connectTimeout = 4000
                readTimeout = 4000
                useCaches = false
            }
            try {
                val buf = ByteArray(32768)
                var got = 0L
                conn.inputStream.use { inp ->
                    while (isActive && got < downBytesLimit) {
                        val n = inp.read(buf, 0, minOf(buf.size, (downBytesLimit - got).toInt()))
                        if (n <= 0) break
                        got += n
                    }
                }
                total += got
                val sec = ((System.nanoTime() - start) / 1e9).coerceAtLeast(0.02)
                if (got > 16384) (got * 8.0) / (sec * 1_000_000.0) else null
            } finally {
                conn.disconnect()
            }
        }.getOrNull()

        ensureActive()

        val upMbps = runCatching {
            val payload = ByteArray(upBytesLimit) { (it and 0xFF).toByte() }
            val url = "${node.upUrl}${if ('?' in node.upUrl) '&' else '?'}r=${System.nanoTime()}"
            val start = System.nanoTime()
            val conn = (URL(url).openConnection() as HttpURLConnection).apply {
                requestMethod = "POST"
                doOutput = true
                connectTimeout = 4000
                readTimeout = 4000
                useCaches = false
                setFixedLengthStreamingMode(payload.size)
                setRequestProperty("Content-Type", "application/octet-stream")
            }
            try {
                conn.outputStream.use { it.write(payload); it.flush() }
                val code = conn.responseCode
                conn.inputStream?.use { it.readBytes() }
                if (code in 200..399) {
                    total += payload.size
                    val sec = ((System.nanoTime() - start) / 1e9).coerceAtLeast(0.02)
                    (payload.size * 8.0) / (sec * 1_000_000.0)
                } else null
            } finally {
                conn.disconnect()
            }
        }.getOrNull()

        ExpressResult(downMbps, upMbps, total)
    }

    /**
     * Automatic server choice, same rules as the website: ping every node, then (unless [lowData])
     * give the two lowest-ping nodes short download and upload probes and rank by throughput balance.
     * Upload matters: some nodes throttle it hard. Extra data: at most 2 x (4 + 2) MiB.
     */
    suspend fun autoSelectNode(nodes: List<SpeedNode>, lowData: Boolean = false): List<NodeRanking> = withContext(Dispatchers.IO) {
        val byPing = nodes.map { node ->
            ensureActive()
            probeOnce(node.echoUrl)
            val p1 = probeOnce(node.echoUrl)
            val p2 = probeOnce(node.echoUrl)
            NodeRanking(node, listOfNotNull(p1, p2).minOrNull())
        }.sortedBy { it.pingMs ?: Double.MAX_VALUE }
        if (lowData) return@withContext byPing
        val shortlist = byPing.filter { it.pingMs != null }.take(SpeedPlans.SHORTLIST).map { r ->
            ensureActive()
            val probe = probeShortSpeed(r.node, SpeedPlans.PROBE_DOWN_BYTES, SpeedPlans.PROBE_UP_BYTES)
            r.copy(downMbps = probe.downloadMbps, upMbps = probe.uploadMbps)
        }
        val ranked = SpeedPlans.rank(shortlist.map { SpeedPlans.Candidate(it.node.id, it.pingMs, it.downMbps, it.upMbps) })
            .mapNotNull { c -> shortlist.firstOrNull { it.node.id == c.id } }
        ranked + byPing.filter { b -> ranked.none { it.node.id == b.node.id } }
    }

    private fun sanitizeCsvCell(raw: String): String {
        val clean = raw.replace(',', ' ').replace('\r', ' ').replace('\n', ' ').replace('"', ' ').trim()
        return if (clean.isNotEmpty() && clean[0] in charArrayOf('=', '+', '-', '@', '\t')) "'$clean" else clean
    }

    fun exportChronoCsv(nodeId: String, points: List<ChronoPoint>): String {
        val sb = StringBuilder()
        val safeNode = sanitizeCsvCell(nodeId)
        val fmt = java.time.format.DateTimeFormatter.ISO_INSTANT
        sb.appendLine("utc,server,http_ms,status,download_mbps,upload_mbps")
        for (p in points) {
            val iso = fmt.format(java.time.Instant.ofEpochMilli(p.atMs))
            sb.appendLine(
                "$iso,$safeNode,${p.latencyMs?.let { "%.2f".format(java.util.Locale.US, it) } ?: ""}," +
                    "${if (p.latencyMs == null) "failed" else "ok"}," +
                    "${p.downMbps?.let { "%.2f".format(java.util.Locale.US, it) } ?: ""}," +
                    "${p.upMbps?.let { "%.2f".format(java.util.Locale.US, it) } ?: ""}"
            )
        }
        return sb.toString()
    }

    fun loadHistory(context: Context): List<SpeedMeasurement> {
        val prefs = context.applicationContext.getSharedPreferences("netscope_speed_history", Context.MODE_PRIVATE)
        val arr = runCatching { JSONArray(prefs.getString("items", "[]")) }.getOrDefault(JSONArray())
        val out = mutableListOf<SpeedMeasurement>()
        for (i in 0 until arr.length()) {
            val o = arr.optJSONObject(i) ?: continue
            val transport = o.optString("transport", "Мережа")
            out.add(
                SpeedMeasurement(
                    timestamp = o.optLong("ts"),
                    nodeId = o.optString("nodeId"),
                    nodeName = o.optString("nodeName"),
                    mode = runCatching { SpeedTestMode.valueOf(o.optString("mode")) }.getOrDefault(SpeedTestMode.QUICK),
                    idleMs = if (o.has("idle")) o.optDouble("idle") else null,
                    jitterMs = if (o.has("jitter")) o.optDouble("jitter") else null,
                    downloadMbps = o.optDouble("down", 0.0),
                    uploadMbps = o.optDouble("up", 0.0),
                    loadedLatencyMs = if (o.has("loaded")) o.optDouble("loaded") else null,
                    grade = o.optString("grade").takeIf { it.isNotBlank() },
                    score = if (o.has("score")) o.optInt("score") else null,
                    bytesTransferred = o.optLong("bytes", 0L),
                    radio = RadioSnapshot(transport, transport == "Wi-Fi", transport.startsWith("Моб")),
                    radioVerdict = o.optString("verdict", "")
                )
            )
        }
        return out
    }

    fun exportCsv(items: List<SpeedMeasurement>): String {
        val sb = StringBuilder()
        sb.appendLine("timestamp_ms,node_id,node_name,mode,download_mbps,upload_mbps,idle_ms,jitter_ms,loaded_ms,grade,score,bytes,transport")
        for (m in items) {
            val cleanId = sanitizeCsvCell(m.nodeId)
            val cleanNode = sanitizeCsvCell(m.nodeName)
            val cleanTransport = sanitizeCsvCell(m.radio.transportLabel)
            sb.appendLine(
                "${m.timestamp},$cleanId,$cleanNode,${m.mode.name}," +
                    "${"%.2f".format(java.util.Locale.US, m.downloadMbps)}," +
                    "${"%.2f".format(java.util.Locale.US, m.uploadMbps)}," +
                    "${m.idleMs?.let { "%.2f".format(java.util.Locale.US, it) } ?: ""}," +
                    "${m.jitterMs?.let { "%.2f".format(java.util.Locale.US, it) } ?: ""}," +
                    "${m.loadedLatencyMs?.let { "%.2f".format(java.util.Locale.US, it) } ?: ""}," +
                    "${m.grade ?: ""},${m.score ?: ""},${m.bytesTransferred},$cleanTransport"
            )
        }
        return sb.toString()
    }
}
