package uk.org.netscope

import kotlin.math.abs
import kotlin.math.ceil
import kotlin.math.roundToLong
import kotlin.math.sqrt

// Speed Engine 3, ported from the website (src/lib/speed-v3.ts, src/lib/performance.ts).
// Pure Kotlin so the JVM tests can check that both clients compute the same numbers.

data class LatencyStats(
    val responses: Int,
    val attempts: Int,
    val idle: Double?,
    val jitter: Double?,
    val minimum: Double?
)

data class ThroughputPoint(val ms: Double, val bytes: Long)

data class Estimate(val trimmed: Double, val slices: List<Double>)

/** Per direction: what the score and grade need from a phase. */
data class PhaseStats(
    val durationMs: Double,
    val loadedCount: Int,
    val attempts: Int,
    val failed: Int
)

object SpeedV3 {
    const val MIB = 1024L * 1024L

    fun median(values: List<Double>): Double? {
        if (values.isEmpty()) return null
        val sorted = values.sorted()
        val mid = sorted.size / 2
        return if (sorted.size % 2 == 1) sorted[mid] else (sorted[mid - 1] + sorted[mid]) / 2.0
    }

    /** Idle latency: median of answers, jitter as the mean change between neighbours (website v3). */
    fun latency(values: List<Double?>): LatencyStats {
        val valid = values.filterNotNull()
        val deltas = (1 until values.size).mapNotNull { i ->
            val a = values[i - 1]; val b = values[i]
            if (a != null && b != null) abs(b - a) else null
        }
        val enough = valid.size >= ceil(values.size * 2 / 3.0).toInt()
        val idle = if (enough) median(valid) else null
        val jitter = if (enough && deltas.size >= 3) deltas.average() else null
        return LatencyStats(valid.size, values.size, idle, jitter, if (idle == null) null else valid.min())
    }

    /** True when the last [count] samples vary by less than 4% (coefficient of variation). */
    fun steady(samples: List<Double>, count: Int = 10): Boolean {
        if (samples.size < count) return false
        val window = samples.takeLast(count)
        val mean = window.average()
        if (mean <= 0) return false
        return sqrt(window.sumOf { (it - mean) * (it - mean) } / count) / mean < .04
    }

    /** Next request size: about 750 ms of transfer at the measured rate, in 64 KiB steps. */
    fun chunkSize(bytes: Long, ms: Double, max: Long): Long {
        val target = bytes * 750 / maxOf(1.0, ms)
        return minOf(max, maxOf(65536L, (target / 65536).roundToLong() * 65536))
    }

    /** Forecast a full phase with headroom. */
    fun phaseBudget(bytes: Long, ms: Double, seconds: Int, limit: Long): Long {
        val forecast = ceil(bytes * seconds * 1500.0 / ms / MIB).toLong() * MIB
        return minOf(limit, maxOf(8 * MIB, forecast))
    }

    /**
     * Stream ramp: start with two streams, scale only during the first half of a phase,
     * stop after a step without a measurable gain.
     */
    class Ramp(private val seconds: Int, private val limit: Int) {
        var count = minOf(2, limit); private set
        private var last = 0.0
        private var priorBytes = 0L
        private var previous = 0.0
        private var finished = false

        fun update(ms: Double, bytes: Long): Int {
            if (finished || ms >= seconds * 500 || count >= limit || ms - last < 900) return count
            val rate = (bytes - priorBytes) * .008 / (ms - last)
            if (rate == 0.0) return count
            val target = when { rate < 25 -> 2; rate < 100 -> 3; rate < 300 -> 4; else -> 6 }
            if (previous != 0.0 && rate < previous * 1.06) finished = true
            else if (count < target) {
                count = minOf(limit, target, count + 2)
                previous = rate
            }
            last = ms; priorBytes = bytes
            return count
        }
    }

    /**
     * Download estimate: 20 slices after the first 750 ms, two slowest and two fastest dropped.
     * Null when progress is too sparse or uneven; the caller then uses the whole-phase mean.
     */
    fun estimate(points: List<ThroughputPoint>): Estimate? {
        val last = points.lastOrNull() ?: return null
        if (last.ms < 4000 || points.size < 22 || points[0].ms != 0.0) return null
        for (i in 1 until points.size) {
            val dt = points[i].ms - points[i - 1].ms
            if (dt <= 0 || dt > 400 || points[i].bytes < points[i - 1].bytes) return null
        }
        var i = 1
        fun at(ms: Double): Double {
            while (i < points.size - 1 && points[i].ms < ms) i++
            val a = points[i - 1]; val b = points[i]
            return a.bytes + (b.bytes - a.bytes) * (ms - a.ms) / (b.ms - a.ms)
        }
        val width = (last.ms - 750) / 20
        var prev = at(750.0)
        val slices = List(20) { j ->
            val end = at(750 + (j + 1) * width)
            val rate = (end - prev) * .008 / width
            prev = end
            rate
        }
        val sorted = slices.sorted()
        if (sorted[1] <= 0 || sorted[17] > sorted[2] * 3) return null
        return Estimate(sorted.subList(2, 18).sum() / 16, slices)
    }

    /** Bufferbloat grade from the worse of the two loaded latencies. */
    fun grade(idle: Double?, downLoaded: Double?, upLoaded: Double?): String? {
        if (idle == null || downLoaded == null || upLoaded == null) return null
        val increase = maxOf(downLoaded, upLoaded) - idle
        return listOf("A+", "A", "B", "C", "D", "F")[listOf(5.0, 30.0, 60.0, 200.0, 400.0).count { increase >= it }]
    }

    fun score(
        download: Double, upload: Double, latency: LatencyStats,
        downLoaded: Double?, upLoaded: Double?, phases: List<PhaseStats>
    ): Int? {
        grade(latency.idle, downLoaded, upLoaded) ?: return null
        val idle = latency.idle!!
        val jitter = latency.jitter ?: return null
        if (phases.any { it.durationMs < 1500 || it.loadedCount < 5 }) return null
        fun ratio(n: Double) = n.coerceIn(0.0, 1.0)
        val loaded = maxOf(downLoaded!!, upLoaded!!)
        val failed = latency.attempts - latency.responses + phases.sumOf { it.failed }
        val total = latency.attempts + phases.sumOf { it.attempts }
        return Math.round(
            25 * ratio(download / 100) + 15 * ratio(upload / 25) + 20 * ratio(1 - idle / 200) +
                15 * ratio(1 - jitter / 50) + 15 * ratio(1 - (loaded - idle) / 200) +
                10 * ratio(1 - failed.toDouble() / total * 5)
        ).toInt()
    }
}
