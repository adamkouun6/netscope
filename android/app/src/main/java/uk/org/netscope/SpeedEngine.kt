package uk.org.netscope

import androidx.core.content.edit

import android.content.Context
import kotlinx.coroutines.*
import org.json.JSONArray
import org.json.JSONObject
import java.net.HttpURLConnection
import java.net.URL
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

    private fun probeOnce(url: String): Double? {
        val start = System.nanoTime()
        val conn = (URL("$url${if ('?' in url) '&' else '?'}r=${System.nanoTime()}").openConnection() as HttpURLConnection).apply {
            requestMethod = "GET"
            connectTimeout = 5000
            readTimeout = 5000
            useCaches = false
        }
        return try {
            val code = conn.responseCode
            conn.inputStream?.use { it.readBytes() }
            if (code in 200..399) (System.nanoTime() - start) / 1_000_000.0 else null
        } catch (_: Exception) {
            null
        } finally {
            conn.disconnect()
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

    suspend fun runSpeedTest(
        context: Context,
        node: SpeedNode,
        mode: SpeedTestMode,
        capMiB: Int = mode.capMiB,
        onProgress: (SpeedProgress) -> Unit
    ): SpeedMeasurement = withContext(Dispatchers.IO) {
        val radio = RadioDiagnostics.capture(context)
        val totalBytes = AtomicLong(0L)
        val capBytes = capMiB.coerceIn(1, mode.capMiB) * MIB

        // Phase 1: Idle latency & jitter
        onProgress(SpeedProgress("Затримка (Ping)", progress = 0.08f))
        probeOnce(node.echoUrl) // warmup TCP/TLS
        val pingSamples = mutableListOf<Double?>()
        repeat(7) {
            ensureActive()
            pingSamples.add(probeOnce(node.echoUrl))
            delay(80)
        }
        val validPings = pingSamples.filterNotNull()
        val idleMs = median(validPings)
        val diffs = mutableListOf<Double>()
        for (i in 1 until pingSamples.size) {
            val a = pingSamples[i - 1]
            val b = pingSamples[i]
            if (a != null && b != null) diffs.add(abs(a - b))
        }
        val jitterMs = median(diffs)

        // Phase 2: Download (multi-stream, warmup-trimmed)
        val downBytes = AtomicLong(0L)
        val loadedLatencies = mutableListOf<Double>()
        val downStart = System.nanoTime()
        val warmupNs = 900_000_000L
        var warmupBytes = 0L
        var warmupMarked = false
        val downBudget = capBytes * 2 / 3
        val downloadBudget = ByteBudget(downBudget)
        var downSampleNs = 0L
        val downDeadline = downStart + mode.durationSec * 1_000_000_000L

        coroutineScope {
            val workers = List(mode.streams) {
                launch {
                    val buf = ByteArray(65536)
                    while (isActive && System.nanoTime() < downDeadline && downBytes.get() < downBudget) {
                        val conn = runCatching {
                            (URL("${node.downUrl}${if ('?' in node.downUrl) '&' else '?'}r=${System.nanoTime()}").openConnection() as HttpURLConnection).apply {
                                requestMethod = "GET"
                                connectTimeout = 6000
                                readTimeout = 6000
                                useCaches = false
                            }
                        }.getOrNull() ?: break
                        try {
                            conn.inputStream.use { input ->
                                while (isActive && System.nanoTime() < downDeadline && downBytes.get() < downBudget) {
                                    val reserved = downloadBudget.claim(buf.size)
                                    if (reserved == 0) return@launch
                                    val n = input.read(buf, 0, reserved)
                                    downloadBudget.refund(reserved - n.coerceAtLeast(0))
                                    if (n <= 0) break
                                    downBytes.addAndGet(n.toLong())
                                    totalBytes.addAndGet(n.toLong())
                                }
                            }
                        } catch (_: Exception) {
                            break
                        } finally {
                            conn.disconnect()
                        }
                    }
                }
            }
            val monitor = launch {
                while (isActive && System.nanoTime() < downDeadline && downBytes.get() < downBudget) {
                    delay(250)
                    val elapsedNs = System.nanoTime() - downStart
                    if (!warmupMarked && elapsedNs >= warmupNs) {
                        downSampleNs = elapsedNs
                        warmupBytes = downBytes.get()
                        warmupMarked = true
                    }
                    val effBytes = if (warmupMarked) (downBytes.get() - warmupBytes).coerceAtLeast(0L) else downBytes.get()
                    val effSec = if (warmupMarked) ((elapsedNs - downSampleNs) / 1e9).coerceAtLeast(0.1) else (elapsedNs / 1e9).coerceAtLeast(0.1)
                    val mbps = (effBytes * 8.0) / (effSec * 1_000_000.0)
                    val pct = (elapsedNs.toFloat() / (mode.durationSec * 1e9f)).coerceIn(0f, 1f)
                    onProgress(
                        SpeedProgress(
                            phase = "Завантаження",
                            currentMbps = mbps,
                            idleMs = idleMs,
                            jitterMs = jitterMs,
                            progress = 0.15f + 0.40f * pct,
                            bytesTransferred = totalBytes.get()
                        )
                    )
                }
            }
            val loadedProbe = launch {
                delay(700)
                repeat(3) {
                    if (isActive && System.nanoTime() < downDeadline) {
                        probeOnce(node.echoUrl)?.let { synchronized(loadedLatencies) { loadedLatencies.add(it) } }
                        delay(800)
                    }
                }
            }
            workers.joinAll()
            monitor.cancel()
            loadedProbe.cancel()
        }

        ensureActive()
        check(downBytes.get() > 0) { "Download failed" }
        val downElapsedNs = (System.nanoTime() - downStart).coerceAtLeast(100_000_000L)
        val effDownBytes = if (warmupMarked && downBytes.get() > warmupBytes) downBytes.get() - warmupBytes else downBytes.get()
        val effDownSec = if (warmupMarked && downBytes.get() > warmupBytes) (downElapsedNs - downSampleNs) / 1e9 else downElapsedNs / 1e9
        val downloadMbps = (effDownBytes * 8.0) / (effDownSec.coerceAtLeast(0.1) * 1_000_000.0)

        // Phase 3: Upload (1 MiB chunks, multi-stream)
        val upBytes = AtomicLong(0L)
        val upStart = System.nanoTime()
        val upBudget = capBytes - downBytes.get()
        val uploadBudget = ByteBudget(upBudget)
        var upSampleNs = 0L
        val upDeadline = upStart + mode.durationSec * 1_000_000_000L
        val uploadChunk = ByteArray(1024 * 1024) { (it and 0xFF).toByte() } // 1 MiB symmetric chunk
        var upWarmupBytes = 0L
        var upWarmupMarked = false

        coroutineScope {
            val workers = List((mode.streams / 2).coerceAtLeast(2)) {
                launch {
                    while (isActive && System.nanoTime() < upDeadline && upBytes.get() < upBudget) {
                        val chunk = uploadBudget.claim(uploadChunk.size)
                        if (chunk == 0) break
                        val conn = runCatching {
                            (URL("${node.upUrl}${if ('?' in node.upUrl) '&' else '?'}r=${System.nanoTime()}").openConnection() as HttpURLConnection).apply {
                                requestMethod = "POST"
                                doOutput = true
                                connectTimeout = 6000
                                readTimeout = 6000
                                useCaches = false
                                setFixedLengthStreamingMode(chunk)
                                setRequestProperty("Content-Type", "application/octet-stream")
                            }
                        }.getOrNull() ?: break
                        try {
                            conn.outputStream.use { out ->
                                var offset = 0
                                val step = 65536
                                while (offset < chunk && isActive && System.nanoTime() < upDeadline) {
                                    val len = (chunk - offset).coerceAtMost(step)
                                    out.write(uploadChunk, offset, len)
                                    offset += len
                                    totalBytes.addAndGet(len.toLong())
                                }
                                out.flush()
                            }
                            if (conn.responseCode !in 200..299) break
                            upBytes.addAndGet(chunk.toLong())
                            conn.inputStream?.use { it.readBytes() }
                        } catch (_: Exception) {
                            break
                        } finally {
                            conn.disconnect()
                        }
                    }
                }
            }
            val monitor = launch {
                while (isActive && System.nanoTime() < upDeadline && upBytes.get() < upBudget) {
                    delay(250)
                    val elapsedNs = System.nanoTime() - upStart
                    if (!upWarmupMarked && elapsedNs >= warmupNs) {
                        upSampleNs = elapsedNs
                        upWarmupBytes = upBytes.get()
                        upWarmupMarked = true
                    }
                    val effBytes = if (upWarmupMarked) (upBytes.get() - upWarmupBytes).coerceAtLeast(0L) else upBytes.get()
                    val effSec = if (upWarmupMarked) ((elapsedNs - upSampleNs) / 1e9).coerceAtLeast(0.1) else (elapsedNs / 1e9).coerceAtLeast(0.1)
                    val mbps = (effBytes * 8.0) / (effSec * 1_000_000.0)
                    val pct = (elapsedNs.toFloat() / (mode.durationSec * 1e9f)).coerceIn(0f, 1f)
                    onProgress(
                        SpeedProgress(
                            phase = "Вивантаження",
                            currentMbps = mbps,
                            idleMs = idleMs,
                            jitterMs = jitterMs,
                            progress = 0.55f + 0.43f * pct,
                            bytesTransferred = totalBytes.get()
                        )
                    )
                }
            }
            workers.joinAll()
            monitor.cancel()
        }

        ensureActive()
        check(upBytes.get() > 0) { "Upload failed" }
        val upElapsedNs = (System.nanoTime() - upStart).coerceAtLeast(100_000_000L)
        val effUpBytes = if (upWarmupMarked && upBytes.get() > upWarmupBytes) upBytes.get() - upWarmupBytes else upBytes.get()
        val effUpSec = if (upWarmupMarked && upBytes.get() > upWarmupBytes) (upElapsedNs - upSampleNs) / 1e9 else upElapsedNs / 1e9
        val uploadMbps = (effUpBytes * 8.0) / (effUpSec.coerceAtLeast(0.1) * 1_000_000.0)

        val loadedMs = median(loadedLatencies)
        val grade = computeGrade(idleMs, loadedMs)
        val score = computeScore(downloadMbps, uploadMbps, idleMs, jitterMs, loadedMs)
        val verdict = RadioDiagnostics.verdict(radio, downloadMbps)

        SpeedMeasurement(
            timestamp = System.currentTimeMillis(),
            nodeId = node.id,
            nodeName = node.name,
            mode = mode,
            idleMs = idleMs,
            jitterMs = jitterMs,
            downloadMbps = downloadMbps,
            uploadMbps = uploadMbps,
            loadedLatencyMs = loadedMs,
            grade = grade,
            score = score,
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

    fun exportChronoCsv(nodeId: String, points: List<ChronoPoint>): String {
        val sb = StringBuilder()
        sb.appendLine("utc,server,http_ms,status,download_mbps,upload_mbps")
        for (p in points) {
            val iso = java.text.SimpleDateFormat("yyyy-MM-dd'T'HH:mm:ss'Z'", java.util.Locale.US).apply {
                timeZone = java.util.TimeZone.getTimeZone("UTC")
            }.format(java.util.Date(p.atMs))
            sb.appendLine(
                "$iso,$nodeId,${p.latencyMs?.let { "%.2f".format(java.util.Locale.US, it) } ?: ""}," +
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
            val cleanNode = m.nodeName.replace(',', ' ')
            val cleanTransport = m.radio.transportLabel.replace(',', ' ')
            sb.appendLine(
                "${m.timestamp},${m.nodeId},$cleanNode,${m.mode.name}," +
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
