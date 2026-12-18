package uk.org.netscope

internal const val FEEDBACK_MS = 7L * 86_400_000
internal const val ALERT_LIMIT = 100

internal data class BehaviorAlert(
    val key: ProfileKey,
    val time: Long,
    val changes: List<Change>,
    val reviewed: Boolean = false,
    val expectedFrom: Long? = null,
    val compound: Boolean = false
) {
    fun applies(at: Long): Boolean = expectedFrom?.let { at - it in 0 until FEEDBACK_MS } == true

    // Android package names cannot contain the field separators.
    fun encode(): String = listOf(key.pkg, key.installed, key.link.name, time, reviewed,
        expectedFrom ?: 0L, changes.joinToString(";") {
            "${it.metric.name},${it.usual},${it.actual}"
        }, compound).joinToString("|")

    companion object {
        fun decode(row: String): BehaviorAlert? = runCatching {
            val fields = row.split('|')
            require(fields.size in 7..8)
            val key = ProfileKey(fields[0], fields[1].toLong(), Link.valueOf(fields[2]))
            val changes = fields[6].split(';').map {
                val (metric, usual, actual) = it.split(',')
                Change(Metric.valueOf(metric), usual.toLong(), actual.toLong())
            }
            BehaviorAlert(key, fields[3].toLong(), changes, fields[4].toBooleanStrict(),
                fields[5].toLong().takeIf { it > 0 }, fields.getOrNull(7)?.toBooleanStrict() ?: false)
        }.getOrNull()
    }
}

// Feedback is scoped to the installation, network, metric and approved magnitude.
// A larger observation or a different metric can still create an alert.
internal fun List<BehaviorAlert>.unexplained(
    key: ProfileKey, changes: List<Change>, time: Long
): List<Change> = changes.filterNot { change ->
    any { alert ->
        alert.key == key && alert.applies(time) &&
            alert.changes.any { it.metric == change.metric && change.actual <= it.actual }
    }
}

internal fun List<BehaviorAlert>.recent(now: Long) =
    filter { now - it.time in 0 until RETENTION_MS }.sortedByDescending { it.time }.take(ALERT_LIMIT)

internal fun noticeState(events: List<BehaviorAlert>, enabled: Boolean): Pair<Int, Long> {
    if (!enabled) return 0 to 0L
    return events.count { !it.reviewed } to (events.firstOrNull { !it.reviewed }?.time ?: 0L)
}
