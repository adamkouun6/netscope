package uk.org.netscope

import kotlin.math.abs

internal fun Set<Metric>.independent(): Boolean = size -
    (if (Metric.UPLOAD in this && Metric.IDLE_UPLOAD in this) 1 else 0) >= 2

internal fun Profile.detectCompound(): Profile {
    if (samples.size <= WARMUP) return this
    val past = samples.dropLast(1)
    val candidates = Metric.entries.filterTo(mutableSetOf()) { metric ->
        val values = past.map(metric.read).sorted()
        val median = values[values.size / 2]
        val mad = values.map { abs(it - median) }.sorted()[values.size / 2]
        val scale = maxOf(median.toDouble(), metric.floor / 4.0, 2.0 * mad)
        metric.read(samples.last()) - median >= 2 * scale
    }
    return if (candidates.independent()) copy(compound = candidates) else this
}

// Feedback cannot turn a compound-only finding into a single-metric alert.
internal fun Profile.finding(key: ProfileKey, events: List<BehaviorAlert>, now: Long): List<Change> {
    val remaining = events.unexplained(key, changes(), now)
    if (compound.isEmpty() || remaining.map { it.metric }.toSet().independent()) return remaining
    return events.unexplained(key, copy(compound = emptySet()).changes(), now)
}
