package uk.org.netscope.live

import kotlin.math.*

internal enum class Metric {
    LIVE, RELIABILITY, SPEED, RESPONSE,
    ROUTER_LAG, INTERNET_LAG, ROUTER_RTT, INTERNET_RTT, ROUTER_JITTER, INTERNET_JITTER,
    ROUTER_LOSS, INTERNET_LOSS, TTFB, DOWNLOAD, UPLOAD, DOWN_SCORE, UP_SCORE,
    WIFI, TX, RX, CELL
}
internal enum class Health { ONLINE, DEGRADED, OFFLINE, UNRESPONSIVE, INACTIVE }
internal enum class EventType { START, NETWORK, FIREWALL, QUICK, SPEED, STOP }
internal data class LiveEvent(val time: Long, val type: EventType)
internal enum class Window(val step: Int, val size: Int) {
    NOW(1,60), FIVE(5,60), HOUR(30,120), DAY(300,288);
    val seconds get() = step * size
}

internal data class DelayStats(val rtt: Double?, val jitter: Double?, val loss: Double) {
    val lag = rtt?.let { it + 2 * (jitter ?: 0.0) + min(300.0, loss * 10) }
}

internal class DelayWindow {
    private val samples = ArrayDeque<Double?>()
    fun add(value: Double?): DelayStats {
        if (samples.size == 30) samples.removeFirst()
        samples.addLast(value)
        val changes = samples.takeLast(20).zipWithNext { a,b ->
            if (a != null && b != null) abs(a-b) else null
        }.filterNotNull()
        return DelayStats(value, changes.average().takeIf { changes.isNotEmpty() },
            100.0 * samples.count { it == null } / samples.size)
    }
}

internal data class RecentSpeed(val network: Long, val measuredAt: Long, val down: Double, val up: Double) {
    fun validFor(handle: Long?, now: Long) = handle == network && now - measuredAt in 0L until 900L &&
        down.isFinite() && up.isFinite() && down > 0 && up > 0
    val score get() = LiveScore.combinedSpeed(down, up)
}

internal object LiveScore {
    fun combinedSpeed(down: Double, up: Double) = .65 * speed(down, 250.0) + .35 * speed(up, 50.0)
    fun speed(rate: Double, target: Double) = (100 * ln1p(rate) / ln1p(target)).coerceIn(0.0,100.0)
    fun response(net: DelayStats, router: DelayStats?): Double {
        fun quality(x: Double, limit: Double) = (100 - 100*x/limit).coerceIn(0.0,100.0)
        val rtt = net.rtt ?: return 0.0
        val base = (40*quality(rtt,300.0) + 25*quality(net.jitter ?: 0.0,80.0) +
            25*quality(net.loss,10.0))/90
        return router?.lag?.let { base*.9 + quality(it,80.0)*.1 } ?: base
    }
    fun total(response: Double, reliability: Double, speed: Double?) =
        if (speed == null) (response + reliability)/2 else .4*(response + reliability) + .2*speed
}

internal data class Point(val time: Long, val value: Double)
internal data class Series(val points: List<Point>, val latest: Double, val avg: Double, val min: Double, val max: Double)
internal data class Timeline(val start: Long, val end: Long, val step: Int,
    val lines: Map<Metric,Series>, val events: List<LiveEvent>, val states: List<Double>,
    val tags: Map<String,List<Pair<Long,String?>>>, val coverage: Double) {
    val availability: Double? get() {
        val measured = 100 - states[Health.INACTIVE.ordinal]
        return if (measured <= 0) null else (states[Health.ONLINE.ordinal] + states[Health.DEGRADED.ordinal]) * 100 / measured
    }
}

private class Summary {
    var sum = 0.0
    var count = 0
    var low = Double.POSITIVE_INFINITY
    var high = Double.NEGATIVE_INFINITY
    var last = 0.0
    var time = 0L
    fun add(t: Long, v: Double) {
        sum += v
        count++
        low = min(low,v)
        high = max(high,v)
        last = v
        time = t
    }
}
private class Bucket(val time: Long) {
    val values = java.util.EnumMap<Metric,Summary>(Metric::class.java)
    val states = IntArray(Health.entries.size)
    val tags = mutableMapOf<String,String?>()
}

// Single writer on the monitor dispatcher. Times are monotonic seconds.
internal class LiveHistory {
    private val rings = Window.entries.associateWith { ArrayDeque<Bucket>() }
    private val events = ArrayDeque<LiveEvent>()
    private var first: Long? = null
    fun event(time: Long, type: EventType) {
        if (events.size >= 1024) events.removeFirst()
        events.addLast(LiveEvent(time,type))
    }
    fun record(time: Long, state: Health, data: Map<Metric,Double>, tags: Map<String,String?> = emptyMap()) {
        if (first == null) first = time
        for ((w,ring) in rings) {
            val slot = time / w.step * w.step
            if (ring.lastOrNull()?.time != slot) ring.addLast(Bucket(slot))
            while (ring.size > w.size) ring.removeFirst()
            val bucket = ring.last()
            bucket.states[state.ordinal]++
            bucket.tags.putAll(tags)
            for ((key,v) in data) if (v.isFinite()) bucket.values.getOrPut(key) { Summary() }.add(time,v)
        }
        trim(time)
    }
    private fun trim(time: Long) {
        while (events.isNotEmpty() && events.first().time <= time-86400) events.removeFirst()
        for ((w,ring) in rings) while (ring.isNotEmpty() && ring.first().time <= time-w.seconds) ring.removeFirst()
    }
    fun snapshot(time: Long, w: Window): Timeline {
        trim(time)
        val start = time-w.seconds+1
        val ring = rings.getValue(w)
        val lines = mutableMapOf<Metric,Series>()
        for (metric in Metric.entries) {
            val list = ring.mapNotNull { it.values[metric] }
            if (list.isEmpty()) continue
            lines[metric] = Series(list.map { Point(it.time,it.sum/it.count) }, list.last().last,
                list.sumOf { it.sum } / list.sumOf { it.count }, list.minOf { it.low }, list.maxOf { it.high })
        }
        val counts = Health.entries.map { h -> ring.sumOf { it.states[h.ordinal] } }.toMutableList()
        val coverage = (100.0 * counts.sum() / w.seconds).coerceAtMost(100.0)
        val duration = max(counts.sum(), (time-max(first ?: time,start)+1).toInt())
        counts[Health.INACTIVE.ordinal] += duration-counts.sum()
        val tags = ring.flatMap { it.tags.keys }.distinct().associateWith { key ->
            ring.map { max(start,it.time) to it.tags[key] }
        }
        return Timeline(start,time,w.step,lines,events.filter { it.time >= start },counts.map { 100.0*it/duration },tags,coverage)
    }
}


