package uk.org.netscope

internal const val WINDOW_MS = 300_000L
internal const val WARMUP = 12
internal const val RETENTION_MS = 30L * 86_400_000

internal data class ProfileKey(val pkg: String, val installed: Long, val link: Link)
internal data class Sample(val time: Long, val sent: Long, val received: Long, val flows: Long, val idleSent: Long)
internal enum class Metric(val floor: Long, val read: (Sample) -> Long) {
    UPLOAD(5L shl 20, Sample::sent),
    DOWNLOAD(25L shl 20, Sample::received),
    FLOWS(100, Sample::flows),
    IDLE_UPLOAD(2L shl 20, Sample::idleSent)
}

internal data class Change(val metric: Metric, val usual: Long, val actual: Long)
internal data class Profile(val samples: List<Sample>, val compound: Set<Metric> = emptySet()) {
    // Compare against the preceding active windows only. A rolling median
    // and median absolute deviation tolerate occasional bursts.
    fun changes(): List<Change> {
        if (samples.size <= WARMUP) return emptyList()
        val prior = samples.dropLast(1)
        fun median(values: List<Long>) = values.sorted()[values.size / 2]
        return Metric.entries.mapNotNull { metric ->
            val values = prior.map(metric.read)
            val usual = median(values)
            val mad = median(values.map { kotlin.math.abs(it - usual) })
            val actual = metric.read(samples.last())
            if (metric in compound || (actual >= metric.floor && actual > usual * 4 && actual > usual + 6 * mad))
                Change(metric, usual, actual) else null
        }
    }
}

internal class BehaviorWindow {
    private class Counts(var sent: Long = 0, var received: Long = 0, var flows: Long = 0, var idle: Long = 0)
    private val counts = mutableMapOf<String, Counts>()
    private var keys = emptyMap<String, ProfileKey>()
    private var epoch = -1L
    private var start = 0L

    @Synchronized fun begin(session: Long, eligible: Map<String, ProfileKey>, elapsed: Long) {
        counts.clear()
        keys = eligible
        epoch = session
        start = elapsed
    }

    fun record(session: Long, d: FlowDelta, interactive: Boolean) {
        if (d.allowed) recordBytes(session, d.pkg, d.installTime, d.link, d.txDelta, d.rxDelta, d.isNewFlow, interactive)
    }

    @Synchronized fun recordBytes(session: Long, pkg: String, install: Long, link: Link,
        tx: Long, rx: Long, fresh: Boolean, interactive: Boolean) {
        if (epoch != session) return
        val key = keys[pkg] ?: return
        if (key.installed != install || key.link != link) return
        val c = counts.getOrPut(pkg) { Counts() }
        c.sent += tx
        c.received += rx
        if (fresh) c.flows++
        if (!interactive) c.idle += tx
    }

    @Synchronized fun finish(elapsed: Long, now: Long): Map<ProfileKey, Sample> {
        if (elapsed - start < WINDOW_MS) return emptyMap()
        val result = mutableMapOf<ProfileKey, Sample>()
        if (elapsed - start <= WINDOW_MS + 10_000) {
            for ((pkg, c) in counts) {
                result[keys.getValue(pkg)] = Sample(now, c.sent, c.received, c.flows, c.idle)
            }
        } else if (counts.isNotEmpty()) PacketStats.lateWindows.incrementAndGet()
        counts.clear()
        start = elapsed
        return result
    }
}

internal fun advanceProfiles(
    old: Map<ProfileKey, Profile>, batch: Map<ProfileKey, Sample>, now: Long
): Map<ProfileKey, Profile> {
    val result = mutableMapOf<ProfileKey, Profile>()
    for (key in old.keys + batch.keys) {
        val recent = old[key]?.samples.orEmpty().filter { now - it.time in 0 until RETENTION_MS }
        val next = batch[key]?.let { recent + it } ?: recent
        if (next.isNotEmpty()) {
            val prior = old[key]
            result[key] = if (key !in batch && prior != null && recent.size == prior.samples.size)
                prior else Profile(next.takeLast(49)).detectCompound()
        }
    }
    return result.entries.sortedByDescending { it.value.samples.last().time }
        .take(512).associate { it.toPair() }
}
